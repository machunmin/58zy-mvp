import { GhostRoom, Env } from "./room";
import { sendResendEmail } from "./email";

export { GhostRoom };

const RESERVED_SLUGS = new Set(["www", "mail", "api", "admin", "app", "cdn", "static"]);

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

async function checkCreateRateLimit(db: D1Database, ip: string): Promise<boolean> {
  const now = Date.now();
  const row = await db
    .prepare("SELECT count, reset_at FROM rate_limits WHERE ip = ?")
    .bind(ip)
    .first<{ count: number; reset_at: number }>();

  if (!row || now > row.reset_at) {
    await db
      .prepare("INSERT OR REPLACE INTO rate_limits (ip, count, reset_at) VALUES (?, 1, ?)")
      .bind(ip, now + 3600_000)
      .run();
    return true;
  }

  if (row.count >= 8) return false;

  await db
    .prepare("UPDATE rate_limits SET count = count + 1 WHERE ip = ?")
    .bind(ip)
    .run();
  return true;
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
              <p><a href="https://${env.ROOT_DOMAIN}" style="color:#D95D39;">回到 ${env.ROOT_DOMAIN} 创建一个新的 →</a></p>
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
      // 分支 B：主站官网与生成器 (58zy.vip)
      // ==========================================
      if (url.pathname === "/" && request.method === "GET") {
        return env.ASSETS.fetch(new URL("/home.html", request.url));
      }

      if (url.pathname === "/api/rooms" && request.method === "POST") {
        const ip = request.headers.get("cf-connecting-ip") || "local";
        const allowed = await checkCreateRateLimit(env.DB, ip);
        if (!allowed) {
          return Response.json({ error: "创建过于频繁，请 1 小时后再试" }, { status: 429 });
        }

        const body = (await request.json()) as {
          slug?: string;
          title?: string;
          theme?: string;
          hours?: number;
          creatorEmail?: string;
        };

        const rawSlug = (body.slug || "").trim().toLowerCase();
        if (!/^[a-z0-9-]{2,24}$/.test(rawSlug) || RESERVED_SLUGS.has(rawSlug)) {
          return Response.json(
            { error: "子域名需为 2~24 位小写字母、数字或短横线，且不能为保留词" },
            { status: 400 }
          );
        }

        const title = (body.title || "周末限定小世界").trim().slice(0, 32);
        const theme = ["film", "y2k", "forest"].includes(body.theme || "") ? body.theme! : "film";
        const creatorEmail = (body.creatorEmail || "").trim().toLowerCase();
        const hours =
          typeof body.hours === "number" && body.hours > 0 && body.hours <= 168 ? body.hours : 58;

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
        const expireAt = now + Math.round(hours * 3600 * 1000);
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
            adminToken,
            roomUrl,
            creatorEmail: creatorEmail || undefined,
          }),
        });

        let emailNotice = "";
        if (creatorEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(creatorEmail)) {
          const emailRes = await sendResendEmail(env, {
            to: creatorEmail,
            subject: `🗝️ 你的 58 小时空间「${title}」已激活`,
            html: `
              <div style="font-family:sans-serif;max-width:520px;margin:0 auto;background:#F7F4EF;padding:24px;border-radius:14px;color:#1A1917;">
                <h2 style="margin-top:0;">✨「${title}」已上线</h2>
                <p>专属访问地址：<br><a href="${roomUrl}" style="color:#D95D39;font-weight:bold;">${roomUrl}</a></p>
                <p>管理员提前封存密钥（请妥善保存）：<code style="background:#fff;padding:4px 8px;border-radius:6px;">${adminToken}</code></p>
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
} satisfies ExportedHandler<Env>;
