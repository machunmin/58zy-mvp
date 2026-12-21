import { GhostRoom, Env } from "./room";
import { sendResendEmail } from "./email";

export { GhostRoom };

const RESERVED_SLUGS = new Set(["www", "mail", "api", "admin", "app", "cdn", "static"]);
const VALID_THEMES = new Set(["film", "forest", "y2k", "midnight"]);
const VALID_SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,22}[a-z0-9])?$/;

function escapeHtml(str: string): string {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function resolveRoomSlug(request: Request, rootDomain: string): string | null {
  const url = new URL(request.url);
  const host = url.hostname.toLowerCase();

  if (host.endsWith(`.${rootDomain}`)) {
    const sub = host.slice(0, -(rootDomain.length + 1));
    if (sub && sub !== "www") return sub;
  }
  const paramSlug = url.searchParams.get("room") || request.headers.get("x-room-slug");
  return paramSlug ? paramSlug.trim().toLowerCase() : null;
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

async function ensureCapsulesTable(db: D1Database) {
  await db
    .prepare(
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
    )
    .run();
}

async function generateVibeConfig(env: Env, prompt: string) {
  const systemPrompt = `你是一个极具审美和幽默感的聚会策划师。用户会给你一段聚会/旅行描述，请你输出严格合法的 JSON（不要输出其他文字），字段如下：
{
  "title": "不超过14个汉字的浪漫或有梗标题",
  "slug": "4到14位小写英文与连字符组合的短域名，例如 ski-party",
  "theme": "从 film, forest, y2k, midnight 中选最贴切的一个",
  "welcomeNote": "不超过45字、充满氛围感与内部梗的开场欢迎语",
  "voteTopic": "一句有趣的聚会投票题目",
  "voteOptA": "选项A（不超过10字）",
  "voteOptB": "选项B（不超过10字）"
}`;

  const models = ["@cf/zai-org/glm-4.7-flash", "@cf/google/gemma-4-26b-a4b-it"];
  if (env.AI) {
    for (const model of models) {
      try {
        const res = (await env.AI.run(model, {
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: prompt.slice(0, 200) },
          ],
          max_tokens: 320,
          temperature: 0.75,
        })) as { response?: string; choices?: Array<{ message?: { content?: string } }> };

        const rawText = res.response || res.choices?.[0]?.message?.content || "";
        const cleaned = rawText.replace(/<think>[\s\S]*?<\/think>/gi, "");
        const match = cleaned.match(/\{[\s\S]*\}/);
        if (!match) continue;

        const parsed = JSON.parse(match[0]) as Record<string, string>;
        const cleanSlug = (parsed.slug || "vibe-58")
          .toLowerCase()
          .replace(/[^a-z0-9-]/g, "-")
          .replace(/-+/g, "-")
          .replace(/^-|-$/g, "")
          .slice(0, 18);

        return {
          title: (parsed.title || "58小时限定聚会").slice(0, 24),
          slug: VALID_SLUG_RE.test(cleanSlug)
            ? cleanSlug
            : `vibe-${Math.floor(100 + Math.random() * 899)}`,
          theme: VALID_THEMES.has(parsed.theme) ? parsed.theme : "film",
          welcomeNote: (parsed.welcomeNote || "欢迎来到这场短暂却闪耀的限时相聚。").slice(0, 120),
          voteTopic: (parsed.voteTopic || "今晚的重头戏选什么？").slice(0, 35),
          voteOptA: (parsed.voteOptA || "微醺夜聊").slice(0, 18),
          voteOptB: (parsed.voteOptB || "深夜觅食").slice(0, 18),
          aiPowered: true,
        };
      } catch (err) {
        console.warn(`[Workers AI fallback from ${model}]`, err);
      }
    }
  }

  const isNight = /酒|bar|夜|派对|蹦|电音|微醺/.test(prompt);
  const isNature = /山|露营|海|徒步|滑雪|森/.test(prompt);
  const isParty = /生日|婚礼|毕业|聚会|吃/.test(prompt);
  const theme = isNight ? "midnight" : isNature ? "forest" : isParty ? "y2k" : "film";
  const rand = Math.floor(100 + Math.random() * 899);

  return {
    title: prompt.slice(0, 16) + (prompt.length > 16 ? "·限定局" : ""),
    slug: `${isNight ? "night" : isNature ? "wild" : "party"}-${rand}`,
    theme,
    welcomeNote: `专为「${prompt.slice(0, 20)}」生成的 58 小时限定空间，趁热相聚，尽兴拍照！`,
    voteTopic: isNature ? "明天几点起床看风景？" : "第一轮碰杯喝什么？",
    voteOptA: isNature ? "早起追日出" : "精酿啤酒",
    voteOptB: isNature ? "睡到自然醒" : "特调鸡尾酒",
    aiPowered: false,
  };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      const url = new URL(request.url);
      const slug = resolveRoomSlug(request, env.ROOT_DOMAIN);

      // ==========================================
      // 分支 A：子域名空间 (*.58zy.vip 或 ?room=xxx)
      // ==========================================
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
              <p><a href="https://${escapeHtml(env.ROOT_DOMAIN)}" style="color:#D95D39;">回到 ${escapeHtml(env.ROOT_DOMAIN)} 创建一个新的 →</a></p>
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

          await ensureCapsulesTable(env.DB);
          const sendAt = Date.now() + days * 86_400_000;
          await env.DB.prepare(
            "INSERT INTO capsules (room_slug, room_title, author, email, message, send_at) VALUES (?, ?, ?, ?, ?, ?)"
          )
            .bind(slug, roomRecord.title, author, email, message, sendAt)
            .run();

          return Response.json({ ok: true, days, sendAt });
        }

        if (url.pathname === "/" && request.method === "GET") {
          return env.ASSETS.fetch(new URL("/room.html", request.url));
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

        const stub = env.ROOM_DO.get(env.ROOM_DO.idFromName(slug));
        return stub.fetch(request);
      }

      // ==========================================
      // 分支 B：主站官网与 AI 造梦生成器 (58zy.vip)
      // ==========================================
      if (url.pathname === "/" && request.method === "GET") {
        return env.ASSETS.fetch(new URL("/home.html", request.url));
      }

      if (url.pathname === "/api/ai-vibe" && request.method === "POST") {
        const ip = request.headers.get("cf-connecting-ip") || "local";
        const ok = await checkIpRateLimit(env.DB, `ai:${ip}`, 20);
        if (!ok) {
          return Response.json({ error: "AI 灵感调用太快啦，请稍后再试" }, { status: 429 });
        }
        const body = (await request.json()) as { prompt?: string };
        const prompt = (body.prompt || "").trim();
        if (prompt.length < 3) {
          return Response.json({ error: "多描述几个字，AI 才能捕捉氛围感哦" }, { status: 400 });
        }

        const vibe = await generateVibeConfig(env, prompt);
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
            { error: "子域名需为 2~24 位小写字母、数字或中间短横线，且不能以短横线开头结尾" },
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
          return Response.json(
            { error: `子域名 ${rawSlug}.${env.ROOT_DOMAIN} 已被占用，换一个试试` },
            { status: 409 }
          );
        }

        const now = Date.now();
        const durationMs = Math.round(hours * 3600 * 1000);
        const expireAt = now + durationMs;
        const revealAt = darkroom
          ? expireAt - Math.min(2 * 3600_000, Math.round(durationMs * 0.25))
          : 0;
        const adminToken = crypto.randomUUID().slice(0, 12);

        const isLocal = url.hostname === "localhost" || url.hostname === "127.0.0.1";
        const roomUrl = isLocal
          ? `${url.origin}/?room=${rawSlug}`
          : `https://${rawSlug}.${env.ROOT_DOMAIN}`;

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
                <p style="font-size:13px;color:#666;">倒计时结束后，应用将自动销毁并把《数字纪念报》寄送到参与者的邮箱。</p>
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

  async scheduled(_controller: ScheduledController, env: Env): Promise<void> {
    await ensureCapsulesTable(env.DB);
    const now = Date.now();

    // 1. 投递到期的时光胶囊邮件
    const due = await env.DB.prepare(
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

    for (const cap of due.results || []) {
      const res = await sendResendEmail(env, {
        to: cap.email,
        subject: `⏳ 来自「${cap.room_title}」的时光胶囊准时送达`,
        html: `
          <div style="font-family:sans-serif;max-width:520px;margin:0 auto;background:#F7F4EF;padding:28px;border-radius:16px;color:#1A1917;">
            <div style="font-size:11px;letter-spacing:2px;color:#D95D39;font-weight:700;">58ZY.VIP · TIME CAPSULE</div>
            <h2 style="margin:8px 0 12px;">还记得那场「${escapeHtml(cap.room_title)}」吗？</h2>
            <p style="color:#666;font-size:13px;">这是 <b>${escapeHtml(cap.author)}</b> 当时封印寄给未来的悄悄话：</p>
            <blockquote style="background:#fff;margin:16px 0;padding:18px;border-left:4px solid #D95D39;border-radius:8px;font-size:16px;line-height:1.7;">
              ${escapeHtml(cap.message)}
            </blockquote>
            <a href="https://${escapeHtml(env.ROOT_DOMAIN)}" style="display:inline-block;background:#1A1917;color:#fff;text-decoration:none;padding:10px 20px;border-radius:999px;font-size:14px;">回到 58zy.vip 开启下一场相聚 →</a>
          </div>
        `,
      });
      if (res.ok) {
        await env.DB.prepare("UPDATE capsules SET sent = 1 WHERE id = ?").bind(cap.id).run();
      }
    }

    // 2. 每日自动风化大扫除：防止 D1 达到 500MB 单库上限，并自动回收 30 天前的子域名
    const thirtyDaysAgo = now - 30 * 86_400_000;
    const sevenDaysAgoStr = new Date(now - 7 * 86_400_000).toISOString().slice(0, 10);

    await env.DB.batch([
      env.DB.prepare("DELETE FROM rooms WHERE expire_at < ?").bind(thirtyDaysAgo),
      env.DB.prepare("DELETE FROM rate_limits WHERE reset_at < ?").bind(now),
      env.DB.prepare("DELETE FROM email_quota WHERE day < ?").bind(sevenDaysAgoStr),
      env.DB.prepare("DELETE FROM capsules WHERE sent = 1"),
    ]);
  },
} satisfies ExportedHandler<Env>;
