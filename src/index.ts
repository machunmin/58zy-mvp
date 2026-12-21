import { GhostRoom, Env } from "./room";
import { sendResendEmail } from "./email";

export { GhostRoom };

const RESERVED_SLUGS = new Set(["www", "mail", "api", "admin", "app", "cdn", "static"]);

// 从 Host 或本地调试参数 ?room=xxx 解析子域名
function resolveRoomSlug(request: Request, rootDomain: string): string | null {
  const url = new URL(request.url);
  const host = url.hostname.toLowerCase();

  if (host === rootDomain || host === `www.${rootDomain}`) {
    return null;
  }
  if (host.endsWith(`.${rootDomain}`)) {
    const sub = host.slice(0, -(rootDomain.length + 1));
    return sub || null;
  }
  // 本地开发 (localhost / 127.0.0.1 / *.workers.dev) 兼容模式：通过 ?room=xxx 或 header 识别
  return url.searchParams.get("room") || request.headers.get("x-room-slug");
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const slug = resolveRoomSlug(request, env.ROOT_DOMAIN);

    // ==========================================
    // 分支 A：子域名空间 (*.58zy.vip)
    // ==========================================
    if (slug) {
      const roomRecord = await env.DB.prepare(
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

      // 页面入口返回 room.html（由前端根据状态渲染活跃空间或纪念杂志）
      if (url.pathname === "/" && request.method === "GET") {
        return env.ASSETS.fetch(new URL("/room.html", request.url));
      }

      // 若已归档：直接从 D1 返回永久封存的《纪念杂志》
      if (roomRecord.status === "archived") {
        if (url.pathname === "/api/state") {
          return Response.json({
            status: "archived",
            zine: roomRecord.zine_json ? JSON.parse(roomRecord.zine_json) : null,
          });
        }
        return Response.json({ error: "该微应用已完成使命并封存" }, { status: 410 });
      }

      // 活跃态：转发给专属的 Durable Object 实例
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
      // 默认 58 小时；允许传入极短分钟数（如 0.05 小时 = 3分钟）用于演示测试
      const hours = typeof body.hours === "number" && body.hours > 0 && body.hours <= 168 ? body.hours : 58;

      const existing = await env.DB.prepare("SELECT slug FROM rooms WHERE slug = ?")
        .bind(rawSlug)
        .first();
      if (existing) {
        return Response.json({ error: `子域名 ${rawSlug}.${env.ROOT_DOMAIN} 已被占用，换一个试试` }, { status: 409 });
      }

      const now = Date.now();
      const expireAt = now + Math.round(hours * 3600 * 1000);
      const adminToken = crypto.randomUUID().slice(0, 12);

      const isLocal = url.hostname === "localhost" || url.hostname === "127.0.0.1";
      const roomUrl = isLocal
        ? `${url.origin}/?room=${rawSlug}`
        : `https://${rawSlug}.${env.ROOT_DOMAIN}`;

      // 1. 写入 D1 注册表
      await env.DB.prepare(
        `INSERT INTO rooms (slug, title, theme, creator_email, admin_token, status, created_at, expire_at)
         VALUES (?, ?, ?, ?, ?, 'active', ?, ?)`
      )
        .bind(rawSlug, title, theme, creatorEmail || null, adminToken, now, expireAt)
        .run();

      // 2. 初始化该子域名专属的 Durable Object 实例与自毁闹钟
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

      // 3. 若填写了创建者邮箱，立即通过 mail.58zy.vip 发送魔法钥匙
      if (creatorEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(creatorEmail)) {
        await sendResendEmail(env, {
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
      }

      return Response.json({ ok: true, slug: rawSlug, roomUrl, adminToken, expireAt });
    }

    // 兜底交由 Static Assets 处理或返回 404
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
