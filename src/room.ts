import { DurableObject } from "cloudflare:workers";
import { sendResendBatch } from "./email";
import {
  AiEnv,
  captionPolaroidImage,
  drawIcebreakerTask,
  parseReceiptImage,
  writeClosingEditorial,
} from "./ai";

export interface Env extends AiEnv {
  ROOM_DO: DurableObjectNamespace<GhostRoom>;
  FIREWORK_DO: DurableObjectNamespace;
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
  revealAt: number;
  darkroom: boolean;
  adminToken: string;
  roomUrl: string;
  secretUnlockAt?: number;
}

interface MomentRow {
  id: number;
  author: string;
  kind: string;
  content: string;
  caption?: string;
  amount_cents: number;
  created_at: number;
}

interface SecretRow {
  id: number;
  content: string;
  created_at: number;
}

const VALID_IMAGE_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;

function shuffle<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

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
          caption TEXT DEFAULT '',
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
        CREATE TABLE IF NOT EXISTS secrets (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          content TEXT NOT NULL,
          created_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS subscribers (
          email TEXT PRIMARY KEY
        );
      `);
      try {
        this.ctx.storage.sql.exec("ALTER TABLE moments ADD COLUMN caption TEXT DEFAULT ''");
      } catch {}
    });
  }

  private getMeta(): RoomMeta | null {
    const row = this.ctx.storage.sql
      .exec<{ v: string }>("SELECT v FROM kv_meta WHERE k = 'meta'")
      .toArray()[0];
    return row ? (JSON.parse(row.v) as RoomMeta) : null;
  }

  private getFlag(key: string): string | null {
    const row = this.ctx.storage.sql
      .exec<{ v: string }>("SELECT v FROM kv_meta WHERE k = ?", key)
      .toArray()[0];
    return row?.v ?? null;
  }

  private getOnlineCount(): number {
    return this.ctx.getWebSockets().length;
  }

  private buildState() {
    const meta = this.getMeta();
    const expenseRows = this.ctx.storage.sql
      .exec<MomentRow>(
        "SELECT id, author, kind, content, COALESCE(caption,'') as caption, amount_cents, created_at FROM moments WHERE kind = 'expense' ORDER BY id DESC"
      )
      .toArray();
    const feedRows = this.ctx.storage.sql
      .exec<MomentRow>(
        "SELECT id, author, kind, content, COALESCE(caption,'') as caption, amount_cents, created_at FROM moments WHERE kind != 'expense' ORDER BY id DESC LIMIT 80"
      )
      .toArray();

    const now = Date.now();
    const isLocked = Boolean(meta?.darkroom && meta.revealAt > now);

    const moments = [...feedRows, ...expenseRows]
      .sort((a, b) => b.id - a.id)
      .map((m) => {
        if (m.kind === "photo" && isLocked) {
          return { ...m, content: "", caption: "", locked: true };
        }
        return { ...m, locked: false };
      });

    // 匿名真心话黑市：倒计时最后阶段或管理员开箱前绝不下发内容，开箱后彻底打乱顺序
    const unlockAt = meta?.secretUnlockAt ?? (meta ? meta.expireAt - 30 * 60_000 : 0);
    const secretsUnlocked = this.getFlag("secrets_unlocked") === "1" || (unlockAt > 0 && now >= unlockAt);
    const secretRows = this.ctx.storage.sql
      .exec<SecretRow>("SELECT id, content, created_at FROM secrets ORDER BY id DESC LIMIT 40")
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
          revealAt: meta.revealAt,
          darkroom: meta.darkroom,
          roomUrl: meta.roomUrl,
          secretUnlockAt: unlockAt,
        }
      : null;

    return {
      status: "active",
      meta: publicMeta,
      onlineCount: this.getOnlineCount(),
      moments,
      vote,
      secretCount: secretRows.length,
      secretsUnlocked,
      secrets: secretsUnlocked ? shuffle(secretRows.map((s) => s.content)) : [],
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

    if (url.pathname === "/ws" && request.headers.get("Upgrade") === "websocket") {
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.ctx.acceptWebSocket(server);
      server.send(JSON.stringify({ type: "sync", data: this.buildState() }));
      // 实时通知所有人篝火旁又多了一个人
      this.broadcast({ type: "online", onlineCount: this.getOnlineCount() });
      return new Response(null, { status: 101, webSocket: client });
    }

    if (url.pathname === "/internal/init" && request.method === "POST") {
      const body = (await request.json()) as RoomMeta & {
        creatorEmail?: string;
        welcomeNote?: string;
        voteTopic?: string;
        voteOptA?: string;
        voteOptB?: string;
      };

      const durationMs = Math.max(60_000, body.expireAt - Date.now());
      const secretUnlockAt =
        durationMs <= 10 * 60_000
          ? body.expireAt - Math.round(durationMs * 0.25)
          : body.expireAt - 30 * 60_000;

      const meta: RoomMeta = {
        slug: body.slug,
        title: body.title,
        theme: body.theme,
        expireAt: body.expireAt,
        revealAt: body.revealAt || 0,
        darkroom: Boolean(body.darkroom),
        adminToken: body.adminToken,
        roomUrl: body.roomUrl,
        secretUnlockAt,
      };

      this.ctx.storage.sql.exec(
        "INSERT OR REPLACE INTO kv_meta (k, v) VALUES ('meta', ?)",
        JSON.stringify(meta)
      );

      const welcome =
        (body.welcomeNote || "").trim() ||
        `欢迎来到「${meta.title}」！倒计时归零后，临时数据将被彻底销毁，仅封存数字纪念杂志与电影分镜卡。`;

      this.ctx.storage.sql.exec(
        "INSERT INTO moments (author, kind, content, caption, amount_cents, created_at) VALUES (?, 'note', ?, '', 0, ?)",
        "空间守护灵",
        welcome,
        Date.now()
      );

      this.ctx.storage.sql.exec(
        "INSERT INTO votes (topic, opt_a, opt_b, count_a, count_b) VALUES (?, ?, ?, 1, 0)",
        (body.voteTopic || "").trim() || "今晚的第一轮活动是？",
        (body.voteOptA || "").trim() || "微醺夜聊局",
        (body.voteOptB || "").trim() || "城市夜游探险"
      );

      if (body.creatorEmail) {
        this.ctx.storage.sql.exec(
          "INSERT OR IGNORE INTO subscribers (email) VALUES (?)",
          body.creatorEmail
        );
      }

      await this.ctx.storage.setAlarm(meta.expireAt);
      return Response.json({ ok: true });
    }

    if (url.pathname === "/internal/seal-expired" && request.method === "POST") {
      await this.archiveAndSelfDestruct();
      return Response.json({ ok: true });
    }

    if (url.pathname === "/api/state") {
      return Response.json(this.buildState());
    }

    // 🔥 电子篝火：往火堆扔一根柴（全员实时同步火花与声效）
    if (url.pathname === "/api/campfire/wood" && request.method === "POST") {
      const body = (await request.json().catch(() => ({}))) as { author?: string };
      const author = (body.author || "旅伴").trim().slice(0, 12) || "旅伴";
      this.broadcast({ type: "wood", author, onlineCount: this.getOnlineCount() });
      return Response.json({ ok: true, onlineCount: this.getOnlineCount() });
    }

    // 🕵️ 匿名真心话黑市：投递秘密（不存任何作者信息！）
    if (url.pathname === "/api/secrets" && request.method === "POST") {
      const body = (await request.json()) as { content?: string };
      const content = (body.content || "").trim().slice(0, 140);
      if (!content) return Response.json({ error: "写下一句悄悄话再扔进匣子吧" }, { status: 400 });

      const countRow = this.ctx.storage.sql
        .exec<{ c: number }>("SELECT COUNT(*) as c FROM secrets")
        .toArray()[0];
      if ((countRow?.c ?? 0) >= 40) {
        return Response.json({ error: "秘密匣已经塞满 40 张纸条啦！" }, { status: 400 });
      }

      this.ctx.storage.sql.exec(
        "INSERT INTO secrets (content, created_at) VALUES (?, ?)",
        content,
        Date.now()
      );
      const state = this.buildState();
      this.broadcast({ type: "sync", data: state });
      return Response.json(state);
    }

    // 管理员提前开箱揭晓所有匿名秘密
    if (url.pathname === "/api/secrets/unlock" && request.method === "POST") {
      const body = (await request.json()) as { token?: string };
      const meta = this.getMeta();
      if (!meta || body.token !== meta.adminToken) {
        return Response.json({ error: "仅管理员可提前开箱揭晓秘密" }, { status: 403 });
      }
      this.ctx.storage.sql.exec(
        "INSERT OR REPLACE INTO kv_meta (k, v) VALUES ('secrets_unlocked', '1')"
      );
      const state = this.buildState();
      this.broadcast({ type: "sync", data: state });
      return Response.json(state);
    }

    if (url.pathname === "/api/ai/receipt" && request.method === "POST") {
      const body = (await request.json()) as { image?: string };
      const img = (body.image || "").trim();
      if (!img || img.length > 300_000 || !VALID_IMAGE_RE.test(img)) {
        return Response.json({ error: "请上传有效的清晰小票图片" }, { status: 400 });
      }
      const parsed = await parseReceiptImage(this.env, img);
      if (!parsed) {
        return Response.json(
          { error: "未识别到清晰金额（请检查 GEMINI_API_KEY 或重拍清晰一点）" },
          { status: 422 }
        );
      }
      return Response.json(parsed);
    }

    if (url.pathname === "/api/ai/task" && request.method === "POST") {
      const meta = this.getMeta();
      const recentNotes = this.ctx.storage.sql
        .exec<{ content: string }>(
          "SELECT content FROM moments WHERE kind = 'note' ORDER BY id DESC LIMIT 5"
        )
        .toArray()
        .map((r) => r.content);

      const card = await drawIcebreakerTask(this.env, meta?.title || "聚会", recentNotes);
      this.ctx.storage.sql.exec(
        "INSERT INTO moments (author, kind, content, caption, amount_cents, created_at) VALUES (?, 'note', ?, '', 0, ?)",
        `🎲 ${card.tag}`,
        card.task,
        Date.now()
      );
      const state = this.buildState();
      this.broadcast({ type: "sync", data: state });
      return Response.json({ ...state, drawn: card });
    }

    if (url.pathname === "/api/moment" && request.method === "POST") {
      const body = (await request.json()) as {
        author?: string;
        kind?: "note" | "photo" | "expense";
        content?: string;
        amountCents?: number;
        aiCaption?: boolean;
      };
      const author = (body.author || "旅伴").trim().slice(0, 16) || "旅伴";
      const kind = ["note", "photo", "expense"].includes(body.kind || "") ? body.kind! : "note";
      const content = (body.content || "").trim();
      const amountCents = Math.max(0, Math.min(10_000_000, Math.floor(body.amountCents || 0)));

      if (!content) return Response.json({ error: "内容不能为空" }, { status: 400 });

      let caption = "";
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
        if (body.aiCaption !== false) {
          const meta = this.getMeta();
          caption = await captionPolaroidImage(this.env, content, meta?.title || "聚会");
        }
      }

      if (kind === "expense" && amountCents <= 0) {
        return Response.json({ error: "请输入大于 0 的金额" }, { status: 400 });
      }

      this.ctx.storage.sql.exec(
        "INSERT INTO moments (author, kind, content, caption, amount_cents, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        author,
        kind,
        kind === "photo" ? content : content.slice(0, 300),
        caption,
        amountCents,
        Date.now()
      );

      const state = this.buildState();
      this.broadcast({ type: "sync", data: state });
      return Response.json(state);
    }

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

    if (url.pathname === "/api/reveal-now" && request.method === "POST") {
      const body = (await request.json()) as { token?: string };
      const meta = this.getMeta();
      if (!meta || body.token !== meta.adminToken) {
        return Response.json({ error: "仅管理员可提前开灯显影" }, { status: 403 });
      }
      meta.darkroom = false;
      meta.revealAt = 0;
      this.ctx.storage.sql.exec(
        "INSERT OR REPLACE INTO kv_meta (k, v) VALUES ('meta', ?)",
        JSON.stringify(meta)
      );
      const state = this.buildState();
      this.broadcast({ type: "sync", data: state });
      return Response.json(state);
    }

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
    this.broadcast({ type: "online", onlineCount: this.getOnlineCount() });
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
          "SELECT id, author, kind, content, COALESCE(caption,'') as caption, amount_cents, created_at FROM moments ORDER BY id ASC"
        )
        .toArray();

      const allSecrets = shuffle(
        this.ctx.storage.sql
          .exec<SecretRow>("SELECT id, content, created_at FROM secrets")
          .toArray()
          .map((s) => s.content)
      ).slice(0, 20);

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

      const notes = allMoments.filter((m) => m.kind === "note").slice(0, 35);
      let photos = allMoments.filter((m) => m.kind === "photo").slice(0, 8);
      const photoCount = allMoments.filter((m) => m.kind === "photo").length;

      const editorialData = await writeClosingEditorial(this.env, {
        title: meta.title,
        notes: notes.filter((n) => n.author !== "空间守护灵"),
        paidByPerson,
        photoCount,
        secretCount: allSecrets.length,
      });

      const buildZine = (photoList: MomentRow[]) => ({
        title: meta.title,
        slug: meta.slug,
        theme: meta.theme,
        archivedAt: Date.now(),
        editorial: editorialData.editorial,
        awards: editorialData.awards,
        movie: editorialData.movie,
        secrets: allSecrets,
        stats: {
          momentCount: allMoments.length,
          photoCount,
          totalExpenseYuan: (totalExpenseCents / 100).toFixed(2),
        },
        paidByPerson,
        photos: photoList,
        notes,
        expenses,
      });

      let zine = buildZine(photos);
      while (JSON.stringify(zine).length > 1_500_000 && photos.length > 0) {
        photos = photos.slice(0, -1);
        zine = buildZine(photos);
      }

      await this.env.DB.prepare("UPDATE rooms SET status = 'archived', zine_json = ? WHERE slug = ?")
        .bind(JSON.stringify(zine), meta.slug)
        .run();

      this.broadcast({ type: "archived", zine });
      for (const ws of this.ctx.getWebSockets()) {
        try {
          ws.close(1000, "58h expired");
        } catch {}
      }

      if (subscribers.length > 0) {
        try {
          const castHtml = (editorialData.movie?.cast || [])
            .map(
              (c) =>
                `<p style="margin:6px 0;font-size:13px;">🎬 <b>${escapeHtml(c.name)}</b> 饰 <i>${escapeHtml(c.role)}</i>：“${escapeHtml(c.quote)}”</p>`
            )
            .join("");

          const awardsHtml = (editorialData.awards || [])
            .map(
              (a) =>
                `<p style="margin:6px 0;"><b>${escapeHtml(a.badge)}</b> · ${escapeHtml(a.winner)} <span style="color:#666;font-size:13px;">（${escapeHtml(a.reason)}）</span></p>`
            )
            .join("");

          const notesHtml = notes
            .slice(0, 8)
            .map(
              (n) =>
                `<li style="margin:6px 0;"><b>${escapeHtml(n.author)}</b>：${escapeHtml(n.content)}</li>`
            )
            .join("");

          const html = `
            <div style="font-family:-apple-system,BlinkMacSystemFont,sans-serif;max-width:560px;margin:0 auto;background:#F7F4EF;padding:28px;border-radius:16px;color:#1A1917;">
              <div style="font-size:12px;letter-spacing:2px;color:#D95D39;font-weight:700;">58ZY · MEMORY ARCHIVE</div>
              <h1 style="margin:8px 0 12px;font-size:24px;">《${escapeHtml(meta.title)}》已优雅谢幕</h1>
              <blockquote style="background:#fff;margin:14px 0;padding:16px;border-left:4px solid #D95D39;border-radius:8px;line-height:1.7;color:#333;">
                ${escapeHtml(editorialData.editorial)}
              </blockquote>
              <div style="background:#1A1917;color:#F4EFE6;padding:18px;border-radius:12px;margin:14px 0;">
                <div style="font-size:11px;letter-spacing:2px;color:#F59E0B;">AI DIRECTOR CUT · ${escapeHtml(editorialData.movie.style)}</div>
                <div style="font-size:20px;font-weight:700;margin:6px 0 2px;">《${escapeHtml(editorialData.movie.title)}》</div>
                <div style="font-size:11px;opacity:.7;margin-bottom:10px;">${escapeHtml(editorialData.movie.enTitle)}</div>
                ${castHtml}
              </div>
              ${awardsHtml ? `<div style="background:#fff;padding:16px;border-radius:12px;margin:14px 0;border:1px solid #E5DFD5;"><div style="font-weight:700;margin-bottom:6px;">🏅 本场趣味颁奖台</div>${awardsHtml}</div>` : ""}
              ${notesHtml ? `<h3 style="margin:16px 0 8px;">✨ 现场金句摘录</h3><ul style="padding-left:18px;line-height:1.6;">${notesHtml}</ul>` : ""}
              <div style="margin-top:24px;">
                <a href="${escapeHtml(meta.roomUrl)}" style="display:inline-block;background:#1A1917;color:#F7F4EF;text-decoration:none;padding:12px 22px;border-radius:999px;font-weight:600;">打开《数字纪念杂志》完整版（含照片与秘密纸条）→</a>
              </div>
              <p style="margin-top:24px;font-size:12px;color:#999;">由 mail.58zy.vip 自动投递 · 用完即走，记忆长存</p>
            </div>
          `;

          await sendResendBatch(
            this.env,
            subscribers.map((to) => ({
              to,
              subject: `📮 你的「${meta.title}」58小时数字纪念报 & 电影海报已送达`,
              html,
            }))
          );
        } catch (emailErr) {
          console.error("[Email Send Failed during Archive]", emailErr);
        }
      }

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
