import { GhostRoom, Env } from "./room";
import { FireworkPlaza } from "./fireworks";
import { sendResendEmail } from "./email";
import { generateVibe, publishStoryVolume, parseInvoiceGeneral } from "./ai";
import { ensureWeddingTables, handleWeddingRequest } from "./wedding";
import { handleSafetyRequest } from "./safety";

export { GhostRoom, FireworkPlaza };

type IndexEnv = Env & { RESEND_WEBHOOK_SECRET?: string };

const RESERVED_SLUGS = new Set(["www", "mail", "api", "admin", "app", "cdn", "static"]);
const VALID_THEMES = new Set(["film", "forest", "y2k", "midnight"]);
const VALID_SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,22}[a-z0-9])?$/;
const CHAPTERS_PER_VOLUME = 50;
const DEFAULT_OPENING =
  "凌晨两点，便利店的自动门突然开了一次，但门外没有风，也没有人，只有地上躺着一张写着「2027」的旧车票……";

let extraTablesReady = false;

function escapeHtml(str: string): string {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function verifySvixSignature(
  request: Request,
  rawBody: string,
  secret: string
): Promise<boolean> {
  const svixId = request.headers.get("svix-id") || "";
  const svixTs = request.headers.get("svix-timestamp") || "";
  const svixSig = request.headers.get("svix-signature") || "";
  if (!svixId || !svixTs || !svixSig) return false;

  const tsNum = Number(svixTs);
  if (isNaN(tsNum) || Math.abs(Date.now() / 1000 - tsNum) > 300) return false;

  try {
    const cleanSecret = secret.trim().replace(/^whsec_/, "");
    const keyBytes = Uint8Array.from(atob(cleanSecret), (c) => c.charCodeAt(0));
    const key = await crypto.subtle.importKey(
      "raw",
      keyBytes.buffer,
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
    const signedPayload = `${svixId}.${svixTs}.${rawBody}`;
    const sigBuf = await crypto.subtle.sign(
      "HMAC",
      key,
      new TextEncoder().encode(signedPayload)
    );
    const expectedB64 = btoa(String.fromCharCode(...new Uint8Array(sigBuf)));

    for (const part of svixSig.split(/\s+/)) {
      const [ver, sig] = part.split(",");
      if (ver === "v1" && sig && safeEqual(sig, expectedB64)) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

function resolveRoomSlug(request: Request): { slug: string | null; isRoomPage: boolean } {
  const url = new URL(request.url);
  const pathMatch = url.pathname.match(/^\/r\/([a-z0-9-]+)\/?$/i);
  if (pathMatch) {
    return { slug: pathMatch[1].toLowerCase(), isRoomPage: true };
  }
  const paramSlug = url.searchParams.get("room") || request.headers.get("x-room-slug");
  return {
    slug: paramSlug ? paramSlug.trim().toLowerCase() : null,
    isRoomPage: url.pathname === "/" && Boolean(paramSlug),
  };
}

async function checkIpRateLimit(db: D1Database, key: string, maxPerHour: number): Promise<boolean> {
  const now = Date.now();
  const row = await db
    .prepare("SELECT count, reset_at FROM rate_limits WHERE ip = ?")
    .bind(key)
    .first<{ count: number; reset_at: number }>();

  if (!row || now > row.reset_at) {
    await db
      .prepare("INSERT OR REPLACE INTO rate_limits (ip, count, reset_at) VALUES (?, 1, ?)")
      .bind(key, now + 3600_000)
      .run();
    return true;
  }
  if (row.count >= maxPerHour) return false;
  await db.prepare("UPDATE rate_limits SET count = count + 1 WHERE ip = ?").bind(key).run();
  return true;
}

async function ensureExtraTables(db: D1Database) {
  if (extraTablesReady) return;
  await db.batch([
    db.prepare(
      `CREATE TABLE IF NOT EXISTS rate_limits (
        ip TEXT PRIMARY KEY,
        count INTEGER NOT NULL,
        reset_at INTEGER NOT NULL
      )`
    ),
    db.prepare(
      `CREATE TABLE IF NOT EXISTS capsules (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        room_slug TEXT NOT NULL,
        room_title TEXT NOT NULL,
        author TEXT NOT NULL,
        email TEXT NOT NULL,
        message TEXT NOT NULL,
        send_at INTEGER NOT NULL,
        sent INTEGER NOT NULL DEFAULT 0
      )`
    ),
    db.prepare(
      `CREATE TABLE IF NOT EXISTS story_chapters (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        author TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'web',
        content TEXT NOT NULL,
        created_at INTEGER NOT NULL
      )`
    ),
    db.prepare(
      `CREATE TABLE IF NOT EXISTS story_volumes (
        vol INTEGER PRIMARY KEY,
        title TEXT NOT NULL,
        blurb TEXT NOT NULL,
        summary TEXT NOT NULL,
        next_opening TEXT NOT NULL,
        author_count INTEGER NOT NULL,
        chapter_count INTEGER NOT NULL,
        chapters_json TEXT NOT NULL,
        published_at INTEGER NOT NULL
      )`
    ),
    db.prepare(
      `CREATE TABLE IF NOT EXISTS firework_subs (
        email TEXT PRIMARY KEY,
        created_at INTEGER NOT NULL
      )`
    ),
    // 扩展表 1：证件/定检/到期日历预警表
    db.prepare(
      `CREATE TABLE IF NOT EXISTS reminders (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        due_date TEXT NOT NULL,
        advance_days INTEGER NOT NULL DEFAULT 30,
        email TEXT NOT NULL,
        note TEXT DEFAULT '',
        last_notified TEXT DEFAULT '',
        created_at INTEGER NOT NULL
      )`
    ),
    // 扩展表 2：电脑邮件隔空发给手机随手记的临时收件池（取走即删，零留存）
    db.prepare(
      `CREATE TABLE IF NOT EXISTS pending_notes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        box_key TEXT NOT NULL,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        created_at INTEGER NOT NULL
      )`
    ),
  ]);
  extraTablesReady = true;
}

function cleanEmailReplyText(raw: string): string {
  return raw
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith(">") && !/^On .+ wrote:$/i.test(line.trim()))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 400);
}

interface StoryChapterRow {
  id: number;
  author: string;
  source: string;
  content: string;
  created_at: number;
}

interface StoryVolumeRow {
  vol: number;
  title: string;
  blurb: string;
  summary: string;
  next_opening: string;
  author_count: number;
  chapter_count: number;
  chapters_json: string;
  published_at: number;
}

interface ReminderRow {
  id: number;
  title: string;
  due_date: string;
  advance_days: number;
  email: string;
  note: string;
  last_notified: string;
}

async function getStoryPayload(db: D1Database) {
  await ensureExtraTables(db);
  const chaptersRes = await db
    .prepare(
      `SELECT * FROM (
         SELECT id, author, source, content, created_at
         FROM story_chapters ORDER BY id DESC LIMIT ?
       ) ORDER BY id ASC`
    )
    .bind(CHAPTERS_PER_VOLUME)
    .all<StoryChapterRow>();

  const volumesRes = await db
    .prepare(
      `SELECT vol, title, blurb, summary, next_opening, author_count, chapter_count, chapters_json, published_at
       FROM story_volumes ORDER BY vol DESC LIMIT 20`
    )
    .all<StoryVolumeRow>();

  const rawVolumes = volumesRes.results || [];
  const latestVol = rawVolumes[0];
  const currentVol = (latestVol?.vol ?? 0) + 1;
  const nextOpening = latestVol?.next_opening || DEFAULT_OPENING;

  const volumes = rawVolumes.map((v) => ({
    vol: v.vol,
    title: v.title,
    blurb: v.blurb,
    summary: v.summary,
    authorCount: v.author_count,
    chapterCount: v.chapter_count,
    publishedAt: v.published_at,
    chapters: (() => {
      try {
        return JSON.parse(v.chapters_json);
      } catch {
        return [];
      }
    })(),
  }));

  return {
    currentVol,
    chapterTarget: CHAPTERS_PER_VOLUME,
    nextOpening,
    chapters: chaptersRes.results || [],
    volumes,
  };
}

async function appendStoryChapterAndMaybePublish(
  env: IndexEnv,
  author: string,
  source: "web" | "email",
  content: string
) {
  await ensureExtraTables(env.DB);
  await env.DB.prepare(
    "INSERT INTO story_chapters (author, source, content, created_at) VALUES (?, ?, ?, ?)"
  )
    .bind(author, source, content, Date.now())
    .run();

  const countRow = await env.DB.prepare("SELECT COUNT(*) as c FROM story_chapters").first<{
    c: number;
  }>();
  let publishedVolume: { vol: number; title: string; blurb: string } | null = null;

  if ((countRow?.c ?? 0) >= CHAPTERS_PER_VOLUME) {
    const batchRes = await env.DB.prepare(
      `SELECT id, author, source, content, created_at
       FROM story_chapters ORDER BY id ASC LIMIT ?`
    )
      .bind(CHAPTERS_PER_VOLUME)
      .all<StoryChapterRow>();

    const finished = batchRes.results || [];
    if (finished.length >= CHAPTERS_PER_VOLUME) {
      const maxId = finished[finished.length - 1].id;
      const maxVolRow = await env.DB.prepare(
        "SELECT COALESCE(MAX(vol), 0) as mv FROM story_volumes"
      ).first<{ mv: number }>();
      const nextVol = (maxVolRow?.mv ?? 0) + 1;
      const authorCount = new Set(finished.map((c) => c.author)).size;

      const meta = await publishStoryVolume(
        env,
        nextVol,
        finished.map((c) => ({ author: c.author, content: c.content }))
      );

      await env.DB.prepare(
        `INSERT OR REPLACE INTO story_volumes
         (vol, title, blurb, summary, next_opening, author_count, chapter_count, chapters_json, published_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          nextVol,
          meta.title,
          meta.blurb,
          meta.summary,
          meta.nextOpening,
          authorCount,
          finished.length,
          JSON.stringify(finished),
          Date.now()
        )
        .run();

      await env.DB.prepare("DELETE FROM story_chapters WHERE id <= ?").bind(maxId).run();
      publishedVolume = { vol: nextVol, title: meta.title, blurb: meta.blurb };
    }
  }

  return publishedVolume;
}

export default {
  async fetch(request: Request, env: IndexEnv): Promise<Response> {
    try {
      const url = new URL(request.url);
      const host = url.hostname.toLowerCase();

      if (/\.(css|js|png|jpg|webp|svg|ico)$/i.test(url.pathname)) {
        return env.ASSETS.fetch(request);
      }

      // 辅助函数：静态 HTML UTF-8 分发
      const serveHtmlPage = async (assetPath: string) => {
        const res = await env.ASSETS.fetch(new URL(assetPath, request.url));
        const headers = new Headers(res.headers);
        headers.set("content-type", "text/html; charset=utf-8");
        headers.set("cache-control", "no-store");
        return new Response(res.body, { status: res.status, headers });
      };

      // 1. 私人九宫格聚合桌面 (/my 或 /app)
      if (
        (url.pathname === "/my" || url.pathname === "/my/" || url.pathname === "/app" || url.pathname === "/app/") &&
        request.method === "GET"
      ) {
        return serveHtmlPage("/my.html");
      }

      // 2. 随手拍发票/小票转报销 Excel (/bill)
      if ((url.pathname === "/bill" || url.pathname === "/bill/") && request.method === "GET") {
        return serveHtmlPage("/bill.html");
      }
      if (url.pathname === "/api/bill/ocr" && request.method === "POST") {
        const ip = request.headers.get("cf-connecting-ip") || "local";
        await ensureExtraTables(env.DB);
        if (!(await checkIpRateLimit(env.DB, `bill_ocr:${ip}`, 30))) {
          return Response.json({ error: "识别过于频繁，请稍候再试" }, { status: 429 });
        }
        const body = (await request.json().catch(() => ({}))) as { image?: string };
        const img = (body.image || "").trim();
        if (!img || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(img)) {
          return Response.json({ error: "请上传清晰的发票或小票照片" }, { status: 400 });
        }
        const res = await parseInvoiceGeneral(env, img);
        if (!res) return Response.json({ error: "未能识别到发票关键信息，请换个角度重试" }, { status: 422 });
        return Response.json({ ok: true, invoice: res });
      }

      // 3. 证件/安全阀定检到期邮件预警台 (/remind)
      if ((url.pathname === "/remind" || url.pathname === "/remind/") && request.method === "GET") {
        return serveHtmlPage("/remind.html");
      }
      if (url.pathname === "/api/reminders" && request.method === "GET") {
        await ensureExtraTables(env.DB);
        const email = (url.searchParams.get("email") || "").trim().toLowerCase();
        if (!email) return Response.json({ reminders: [] });
        const rows = await env.DB.prepare(
          "SELECT id, title, due_date, advance_days, email, note, last_notified FROM reminders WHERE email = ? ORDER BY due_date ASC LIMIT 80"
        )
          .bind(email)
          .all<ReminderRow>();
        return Response.json({ reminders: rows.results || [] });
      }
      if (url.pathname === "/api/reminders" && request.method === "POST") {
        await ensureExtraTables(env.DB);
        const body = (await request.json().catch(() => ({}))) as {
          title?: string;
          dueDate?: string;
          advanceDays?: number;
          email?: string;
          note?: string;
        };
        const title = (body.title || "").trim().slice(0, 40);
        const dueDate = (body.dueDate || "").trim().slice(0, 10);
        const email = (body.email || "").trim().toLowerCase();
        const note = (body.note || "").trim().slice(0, 80);
        const advanceDays = Math.max(1, Math.min(180, Math.floor(body.advanceDays || 30)));
        if (!title || !dueDate || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          return Response.json({ error: "请完整填写事项名称、到期日期与有效邮箱" }, { status: 400 });
        }

        await env.DB.prepare(
          "INSERT INTO reminders (title, due_date, advance_days, email, note, created_at) VALUES (?, ?, ?, ?, ?, ?)"
        )
          .bind(title, dueDate, advanceDays, email, note, Date.now())
          .run();
        return Response.json({ ok: true });
      }
      if (url.pathname === "/api/reminders/delete" && request.method === "POST") {
        await ensureExtraTables(env.DB);
        const body = (await request.json().catch(() => ({}))) as { id?: number; email?: string };
        const id = Number(body.id);
        const email = (body.email || "").trim().toLowerCase();
        if (id && email) {
          await env.DB.prepare("DELETE FROM reminders WHERE id = ? AND email = ?")
            .bind(id, email)
            .run();
        }
        return Response.json({ ok: true });
      }

      // 4. 现场作业票打卡 + 六大介质离线 MSDS 速查 (/check)
      if ((url.pathname === "/check" || url.pathname === "/check/") && request.method === "GET") {
        return serveHtmlPage("/check.html");
      }

      // 5. 日常随手记本 + 邮箱隔空传字拉取
      if ((url.pathname === "/notes" || url.pathname === "/notes/") && request.method === "GET") {
        return serveHtmlPage("/notes.html");
      }
      // 手机从临时池拉取电脑发来的邮件便签（拉取后立即物理删除，零数据留存）
      if (url.pathname === "/api/notes/inbound-pull" && request.method === "POST") {
        await ensureExtraTables(env.DB);
        const body = (await request.json().catch(() => ({}))) as { boxKey?: string };
        const boxKey = (body.boxKey || "note").trim().toLowerCase().slice(0, 32);
        const rows = await env.DB.prepare(
          "SELECT id, title, content, created_at FROM pending_notes WHERE box_key = ? ORDER BY id ASC LIMIT 20"
        )
          .bind(boxKey)
          .all<{ id: number; title: string; content: string; created_at: number }>();

        const pulled = rows.results || [];
        if (pulled.length) {
          const ids = pulled.map((p) => p.id);
          await env.DB.prepare(
            `DELETE FROM pending_notes WHERE id IN (${ids.map(() => "?").join(",")})`
          )
            .bind(...ids)
            .run();
        }
        return Response.json({ notes: pulled });
      }

      if (url.pathname === "/api/notes/backup" && request.method === "POST") {
        const ip = request.headers.get("cf-connecting-ip") || "local";
        await ensureExtraTables(env.DB);
        if (!(await checkIpRateLimit(env.DB, `notes_bak:${ip}`, 6))) {
          return Response.json({ error: "邮件备份太频繁啦，每小时最多 6 次" }, { status: 429 });
        }
        const body = (await request.json().catch(() => ({}))) as {
          email?: string;
          notes?: Array<{ title?: string; content?: string; updatedAt?: number; pinned?: boolean }>;
        };
        const email = (body.email || "").trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          return Response.json({ error: "请输入有效的收件邮箱" }, { status: 400 });
        }
        const list = Array.isArray(body.notes) ? body.notes.slice(0, 200) : [];
        if (!list.length) return Response.json({ error: "当前没有可备份的笔记" }, { status: 400 });

        const itemsHtml = list
          .map((n, idx) => {
            const title = escapeHtml(String(n.title || "无标题").slice(0, 80));
            const content = escapeHtml(String(n.content || "").slice(0, 2000)).replace(/\r?\n/g, "<br/>");
            const timeStr = n.updatedAt
              ? new Date(n.updatedAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })
              : "";
            return `
              <div style="background:#fff;border:1px solid #E7E5E4;border-radius:10px;padding:14px 16px;margin-bottom:12px;">
                <div style="font-size:15px;font-weight:700;color:#1C1917;margin-bottom:4px;">
                  ${n.pinned ? "📌 " : ""}${idx + 1}. ${title}
                </div>
                ${timeStr ? `<div style="font-size:11px;color:#78716C;margin-bottom:8px;">${escapeHtml(timeStr)}</div>` : ""}
                <div style="font-size:14px;line-height:1.7;color:#44403C;">${content || "（空）"}</div>
              </div>`;
          })
          .join("");

        const html = `
          <div style="font-family:-apple-system,BlinkMacSystemFont,sans-serif;max-width:600px;margin:0 auto;background:#F6F5F0;padding:24px;border-radius:14px;color:#1C1917;">
            <div style="font-size:11px;letter-spacing:2px;color:#D97706;font-weight:700;">58ZY · DAILY NOTES BACKUP</div>
            <h2 style="margin:6px 0 4px;">📝 随手记全量备份（共 ${list.length} 条）</h2>
            <p style="font-size:12px;color:#78716C;margin:0 0 16px;">由 go.58zy.vip/notes 发起即时备份，服务器未留存任何笔记原文。</p>
            ${itemsHtml}
          </div>`;

        const res = await sendResendEmail(env, {
          to: email,
          subject: `📝 你的「随手记」备份已送达（共 ${list.length} 条）`,
          html,
        });
        if (!res.ok) return Response.json({ error: res.error || "发送失败" }, { status: 500 });
        return Response.json({ ok: true, count: list.length });
      }

      // 化工安环总结工作台（纯本地隐私不落库）
      if (
        url.pathname === "/safety" ||
        url.pathname === "/safety/" ||
        url.pathname.startsWith("/api/safety/")
      ) {
        return handleSafetyRequest(request, env);
      }

      // 独立婚礼品牌域名：xi.58zy.vip
      if (
        host === "xi.58zy.vip" ||
        url.pathname === "/wedding" ||
        url.pathname === "/wedding/" ||
        url.pathname.startsWith("/w/") ||
        url.pathname.startsWith("/api/wedding/")
      ) {
        return handleWeddingRequest(request, env);
      }

      // 2027 跨年实时同步电子烟花墙
      if (url.pathname === "/fireworks" && request.method === "GET") {
        return serveHtmlPage("/fireworks.html");
      }
      if (url.pathname.startsWith("/api/fireworks/")) {
        if (url.pathname === "/api/fireworks/subscribe" && request.method === "POST") {
          const body = (await request.json()) as { email?: string };
          const email = (body.email || "").trim().toLowerCase();
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            return Response.json({ error: "请输入有效邮箱" }, { status: 400 });
          }
          await ensureExtraTables(env.DB);
          await env.DB.prepare(
            "INSERT OR IGNORE INTO firework_subs (email, created_at) VALUES (?, ?)"
          )
            .bind(email, Date.now())
            .run();
          return Response.json({ ok: true });
        }
        const fwStub = env.FIREWORK_DO.get(env.FIREWORK_DO.idFromName("nye-2027"));
        if (url.pathname === "/api/fireworks/launch" && request.method === "POST") {
          const headers = new Headers(request.headers);
          headers.set("x-client-ip", request.headers.get("cf-connecting-ip") || "local");
          return fwStub.fetch(
            new Request(request.url, { method: "POST", headers, body: request.body })
          );
        }
        return fwStub.fetch(request);
      }

      // 回邮件接龙小说 + 满 50 章结集出版
      if (url.pathname === "/story" && request.method === "GET") {
        return serveHtmlPage("/story.html");
      }
      if (url.pathname === "/api/story" && request.method === "GET") {
        return Response.json(await getStoryPayload(env.DB));
      }
      if (url.pathname === "/api/story" && request.method === "POST") {
        const ip = request.headers.get("cf-connecting-ip") || "local";
        const ok = await checkIpRateLimit(env.DB, `story:${ip}`, 25);
        if (!ok) return Response.json({ error: "续写太快啦，歇一口气吧" }, { status: 429 });

        const body = (await request.json()) as { author?: string; content?: string };
        const author = (body.author || "神秘写手").trim().slice(0, 16) || "神秘写手";
        const content = (body.content || "").trim().slice(0, 400);
        if (content.length < 2) {
          return Response.json({ error: "至少写两个字接着往下编吧～" }, { status: 400 });
        }

        const publishedVolume = await appendStoryChapterAndMaybePublish(env, author, "web", content);
        const payload = await getStoryPayload(env.DB);
        return Response.json({ ok: true, publishedVolume, ...payload });
      }

      // Resend Inbound 邮件 Webhook（自动分流：转便签 VS 接龙小说）
      if (url.pathname === "/api/webhooks/resend-inbound" && request.method === "POST") {
        const rawBodyText = await request.text();

        if (env.RESEND_WEBHOOK_SECRET?.trim()) {
          const valid = await verifySvixSignature(request, rawBodyText, env.RESEND_WEBHOOK_SECRET);
          if (!valid) {
            console.warn("[Inbound] Svix signature failed");
            return Response.json({ error: "Invalid signature" }, { status: 401 });
          }
        }

        let event: {
          type?: string;
          data?: { email_id?: string; from?: string; to?: string[]; subject?: string };
        } | null = null;
        try {
          event = JSON.parse(rawBodyText);
        } catch {
          return Response.json({ error: "Invalid JSON" }, { status: 400 });
        }

        if (event?.type === "email.received" && event.data?.email_id && env.RESEND_API_KEY) {
          try {
            const res = await fetch(
              `https://api.resend.com/emails/receiving/${encodeURIComponent(event.data.email_id)}`,
              {
                headers: {
                  Authorization: `Bearer ${env.RESEND_API_KEY.trim()}`,
                  "User-Agent": "58zy-vip/1.0",
                },
              }
            );
            if (res.ok) {
              const mail = (await res.json()) as {
                from?: string;
                to?: string[];
                subject?: string;
                text?: string | null;
                html?: string | null;
              };

              const toStr = (mail.to || event.data.to || []).join(" ").toLowerCase();
              const subj = mail.subject || event.data.subject || "";
              const bodyText = cleanEmailReplyText(mail.text || mail.html || subj || "");

              await ensureExtraTables(env.DB);

              // 智能分流 1：如果收件人包含 note 前缀，或主题含 [便签]/[note]，存入临时便签池等手机拉取
              if (/note[a-z0-9_-]*@mail\.58zy\.vip/i.test(toStr) || /\[(?:便签|note)\]/i.test(subj)) {
                const matchBox = toStr.match(/([a-z0-9_-]+)@mail\.58zy\.vip/i);
                const boxKey = matchBox ? matchBox[1].toLowerCase() : "note";
                const noteTitle = subj.replace(/\[(?:便签|note)\]/gi, "").trim().slice(0, 60) || "邮箱隔空便签";
                if (bodyText.length >= 1) {
                  await env.DB.prepare(
                    "INSERT INTO pending_notes (box_key, title, content, created_at) VALUES (?, ?, ?, ?)"
                  )
                    .bind(boxKey, noteTitle, bodyText, Date.now())
                    .run();
                  console.log("[Inbound Note Saved]", boxKey, noteTitle);
                }
              }
              // 智能分流 2：其余默认作为接龙小说续写
              else if (bodyText.length >= 1) {
                const rawFrom = mail.from || event.data.from || "神秘邮差";
                const nick =
                  rawFrom.replace(/<[^>]+>/g, "").replace(/["']/g, "").trim().slice(0, 16) || "匿名笔友";
                await appendStoryChapterAndMaybePublish(env, nick, "email", bodyText);
                console.log("[Inbound Story Saved]", nick);
              }
            }
          } catch (err) {
            console.error("[Inbound Error]", err);
          }
        }
        return Response.json({ received: true });
      }

      // 常规 58 小时活动空间 (/r/slug 或 ?room=slug)
      const { slug, isRoomPage } = resolveRoomSlug(request);
      if (slug) {
        let roomRecord = await env.DB.prepare(
          "SELECT slug, title, status, expire_at, zine_json FROM rooms WHERE slug = ?"
        )
          .bind(slug)
          .first<{
            slug: string;
            title: string;
            status: string;
            expire_at: number;
            zine_json: string | null;
          }>();

        if (!roomRecord) {
          return new Response(
            `<!doctype html><meta charset="utf-8"><body style="font-family:sans-serif;text-align:center;padding:60px;background:#F7F4EF;color:#1A1917;">
              <h1>🍃 这个 58 小时空间不存在或已消散</h1>
              <p><a href="/" style="color:#D95D39;">回到 ${escapeHtml(env.ROOT_DOMAIN)} 创建一个新的 →</a></p>
            </body>`,
            { status: 404, headers: { "content-type": "text/html; charset=utf-8" } }
          );
        }

        if (roomRecord.status === "active" && Date.now() >= roomRecord.expire_at) {
          const stub = env.ROOM_DO.get(env.ROOM_DO.idFromName(slug));
          await stub.fetch("https://internal/internal/seal-expired", { method: "POST" });
          const refreshed = await env.DB.prepare(
            "SELECT slug, title, status, expire_at, zine_json FROM rooms WHERE slug = ?"
          )
            .bind(slug)
            .first<typeof roomRecord>();
          if (refreshed) roomRecord = refreshed;
        }

        if (url.pathname === "/api/capsules" && request.method === "POST") {
          const body = (await request.json()) as {
            author?: string;
            email?: string;
            message?: string;
            days?: number;
          };
          const email = (body.email || "").trim().toLowerCase();
          const message = (body.message || "").trim().slice(0, 400);
          const author = (body.author || "旅伴").trim().slice(0, 16) || "旅伴";
          const days = [7, 30, 365].includes(Number(body.days)) ? Number(body.days) : 365;

          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            return Response.json({ error: "请输入有效的收件邮箱" }, { status: 400 });
          }
          if (!message) {
            return Response.json({ error: "写下一句想说的话吧" }, { status: 400 });
          }

          await ensureExtraTables(env.DB);
          const sendAt = Date.now() + days * 86_400_000;
          await env.DB.prepare(
            "INSERT INTO capsules (room_slug, room_title, author, email, message, send_at) VALUES (?, ?, ?, ?, ?, ?)"
          )
            .bind(slug, roomRecord.title, author, email, message, sendAt)
            .run();

          return Response.json({ ok: true, days, sendAt });
        }

        if (isRoomPage && request.method === "GET") {
          return serveHtmlPage("/room.html");
        }

        if (roomRecord.status === "archived") {
          if (url.pathname === "/api/state") {
            return Response.json({
              status: "archived",
              zine: roomRecord.zine_json ? JSON.parse(roomRecord.zine_json) : null,
            });
          }
          return Response.json({ error: "该微应用已完成使命并封存" }, { status: 410 });
        }

        if (url.pathname.startsWith("/api/ai/") && request.method === "POST") {
          const ip = request.headers.get("cf-connecting-ip") || "local";
          const ok = await checkIpRateLimit(env.DB, `roomai:${ip}`, 30);
          if (!ok) {
            return Response.json({ error: "AI 交互太频繁啦，休息一会再试" }, { status: 429 });
          }
        }

        const stub = env.ROOM_DO.get(env.ROOM_DO.idFromName(slug));
        return stub.fetch(request);
      }

      // 默认首页造梦机
      if (url.pathname === "/" && request.method === "GET") {
        return serveHtmlPage("/home.html");
      }

      if (url.pathname === "/api/ai-vibe" && request.method === "POST") {
        const ip = request.headers.get("cf-connecting-ip") || "local";
        const ok = await checkIpRateLimit(env.DB, `ai:${ip}`, 25);
        if (!ok) {
          return Response.json({ error: "AI 灵感调用太快啦，请稍后再试" }, { status: 429 });
        }
        const body = (await request.json()) as { prompt?: string };
        const prompt = (body.prompt || "").trim();
        if (prompt.length < 3) {
          return Response.json({ error: "多描述几个字，AI 才能捕捉氛围感哦" }, { status: 400 });
        }

        const vibe = await generateVibe(env, prompt);
        const exists = await env.DB.prepare("SELECT slug FROM rooms WHERE slug = ?")
          .bind(vibe.slug)
          .first();
        if (exists) {
          const base = vibe.slug.replace(/-+$/, "").slice(0, 14);
          vibe.slug = `${base}-${Math.floor(10 + Math.random() * 89)}`;
        }
        return Response.json(vibe);
      }

      if (url.pathname === "/api/rooms" && request.method === "POST") {
        const ip = request.headers.get("cf-connecting-ip") || "local";
        const allowed = await checkIpRateLimit(env.DB, ip, 10);
        if (!allowed) {
          return Response.json({ error: "创建过于频繁，请 1 小时后再试" }, { status: 429 });
        }

        const body = (await request.json()) as {
          slug?: string;
          title?: string;
          theme?: string;
          hours?: number;
          darkroom?: boolean;
          welcomeNote?: string;
          voteTopic?: string;
          voteOptA?: string;
          voteOptB?: string;
          creatorEmail?: string;
        };

        const rawSlug = (body.slug || "").trim().toLowerCase();
        if (!VALID_SLUG_RE.test(rawSlug) || RESERVED_SLUGS.has(rawSlug)) {
          return Response.json(
            { error: "房间代号需为 2~24 位小写字母、数字或中间短横线" },
            { status: 400 }
          );
        }

        const title = (body.title || "周末限定小世界").trim().slice(0, 32);
        const theme = VALID_THEMES.has(body.theme || "") ? body.theme! : "film";
        const creatorEmail = (body.creatorEmail || "").trim().toLowerCase();
        const hours =
          typeof body.hours === "number" && body.hours > 0 && body.hours <= 168 ? body.hours : 58;
        const darkroom = Boolean(body.darkroom);

        const existing = await env.DB.prepare("SELECT slug FROM rooms WHERE slug = ?")
          .bind(rawSlug)
          .first();
        if (existing) {
          return Response.json({ error: `代号 ${rawSlug} 已被占用，换一个试试` }, { status: 409 });
        }

        const now = Date.now();
        const durationMs = Math.round(hours * 3600 * 1000);
        const expireAt = now + durationMs;
        const revealAt = darkroom
          ? expireAt - Math.min(2 * 3600_000, Math.round(durationMs * 0.25))
          : 0;
        const adminToken = crypto.randomUUID().slice(0, 12);

        const roomUrl = `${url.origin}/r/${rawSlug}`;

        await env.DB.prepare(
          `INSERT INTO rooms (slug, title, theme, creator_email, admin_token, status, created_at, expire_at)
           VALUES (?, ?, ?, ?, ?, 'active', ?, ?)`
        )
          .bind(rawSlug, title, theme, creatorEmail || null, adminToken, now, expireAt)
          .run();

        const stub = env.ROOM_DO.get(env.ROOM_DO.idFromName(rawSlug));
        await stub.fetch("https://internal/internal/init", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            slug: rawSlug,
            title,
            theme,
            expireAt,
            revealAt,
            darkroom,
            adminToken,
            roomUrl,
            creatorEmail: creatorEmail || undefined,
            welcomeNote: body.welcomeNote,
            voteTopic: body.voteTopic,
            voteOptA: body.voteOptA,
            voteOptB: body.voteOptB,
          }),
        });

        let emailNotice = "";
        if (creatorEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(creatorEmail)) {
          const emailRes = await sendResendEmail(env, {
            to: creatorEmail,
            subject: `🗝️ 你的 58 小时空间「${title}」已激活`,
            html: `
              <div style="font-family:sans-serif;max-width:520px;margin:0 auto;background:#F7F4EF;padding:24px;border-radius:14px;color:#1A1917;">
                <h2 style="margin-top:0;">✨「${escapeHtml(title)}」已上线</h2>
                <p>专属访问地址：<br><a href="${escapeHtml(roomUrl)}" style="color:#D95D39;font-weight:bold;">${escapeHtml(roomUrl)}</a></p>
                <p>管理员密钥（请妥善保存）：<code style="background:#fff;padding:4px 8px;border-radius:6px;">${escapeHtml(adminToken)}</code></p>
                <p style="font-size:13px;color:#666;">倒计时结束后，应用将自动销毁并把《数字纪念报》与《电影分镜卡》寄送到参与者的邮箱。</p>
              </div>
            `,
          });
          emailNotice = emailRes.ok
            ? `📧 已向 ${creatorEmail} 发送管理钥匙邮件`
            : `⚠️ 邮件发送失败（${emailRes.error}）`;
        }

        return Response.json({ ok: true, slug: rawSlug, roomUrl, adminToken, expireAt, emailNotice });
      }

      return env.ASSETS.fetch(request);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error("[Worker Error]", msg);
      if (new URL(request.url).pathname.startsWith("/api/")) {
        return Response.json({ error: `服务端异常: ${msg}` }, { status: 500 });
      }
      return new Response(`服务端异常: ${msg}`, { status: 500 });
    }
  },

  // 定时任务：每天 UTC 04:00 (北京时间中午 12:00) 自动巡检
  async scheduled(_controller: ScheduledController, env: IndexEnv): Promise<void> {
    await ensureExtraTables(env.DB);
    await ensureWeddingTables(env.DB);
    const now = Date.now();

    // 1. 巡检时光胶囊
    const dueCapsules = await env.DB.prepare(
      "SELECT id, room_slug, room_title, author, email, message FROM capsules WHERE sent = 0 AND send_at <= ? LIMIT 20"
    )
      .bind(now)
      .all<{
        id: number;
        room_slug: string;
        room_title: string;
        author: string;
        email: string;
        message: string;
      }>();

    for (const cap of dueCapsules.results || []) {
      const res = await sendResendEmail(env, {
        to: cap.email,
        subject: `⏳ 来自「${cap.room_title}」的时光胶囊准时送达`,
        html: `
          <div style="font-family:sans-serif;max-width:520px;margin:0 auto;background:#F7F4EF;padding:28px;border-radius:16px;color:#1A1917;">
            <div style="font-size:11px;letter-spacing:2px;color:#D95D39;font-weight:700;">58ZY · TIME CAPSULE</div>
            <h2 style="margin:8px 0 12px;">还记得那场「${escapeHtml(cap.room_title)}」吗？</h2>
            <p style="color:#666;font-size:13px;">这是 <b>${escapeHtml(cap.author)}</b> 当时封印寄给未来的悄悄话：</p>
            <blockquote style="background:#fff;margin:16px 0;padding:18px;border-left:4px solid #D95D39;border-radius:8px;font-size:16px;line-height:1.7;">
              ${escapeHtml(cap.message)}
            </blockquote>
            <a href="https://${escapeHtml(env.ROOT_DOMAIN)}" style="display:inline-block;background:#1A1917;color:#fff;text-decoration:none;padding:10px 20px;border-radius:999px;font-size:14px;">回到 ${escapeHtml(env.ROOT_DOMAIN)} 开启下一场相聚 →</a>
          </div>
        `,
      });
      if (res.ok) {
        await env.DB.prepare("UPDATE capsules SET sent = 1 WHERE id = ?").bind(cap.id).run();
      }
    }

    // 2. 巡检证件 / 定检 / 日历到期预警表并邮件提醒（北京时间今天）
    const bjTodayStr = new Date(now + 8 * 3600_000).toISOString().slice(0, 10);
    const activeReminders = await env.DB.prepare(
      "SELECT id, title, due_date, advance_days, email, note, last_notified FROM reminders WHERE last_notified != ? LIMIT 40"
    )
      .bind(bjTodayStr)
      .all<ReminderRow>();

    for (const r of activeReminders.results || []) {
      const diffDays = Math.ceil((new Date(r.due_date).getTime() - new Date(bjTodayStr).getTime()) / 86400000);
      // 在提前天数范围内、或者当天及已过期 3 天内提醒
      if (diffDays >= -3 && diffDays <= r.advance_days) {
        const isExpired = diffDays < 0;
        const isToday = diffDays === 0;
        const timeBadge = isExpired ? `已逾期 ${Math.abs(diffDays)} 天！` : isToday ? "今天到期！" : `还剩 ${diffDays} 天到期`;
        const res = await sendResendEmail(env, {
          to: r.email,
          subject: `⏰【到期提醒】你的「${r.title}」${timeBadge}`,
          html: `
            <div style="font-family:-apple-system,BlinkMacSystemFont,sans-serif;max-width:540px;margin:0 auto;background:#F8FAFC;padding:24px;border-radius:14px;color:#0F172A;border:1px solid #E2E8F0;">
              <div style="font-size:11px;letter-spacing:2px;color:#EA580C;font-weight:700;">58ZY · 到期预警中枢</div>
              <h2 style="margin:8px 0 6px;">⏰ 预警提醒：${escapeHtml(r.title)}</h2>
              <div style="background:#fff;padding:14px 16px;border-radius:10px;margin:12px 0;border:1px solid #CBD5E1;">
                <p style="margin:4px 0;">到期日期：<b style="color:#B91C1C;font-size:16px;">${escapeHtml(r.due_date)}</b></p>
                <p style="margin:4px 0;">当前状态：<b>${timeBadge}</b>（设定提前 ${r.advance_days} 天提醒）</p>
                ${r.note ? `<p style="margin:4px 0;color:#64748B;">备忘备注：${escapeHtml(r.note)}</p>` : ""}
              </div>
              <p style="font-size:12px;color:#94A3B8;margin:0;">由 go.58zy.vip/remind 每日自动巡检发出 · 办理完成后可在网页删除或修改</p>
            </div>
          `,
        });
        if (res.ok) {
          await env.DB.prepare("UPDATE reminders SET last_notified = ? WHERE id = ?").bind(bjTodayStr, r.id).run();
        }
      }
    }

    // 3. 每日数据大扫除
    const thirtyDaysAgo = now - 30 * 86_400_000;
    const sixtyDaysAgo = now - 60 * 86_400_000;
    const sevenDaysAgoStr = new Date(now - 7 * 86_400_000).toISOString().slice(0, 10);

    const expiredWeddings = await env.DB.prepare(
      "SELECT slug FROM weddings WHERE slug != 'demo' AND expire_at < ? LIMIT 20"
    )
      .bind(now)
      .all<{ slug: string }>();

    for (const ew of expiredWeddings.results || []) {
      await env.DB.batch([
        env.DB.prepare("DELETE FROM wedding_photos WHERE slug = ?").bind(ew.slug),
        env.DB.prepare("DELETE FROM wedding_seats WHERE slug = ?").bind(ew.slug),
        env.DB.prepare("DELETE FROM wedding_rsvps WHERE slug = ?").bind(ew.slug),
        env.DB.prepare("DELETE FROM wedding_gifts WHERE slug = ?").bind(ew.slug),
        env.DB.prepare("DELETE FROM weddings WHERE slug = ?").bind(ew.slug),
      ]);
    }

    await env.DB.batch([
      env.DB.prepare("DELETE FROM rooms WHERE expire_at < ?").bind(thirtyDaysAgo),
      env.DB.prepare("DELETE FROM rate_limits WHERE reset_at < ?").bind(now),
      env.DB.prepare("DELETE FROM email_quota WHERE day < ?").bind(sevenDaysAgoStr),
      env.DB.prepare("DELETE FROM capsules WHERE sent = 1"),
      env.DB.prepare("DELETE FROM firework_subs WHERE created_at < ?").bind(sixtyDaysAgo),
      // 临时便签池若超过 7 天未被手机拉取自动清理
      env.DB.prepare("DELETE FROM pending_notes WHERE created_at < ?").bind(now - 7 * 86_400_000),
    ]);
  },
} satisfies ExportedHandler<IndexEnv>;
