import { DurableObject } from "cloudflare:workers";
import { sendResendBatch } from "./email";

export interface Env {
  ROOM_DO: DurableObjectNamespace<GhostRoom>;
  DB: D1Database;
  ASSETS: Fetcher;
  RESEND_API_KEY?: string;
  ROOT_DOMAIN: string;
  MAIL_FROM: string;
}

interface RoomMeta {
  slug: string;
  title: string;
  theme: string;
  expireAt: number;
  adminToken: string;
  roomUrl: string;
}

export class GhostRoom extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS kv_meta (
          k TEXT PRIMARY KEY,
          v TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS moments (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          author TEXT NOT NULL,
          kind TEXT NOT NULL, -- 'note' | 'photo' | 'expense'
          content TEXT NOT NULL,
          amount_cents INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS votes (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          topic TEXT NOT NULL,
          opt_a TEXT NOT NULL,
          opt_b TEXT NOT NULL,
          count_a INTEGER NOT NULL DEFAULT 0,
          count_b INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS subscribers (
          email TEXT PRIMARY KEY
        );
      `);
    });
  }

  private getMeta(): RoomMeta | null {
    const row = this.ctx.storage.sql
      .exec<{ v: string }>("SELECT v FROM kv_meta WHERE k = 'meta'")
      .toArray()[0];
    return row ? (JSON.parse(row.v) as RoomMeta) : null;
  }

  private buildState() {
    const meta = this.getMeta();
    const moments = this.ctx.storage.sql
      .exec("SELECT id, author, kind, content, amount_cents, created_at FROM moments ORDER BY id DESC LIMIT 60")
      .toArray();
    const vote = this.ctx.storage.sql
      .exec("SELECT id, topic, opt_a, opt_b, count_a, count_b FROM votes ORDER BY id DESC LIMIT 1")
      .toArray()[0] ?? null;
    const subCountRow = this.ctx.storage.sql
      .exec<{ c: number }>("SELECT COUNT(*) as c FROM subscribers")
      .toArray()[0];

    return {
      status: "active",
      meta,
      moments,
      vote,
      subscriberCount: subCountRow?.c ?? 0,
    };
  }

  private broadcast(payload: unknown) {
    const msg = JSON.stringify(payload);
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(msg);
      } catch {
        // 忽略已断开的客户端
      }
    }
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    // 1. WebSocket 实时协作升级
    if (url.pathname === "/ws" && request.headers.get("Upgrade") === "websocket") {
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.ctx.acceptWebSocket(server);
      server.send(JSON.stringify({ type: "sync", data: this.buildState() }));
      return new Response(null, { status: 101, webSocket: client });
    }

    // 2. 初始化新房间（由主入口 Worker 调用）
    if (url.pathname === "/internal/init" && request.method === "POST") {
      const body = (await request.json()) as RoomMeta & { creatorEmail?: string };
      this.ctx.storage.sql.exec(
        "INSERT OR REPLACE INTO kv_meta (k, v) VALUES ('meta', ?)",
        JSON.stringify(body)
      );

      // 预置一条欢迎动态与趣味投票
      this.ctx.storage.sql.exec(
        "INSERT INTO moments (author, kind, content, amount_cents, created_at) VALUES (?, 'note', ?, 0, ?)",
        "系统守护灵",
        `欢迎来到「${body.title}」！倒计时结束后，这里的临时聊天与定位将被彻底销毁，仅保留数字纪念报。`,
        Date.now()
      );
      this.ctx.storage.sql.exec(
        "INSERT INTO votes (topic, opt_a, opt_b, count_a, count_b) VALUES (?, ?, ?, 1, 0)",
        "今晚的第一轮活动是？",
        "微醺夜聊局",
        "暴走城市探险"
      );

      if (body.creatorEmail) {
        this.ctx.storage.sql.exec(
          "INSERT OR IGNORE INTO subscribers (email) VALUES (?)",
          body.creatorEmail
        );
      }

      // 设定 58 小时（或自定义时间）后自动触发自毁闹钟
      await this.ctx.storage.setAlarm(body.expireAt);
      return Response.json({ ok: true });
    }

    // 3. 获取当前状态
    if (url.pathname === "/api/state") {
      return Response.json(this.buildState());
    }

    // 4. 发布动态 / 胶片照 / AA记账
    if (url.pathname === "/api/moment" && request.method === "POST") {
      const body = (await request.json()) as {
        author?: string;
        kind?: "note" | "photo" | "expense";
        content?: string;
        amountCents?: number;
      };
      const author = (body.author || "神秘旅伴").trim().slice(0, 16);
      const kind = body.kind || "note";
      const content = (body.content || "").trim();
      const amountCents = Math.max(0, Math.min(10_000_000, Math.floor(body.amountCents || 0)));

      if (!content) return Response.json({ error: "内容不能为空" }, { status: 400 });
      if (kind === "photo" && content.length > 180_000) {
        return Response.json({ error: "照片压缩后过大，请换一张" }, { status: 400 });
      }

      this.ctx.storage.sql.exec(
        "INSERT INTO moments (author, kind, content, amount_cents, created_at) VALUES (?, ?, ?, ?, ?)",
        author,
        kind,
        kind === "photo" ? content : content.slice(0, 300),
        amountCents,
        Date.now()
      );

      const state = this.buildState();
      this.broadcast({ type: "sync", data: state });
      return Response.json(state);
    }

    // 5. 实时投票
    if (url.pathname === "/api/vote" && request.method === "POST") {
      const body = (await request.json()) as { choice: "a" | "b" };
      const col = body.choice === "b" ? "count_b" : "count_a";
      this.ctx.storage.sql.exec(
        `UPDATE votes SET ${col} = ${col} + 1 WHERE id = (SELECT MAX(id) FROM votes)`
      );
      const state = this.buildState();
      this.broadcast({ type: "sync", data: state });
      return Response.json(state);
    }

    // 6. 留下邮箱接收自毁《纪念杂志》
    if (url.pathname === "/api/subscribe" && request.method === "POST") {
      const body = (await request.json()) as { email?: string };
      const email = (body.email || "").trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return Response.json({ error: "邮箱格式不正确" }, { status: 400 });
      }
      this.ctx.storage.sql.exec("INSERT OR IGNORE INTO subscribers (email) VALUES (?)", email);
      const state = this.buildState();
      this.broadcast({ type: "sync", data: state });
      return Response.json({ ok: true, subscriberCount: state.subscriberCount });
    }

    // 7. 管理员手动提前触发封存与自毁（用于现场演示）
    if (url.pathname === "/api/seal-now" && request.method === "POST") {
      const body = (await request.json()) as { token?: string };
      const meta = this.getMeta();
      if (!meta || body.token !== meta.adminToken) {
        return Response.json({ error: "需要管理员密钥才能提前封存" }, { status: 403 });
      }
      await this.archiveAndSelfDestruct();
      return Response.json({ ok: true, archived: true });
    }

    return new Response("Not Found", { status: 404 });
  }

  // WebSocket 休眠消息处理（免唤醒计费）
  async webSocketMessage(_ws: WebSocket, _message: string | ArrayBuffer) {
    // 客户端主要通过 REST 写入、WebSocket 接收广播；此处可按需扩展心跳
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string) {
    ws.close(code, reason);
  }

  // 🔥 核心：58 小时倒计时结束，自动唤醒归档并彻底抹除自身
  async alarm() {
    await this.archiveAndSelfDestruct();
  }

  private async archiveAndSelfDestruct() {
    const meta = this.getMeta();
    if (!meta) return;

    const allMoments = this.ctx.storage.sql
      .exec<{
        author: string;
        kind: string;
        content: string;
        amount_cents: number;
        created_at: number;
      }>("SELECT author, kind, content, amount_cents, created_at FROM moments ORDER BY id ASC")
      .toArray();

    const subscribers = this.ctx.storage.sql
      .exec<{ email: string }>("SELECT email FROM subscribers")
      .toArray()
      .map((r) => r.email);

    // 汇总 AA 账单与亮点回忆（控制照片数量在 6 张内，保持 D1 归档轻盈）
    const totalExpenseCents = allMoments
      .filter((m) => m.kind === "expense")
      .reduce((sum, m) => sum + m.amount_cents, 0);

    const photos = allMoments.filter((m) => m.kind === "photo").slice(0, 6);
    const notes = allMoments.filter((m) => m.kind === "note").slice(0, 20);
    const expenses = allMoments.filter((m) => m.kind === "expense");

    const zine = {
      title: meta.title,
      slug: meta.slug,
      theme: meta.theme,
      archivedAt: Date.now(),
      stats: {
        momentCount: allMoments.length,
        photoCount: allMoments.filter((m) => m.kind === "photo").length,
        totalExpenseYuan: (totalExpenseCents / 100).toFixed(2),
      },
      photos,
      notes,
      expenses,
    };

    // 1. 永久封存数字纪念报到 D1
    await this.env.DB.prepare(
      "UPDATE rooms SET status = 'archived', zine_json = ? WHERE slug = ?"
    )
      .bind(JSON.stringify(zine), meta.slug)
      .run();

    // 2. 通知所有在线 WebSocket 客户端：应用已谢幕
    this.broadcast({ type: "archived", zine });
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.close(1000, "58h expired");
      } catch {}
    }

    // 3. 通过 mail.58zy.vip 批量发送《数字纪念报》
    if (subscribers.length > 0) {
      const notesHtml = notes
        .slice(0, 6)
        .map((n) => `<li style="margin:6px 0;"><b>${escapeHtml(n.author)}</b>：${escapeHtml(n.content)}</li>`)
        .join("");

      const html = `
        <div style="font-family: -apple-system, BlinkMacSystemFont, sans-serif; max-width: 560px; margin: 0 auto; background: #F7F4EF; padding: 28px; border-radius: 16px; color: #1A1917;">
          <div style="font-size: 12px; letter-spacing: 2px; color: #D95D39; font-weight: 700;">58ZY.VIP · MEMORY ARCHIVE</div>
          <h1 style="margin: 8px 0 12px; font-size: 24px;">《${escapeHtml(meta.title)}》已优雅谢幕</h1>
          <p style="line-height: 1.6; color: #555;">这段限时的线上小世界已完成它的 58 小时使命，临时聊天与过程数据已彻底抹除，以下为你封存的高光回忆：</p>
          <div style="background: #fff; padding: 16px; border-radius: 12px; margin: 18px 0; border: 1px solid #E5DFD5;">
            <p style="margin: 0 0 8px;">📸 共定格瞬间：<b>${zine.stats.momentCount}</b> 条</p>
            <p style="margin: 0;">🧾 AA 总消费：<b>¥${zine.stats.totalExpenseYuan}</b></p>
          </div>
          ${notesHtml ? `<h3 style="margin: 16px 0 8px;">✨ 现场金句摘录</h3><ul style="padding-left: 18px; line-height: 1.6;">${notesHtml}</ul>` : ""}
          <div style="margin-top: 24px;">
            <a href="${meta.roomUrl}" style="display: inline-block; background: #1A1917; color: #F7F4EF; text-decoration: none; padding: 12px 22px; border-radius: 999px; font-weight: 600;">打开永久纪念杂志 →</a>
          </div>
          <p style="margin-top: 24px; font-size: 12px; color: #999;">由 mail.58zy.vip 自动投递 · 用完即走，记忆长存</p>
        </div>
      `;

      await sendResendBatch(
        this.env,
        subscribers.map((to) => ({
          to,
          subject: `📮 你的「${meta.title}」58小时数字纪念报已送达`,
          html,
        }))
      );
    }

    // 4. 彻底清空该 Durable Object 的 SQLite 与闹钟（compatibility_date >= 2026-02-24 下 deleteAll 会同步清掉 alarm）
    await this.ctx.storage.deleteAll();
  }
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
