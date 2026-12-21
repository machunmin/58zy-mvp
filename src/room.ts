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

interface MomentRow {
  id: number;
  author: string;
  kind: string;
  content: string;
  amount_cents: number;
  created_at: number;
}

const VALID_IMAGE_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;

export class GhostRoom extends DurableObject<Env> {
  private isArchiving = false;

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
          kind TEXT NOT NULL,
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
      .exec<MomentRow>(
        "SELECT id, author, kind, content, amount_cents, created_at FROM moments ORDER BY id DESC LIMIT 80"
      )
      .toArray();
    const vote =
      this.ctx.storage.sql
        .exec("SELECT id, topic, opt_a, opt_b, count_a, count_b FROM votes ORDER BY id DESC LIMIT 1")
        .toArray()[0] ?? null;
    const subCountRow = this.ctx.storage.sql
      .exec<{ c: number }>("SELECT COUNT(*) as c FROM subscribers")
      .toArray()[0];

    const publicMeta = meta
      ? {
          slug: meta.slug,
          title: meta.title,
          theme: meta.theme,
          expireAt: meta.expireAt,
          roomUrl: meta.roomUrl,
        }
      : null;

    return {
      status: "active",
      meta: publicMeta,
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
      } catch {}
    }
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    // 1. WebSocket 实时协作
    if (url.pathname === "/ws" && request.headers.get("Upgrade") === "websocket") {
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.ctx.acceptWebSocket(server);
      server.send(JSON.stringify({ type: "sync", data: this.buildState() }));
      return new Response(null, { status: 101, webSocket: client });
    }

    // 2. 初始化房间
    if (url.pathname === "/internal/init" && request.method === "POST") {
      const body = (await request.json()) as RoomMeta & { creatorEmail?: string };
      this.ctx.storage.sql.exec(
        "INSERT OR REPLACE INTO kv_meta (k, v) VALUES ('meta', ?)",
        JSON.stringify(body)
      );

      this.ctx.storage.sql.exec(
        "INSERT INTO moments (author, kind, content, amount_cents, created_at) VALUES (?, 'note', ?, 0, ?)",
        "系统守护灵",
        `欢迎来到「${body.title}」！倒计时归零后，临时数据将被物理抹除，仅封存数字纪念杂志。`,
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

      await this.ctx.storage.setAlarm(body.expireAt);
      return Response.json({ ok: true });
    }

    // 3. 过期自愈补救封存
    if (url.pathname === "/internal/seal-expired" && request.method === "POST") {
      await this.archiveAndSelfDestruct();
      return Response.json({ ok: true });
    }

    // 4. 获取状态
    if (url.pathname === "/api/state") {
      return Response.json(this.buildState());
    }

    // 5. 发布动态 / 拍立得 / AA 记账
    if (url.pathname === "/api/moment" && request.method === "POST") {
      const body = (await request.json()) as {
        author?: string;
        kind?: "note" | "photo" | "expense";
        content?: string;
        amountCents?: number;
      };
      const author = (body.author || "旅伴").trim().slice(0, 16) || "旅伴";
      const kind = ["note", "photo", "expense"].includes(body.kind || "") ? body.kind! : "note";
      const content = (body.content || "").trim();
      const amountCents = Math.max(0, Math.min(10_000_000, Math.floor(body.amountCents || 0)));

      if (!content) return Response.json({ error: "内容不能为空" }, { status: 400 });

      if (kind === "photo") {
        if (content.length > 180_000 || !VALID_IMAGE_RE.test(content)) {
          return Response.json({ error: "仅支持小于 130KB 的标准图片格式" }, { status: 400 });
        }
        const photoCountRow = this.ctx.storage.sql
          .exec<{ c: number }>("SELECT COUNT(*) as c FROM moments WHERE kind = 'photo'")
          .toArray()[0];
        if ((photoCountRow?.c ?? 0) >= 24) {
          return Response.json({ error: "本场胶片卷（24张）已拍满啦！" }, { status: 400 });
        }
      }

      if (kind === "expense" && amountCents <= 0) {
        return Response.json({ error: "请输入大于 0 的金额" }, { status: 400 });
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

    // 6. 删除动态或误记账单
    if (url.pathname === "/api/moment/delete" && request.method === "POST") {
      const body = (await request.json()) as { id?: number; author?: string; token?: string };
      const id = Number(body.id);
      if (!id) return Response.json({ error: "缺少记录 ID" }, { status: 400 });

      const target = this.ctx.storage.sql
        .exec<{ author: string }>("SELECT author FROM moments WHERE id = ?", id)
        .toArray()[0];
      if (!target) return Response.json({ error: "记录不存在" }, { status: 404 });

      const meta = this.getMeta();
      const isAdmin = meta && body.token && body.token === meta.adminToken;
      const isAuthor = body.author && body.author.trim() === target.author;
      if (!isAdmin && !isAuthor) {
        return Response.json({ error: "仅发布者本人或管理员可删除" }, { status: 403 });
      }

      this.ctx.storage.sql.exec("DELETE FROM moments WHERE id = ?", id);
      const state = this.buildState();
      this.broadcast({ type: "sync", data: state });
      return Response.json(state);
    }

    // 7. 投票（支持发起新投票）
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

    if (url.pathname === "/api/vote/new" && request.method === "POST") {
      const body = (await request.json()) as { topic?: string; optA?: string; optB?: string };
      const topic = (body.topic || "").trim().slice(0, 40);
      const optA = (body.optA || "").trim().slice(0, 20);
      const optB = (body.optB || "").trim().slice(0, 20);
      if (!topic || !optA || !optB) {
        return Response.json({ error: "请填完整投票题目和两个选项" }, { status: 400 });
      }
      this.ctx.storage.sql.exec(
        "INSERT INTO votes (topic, opt_a, opt_b, count_a, count_b) VALUES (?, ?, ?, 0, 0)",
        topic,
        optA,
        optB
      );
      const state = this.buildState();
      this.broadcast({ type: "sync", data: state });
      return Response.json(state);
    }

    // 8. 预约接收纪念杂志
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

    // 9. 管理员提前触发封存
    if (url.pathname === "/api/seal-now" && request.method === "POST") {
      const body = (await request.json()) as { token?: string };
      const meta = this.getMeta();
      if (!meta || body.token !== meta.adminToken) {
        return Response.json({ error: "管理员密钥不正确" }, { status: 403 });
      }
      await this.archiveAndSelfDestruct();
      return Response.json({ ok: true, archived: true });
    }

    return new Response("Not Found", { status: 404 });
  }

  async webSocketMessage(_ws: WebSocket, _message: string | ArrayBuffer) {}

  async webSocketClose(ws: WebSocket, code: number, reason: string) {
    ws.close(code, reason);
  }

  async alarm() {
    await this.archiveAndSelfDestruct();
  }

  private async archiveAndSelfDestruct() {
    if (this.isArchiving) return;
    const meta = this.getMeta();
    if (!meta) return;

    this.isArchiving = true;
    try {
      const allMoments = this.ctx.storage.sql
        .exec<MomentRow>(
          "SELECT id, author, kind, content, amount_cents, created_at FROM moments ORDER BY id ASC"
        )
        .toArray();

      const subscribers = this.ctx.storage.sql
        .exec<{ email: string }>("SELECT email FROM subscribers")
        .toArray()
        .map((r) => r.email);

      const expenses = allMoments.filter((m) => m.kind === "expense");
      const totalExpenseCents = expenses.reduce((sum, m) => sum + m.amount_cents, 0);

      const paidByPerson: Record<string, number> = {};
      for (const e of expenses) {
        paidByPerson[e.author] = (paidByPerson[e.author] || 0) + e.amount_cents;
      }

      const notes = allMoments.filter((m) => m.kind === "note").slice(0, 30);
      let photos = allMoments.filter((m) => m.kind === "photo").slice(0, 8);

      const buildZine = (photoList: MomentRow[]) => ({
        title: meta.title,
        slug: meta.slug,
        theme: meta.theme,
        archivedAt: Date.now(),
        stats: {
          momentCount: allMoments.length,
          photoCount: allMoments.filter((m) => m.kind === "photo").length,
          totalExpenseYuan: (totalExpenseCents / 100).toFixed(2),
        },
        paidByPerson,
        photos: photoList,
        notes,
        expenses,
      });

      // 确保 JSON 稳稳低于 D1 的 2MB 单行上限
      let zine = buildZine(photos);
      while (JSON.stringify(zine).length > 1_500_000 && photos.length > 0) {
        photos = photos.slice(0, -1);
        zine = buildZine(photos);
      }

      // 1. 写入 D1 永久封存
      await this.env.DB.prepare("UPDATE rooms SET status = 'archived', zine_json = ? WHERE slug = ?")
        .bind(JSON.stringify(zine), meta.slug)
        .run();

      // 2. 通知在线客户端立即切换为《纪念杂志》
      this.broadcast({ type: "archived", zine });
      for (const ws of this.ctx.getWebSockets()) {
        try {
          ws.close(1000, "58h expired");
        } catch {}
      }

      // 3. 邮件投递独立容错，不阻塞后续物理销毁
      if (subscribers.length > 0) {
        try {
          const notesHtml = notes
            .slice(0, 8)
            .map(
              (n) =>
                `<li style="margin:6px 0;"><b>${escapeHtml(n.author)}</b>：${escapeHtml(n.content)}</li>`
            )
            .join("");

          const expenseRowsHtml = Object.entries(paidByPerson)
            .map(
              ([name, cents]) =>
                `<p style="margin:4px 0;font-size:13px;">• ${escapeHtml(name)} 垫付：<b>¥${(cents / 100).toFixed(2)}</b></p>`
            )
            .join("");

          const html = `
            <div style="font-family:-apple-system,BlinkMacSystemFont,sans-serif;max-width:560px;margin:0 auto;background:#F7F4EF;padding:28px;border-radius:16px;color:#1A1917;">
              <div style="font-size:12px;letter-spacing:2px;color:#D95D39;font-weight:700;">58ZY.VIP · MEMORY ARCHIVE</div>
              <h1 style="margin:8px 0 12px;font-size:24px;">《${escapeHtml(meta.title)}》已优雅谢幕</h1>
              <p style="line-height:1.6;color:#555;">这段限时的线上小世界已完成使命，临时交互数据已彻底销毁，以下为你封存的高光回忆：</p>
              <div style="background:#fff;padding:16px;border-radius:12px;margin:18px 0;border:1px solid #E5DFD5;">
                <p style="margin:0 0 8px;">📸 拍立得照片：<b>${zine.stats.photoCount}</b> 张（点击下方链接查看原图画册）</p>
                <p style="margin:0 0 8px;">🧾 AA 总消费：<b>¥${zine.stats.totalExpenseYuan}</b></p>
                ${expenseRowsHtml}
              </div>
              ${notesHtml ? `<h3 style="margin:16px 0 8px;">✨ 现场金句摘录</h3><ul style="padding-left:18px;line-height:1.6;">${notesHtml}</ul>` : ""}
              <div style="margin-top:24px;">
                <a href="${meta.roomUrl}" style="display:inline-block;background:#1A1917;color:#F7F4EF;text-decoration:none;padding:12px 22px;border-radius:999px;font-weight:600;">打开永久纪念杂志（含全套照片）→</a>
              </div>
              <p style="margin-top:24px;font-size:12px;color:#999;">由 mail.58zy.vip 自动投递 · 用完即走，记忆长存</p>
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
        } catch (emailErr) {
          console.error("[Email Send Failed during Archive]", emailErr);
        }
      }

      // 4. 彻底清空该 Durable Object 的 SQLite 与闹钟
      await this.ctx.storage.deleteAll();
    } finally {
      this.isArchiving = false;
    }
  }
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
