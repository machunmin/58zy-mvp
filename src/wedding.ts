import { Env } from "./room";
import { sendResendEmail } from "./email";
import { captionWeddingPhoto, parseGiftBookImage } from "./ai";

const VALID_SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,26}[a-z0-9])?$/;
const VALID_THEMES = new Set(["ink", "champagne", "garden"]);
const VALID_IMAGE_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;

// 实例级建表缓存：避免每次查询都重复跑 DDL 浪费 D1 额度
let weddingTablesReady = false;

function escapeHtml(str: string): string {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function stripSpaces(str: string): string {
  return str.replace(/[\s\u3000]+/g, "");
}

export async function ensureWeddingTables(db: D1Database) {
  if (weddingTablesReady) return;
  await db.batch([
    db.prepare(
      `CREATE TABLE IF NOT EXISTS rate_limits (
        ip TEXT PRIMARY KEY,
        count INTEGER NOT NULL,
        reset_at INTEGER NOT NULL
      )`
    ),
    db.prepare(
      `CREATE TABLE IF NOT EXISTS weddings (
        slug TEXT PRIMARY KEY,
        groom TEXT NOT NULL,
        bride TEXT NOT NULL,
        event_date TEXT NOT NULL,
        venue TEXT NOT NULL,
        address TEXT NOT NULL,
        timeline_json TEXT NOT NULL,
        theme TEXT NOT NULL DEFAULT 'ink',
        story TEXT DEFAULT '',
        guest_pin TEXT DEFAULT '',
        admin_pin TEXT NOT NULL,
        owner_email TEXT DEFAULT '',
        darkroom INTEGER NOT NULL DEFAULT 0,
        revealed INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        expire_at INTEGER NOT NULL
      )`
    ),
    db.prepare(
      `CREATE TABLE IF NOT EXISTS wedding_seats (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        slug TEXT NOT NULL,
        guest_name TEXT NOT NULL,
        table_no TEXT NOT NULL,
        note TEXT DEFAULT ''
      )`
    ),
    db.prepare(
      `CREATE TABLE IF NOT EXISTS wedding_rsvps (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        slug TEXT NOT NULL,
        guest_name TEXT NOT NULL,
        attending INTEGER NOT NULL DEFAULT 1,
        guests_count INTEGER NOT NULL DEFAULT 1,
        dietary TEXT DEFAULT '',
        blessing TEXT DEFAULT '',
        created_at INTEGER NOT NULL
      )`
    ),
    db.prepare(
      `CREATE TABLE IF NOT EXISTS wedding_photos (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        slug TEXT NOT NULL,
        author TEXT NOT NULL,
        image_data TEXT NOT NULL,
        caption TEXT DEFAULT '',
        created_at INTEGER NOT NULL
      )`
    ),
    db.prepare(
      `CREATE TABLE IF NOT EXISTS wedding_gifts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        slug TEXT NOT NULL,
        guest_name TEXT NOT NULL,
        amount_yuan REAL NOT NULL,
        side TEXT DEFAULT '共同',
        note TEXT DEFAULT '',
        created_at INTEGER NOT NULL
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
    // 为 4 张业务表补全 slug 索引，彻底消除全表扫描
    db.prepare("CREATE INDEX IF NOT EXISTS idx_ws_slug ON wedding_seats(slug)"),
    db.prepare("CREATE INDEX IF NOT EXISTS idx_wr_slug ON wedding_rsvps(slug)"),
    db.prepare("CREATE INDEX IF NOT EXISTS idx_wp_slug ON wedding_photos(slug)"),
    db.prepare("CREATE INDEX IF NOT EXISTS idx_wg_slug ON wedding_gifts(slug)"),
  ]);

  try {
    await db
      .prepare("ALTER TABLE wedding_rsvps ADD COLUMN attending INTEGER NOT NULL DEFAULT 1")
      .run();
  } catch {}

  weddingTablesReady = true;
}

// 口令防爆破：同一 IP 输错 10 次锁定 1 小时
async function isPinLocked(db: D1Database, key: string, maxFails: number): Promise<boolean> {
  const row = await db
    .prepare("SELECT count, reset_at FROM rate_limits WHERE ip = ?")
    .bind(key)
    .first<{ count: number; reset_at: number }>();
  if (!row || Date.now() > row.reset_at) return false;
  return row.count >= maxFails;
}

async function recordPinFail(db: D1Database, key: string): Promise<void> {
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
  } else {
    await db.prepare("UPDATE rate_limits SET count = count + 1 WHERE ip = ?").bind(key).run();
  }
}

async function clearPinFail(db: D1Database, key: string): Promise<void> {
  await db.prepare("DELETE FROM rate_limits WHERE ip = ?").bind(key).run();
}

interface WeddingRow {
  slug: string;
  groom: string;
  bride: string;
  event_date: string;
  venue: string;
  address: string;
  timeline_json: string;
  theme: string;
  story: string;
  guest_pin: string;
  admin_pin: string;
  owner_email: string;
  darkroom: number;
  revealed: number;
  created_at: number;
  expire_at: number;
}

interface SeatRow {
  id: number;
  guest_name: string;
  table_no: string;
  note: string;
}

interface RsvpRow {
  id: number;
  guest_name: string;
  attending: number;
  guests_count: number;
  dietary: string;
  blessing: string;
  created_at: number;
}

async function serveHtml(env: Env, request: Request, assetPath: string): Promise<Response> {
  const res = await env.ASSETS.fetch(new URL(assetPath, request.url));
  const headers = new Headers(res.headers);
  headers.set("content-type", "text/html; charset=utf-8");
  headers.set("cache-control", "no-store");
  return new Response(res.body, { status: res.status, headers });
}

async function seedDemoIfNeeded(db: D1Database) {
  const existing = await db.prepare("SELECT slug FROM weddings WHERE slug = 'demo'").first();
  if (existing) return;

  const timeline = [
    { time: "10:30", title: "迎宾签到 · 手作茶歇" },
    { time: "11:28", title: "草坪仪式 · 交换誓言" },
    { time: "12:18", title: "午宴开席 · 举杯共欢" },
    { time: "14:00", title: "自由合影 · 暗房胶片留念" },
  ];
  await db.batch([
    db
      .prepare(
        `INSERT INTO weddings (slug, groom, bride, event_date, venue, address, timeline_json, theme, story, guest_pin, admin_pin, owner_email, darkroom, revealed, created_at, expire_at)
         VALUES ('demo', '林屿', '陈栖', '2027年05月20日 11:28', '西湖柳莺里 · 湖畔草坪', '浙江省杭州市上城区南山路清波桥河下6号', ?, 'ink', '始于一场未曾预料的梅雨，此后四季皆有归期。诚邀至亲好友，共赴这场温柔相聚。', '', '8888', '', 0, 1, ?, ?)`
      )
      .bind(JSON.stringify(timeline), Date.now(), Date.now() + 365 * 86_400_000),
    db.prepare(
      "INSERT INTO wedding_seats (slug, guest_name, table_no, note) VALUES ('demo', '张三', '1 号主桌 · 挚友', '靠湖景视野')"
    ),
    db.prepare(
      "INSERT INTO wedding_seats (slug, guest_name, table_no, note) VALUES ('demo', '李四', '3 号桂影桌', '同学聚会')"
    ),
    db.prepare(
      "INSERT INTO wedding_seats (slug, guest_name, table_no, note) VALUES ('demo', '王芳', '2 号青松桌', '女方亲友')"
    ),
    db
      .prepare(
        "INSERT INTO wedding_rsvps (slug, guest_name, attending, guests_count, dietary, blessing, created_at) VALUES ('demo', '李四', 1, 2, '一位不吃香菜', '新婚快乐，白头偕老！', ?)"
      )
      .bind(Date.now()),
    db
      .prepare(
        "INSERT INTO wedding_rsvps (slug, guest_name, attending, guests_count, dietary, blessing, created_at) VALUES ('demo', '赵敏', 0, 0, '', '身在海外遗憾缺席，遥祝百年好合！', ?)"
      )
      .bind(Date.now()),
    db
      .prepare(
        "INSERT INTO wedding_gifts (slug, guest_name, amount_yuan, side, note, created_at) VALUES ('demo', '张三', 1000, '男方', '演示示例 · 大学室友', ?)"
      )
      .bind(Date.now()),
    db
      .prepare(
        "INSERT INTO wedding_gifts (slug, guest_name, amount_yuan, side, note, created_at) VALUES ('demo', '王芳', 600, '女方', '演示示例 · 同事', ?)"
      )
      .bind(Date.now()),
  ]);
}

function checkGuestPin(w: WeddingRow, request: Request, url: URL): boolean {
  if (!w.guest_pin) return true;
  const given = (request.headers.get("x-guest-pin") || url.searchParams.get("pin") || "").trim();
  const adminGiven = (request.headers.get("x-admin-pin") || "").trim();
  return given === w.guest_pin || adminGiven === w.admin_pin;
}

function checkAdminPin(w: WeddingRow, request: Request, bodyPin?: string): boolean {
  const given = (request.headers.get("x-admin-pin") || bodyPin || "").trim();
  return Boolean(given && given === w.admin_pin);
}

export async function handleWeddingRequest(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;

  await ensureWeddingTables(env.DB);

  if ((path === "/" || path === "/wedding" || path === "/wedding/") && request.method === "GET") {
    return serveHtml(env, request, "/wedding-home.html");
  }

  if (path === "/api/wedding/create" && request.method === "POST") {
    const body = (await request.json()) as {
      slug?: string;
      groom?: string;
      bride?: string;
      eventDate?: string;
      venue?: string;
      address?: string;
      story?: string;
      theme?: string;
      guestPin?: string;
      adminPin?: string;
      ownerEmail?: string;
      darkroom?: boolean;
      timeline?: Array<{ time: string; title: string }>;
    };

    const slug = (body.slug || "").trim().toLowerCase();
    if (!VALID_SLUG_RE.test(slug) || slug === "demo") {
      return Response.json(
        { error: "请填写 2~28 位小写字母、数字或短横线作为专属链接（不能为 demo）" },
        { status: 400 }
      );
    }

    const exists = await env.DB.prepare("SELECT slug FROM weddings WHERE slug = ?")
      .bind(slug)
      .first();
    if (exists) {
      return Response.json({ error: `链接 /w/${slug} 已被使用，换一个试试` }, { status: 409 });
    }

    const groom = (body.groom || "").trim().slice(0, 16);
    const bride = (body.bride || "").trim().slice(0, 16);
    if (!groom || !bride) {
      return Response.json({ error: "请填写新郎和新娘姓名" }, { status: 400 });
    }

    // 未指定时生成 6 位高强度字母+数字随机口令，杜绝 4 位数字被撞库
    const adminPin =
      (body.adminPin || "").trim().slice(0, 16) ||
      crypto.randomUUID().replace(/-/g, "").slice(0, 6);
    const guestPin = (body.guestPin || "").trim().slice(0, 10);
    const theme = VALID_THEMES.has(body.theme || "") ? body.theme! : "ink";
    const ownerEmail = (body.ownerEmail || "").trim().toLowerCase();
    const defaultTimeline = [
      { time: "10:30", title: "迎宾签到 · 留影互动" },
      { time: "11:58", title: "婚礼仪式 · 交换誓言" },
      { time: "12:38", title: "喜宴开席 · 举杯同庆" },
    ];
    const timeline = Array.isArray(body.timeline) && body.timeline.length ? body.timeline.slice(0, 10) : defaultTimeline;
    const now = Date.now();
    const expireAt = now + 60 * 86_400_000;

    await env.DB.prepare(
      `INSERT INTO weddings (slug, groom, bride, event_date, venue, address, timeline_json, theme, story, guest_pin, admin_pin, owner_email, darkroom, revealed, created_at, expire_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
    )
      .bind(
        slug,
        groom,
        bride,
        (body.eventDate || "良辰吉日").trim().slice(0, 40),
        (body.venue || "幸福宴会厅").trim().slice(0, 50),
        (body.address || "").trim().slice(0, 120),
        JSON.stringify(timeline),
        theme,
        (body.story || "").trim().slice(0, 240),
        guestPin,
        adminPin,
        ownerEmail,
        body.darkroom ? 1 : 0,
        now,
        expireAt
      )
      .run();

    const weddingUrl = `${url.origin}/w/${slug}`;
    if (ownerEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ownerEmail)) {
      await sendResendEmail(env, {
        to: ownerEmail,
        subject: `囍 · 「${groom} & ${bride}」的专属婚礼手账已生成`,
        html: `
          <div style="font-family:Georgia,'Songti SC',serif;max-width:520px;margin:0 auto;background:#F9F6F0;padding:28px;border-radius:12px;color:#231F1D;border:1px solid #E2D9CC;">
            <div style="font-size:12px;letter-spacing:3px;color:#B3392A;font-weight:700;">XI · WEDDING JOURNAL</div>
            <h2 style="margin:10px 0;">${escapeHtml(groom)} &amp; ${escapeHtml(bride)} 百年好合</h2>
            <p style="font-family:sans-serif;font-size:14px;">宾客邀请链接：<br><a href="${escapeHtml(weddingUrl)}" style="color:#B3392A;font-weight:bold;">${escapeHtml(weddingUrl)}</a></p>
            ${guestPin ? `<p style="font-family:sans-serif;font-size:14px;">宾客访问口令：<b>${escapeHtml(guestPin)}</b></p>` : ""}
            <p style="font-family:sans-serif;font-size:14px;">主家管理口令（可查礼簿、导入座位、开灯显影）：<b style="color:#B3392A;">${escapeHtml(adminPin)}</b></p>
          </div>`,
      });
    }

    return Response.json({ ok: true, slug, weddingUrl, adminPin, guestPin });
  }

  const pageMatch = path.match(/^\/w\/([a-z0-9-]+)\/?$/i);
  if (pageMatch && request.method === "GET") {
    const slug = pageMatch[1].toLowerCase();
    if (slug === "demo") await seedDemoIfNeeded(env.DB);
    return serveHtml(env, request, "/wedding.html");
  }

  const apiMatch = path.match(/^\/api\/wedding\/([a-z0-9-]+)(\/.*)?$/i);
  if (!apiMatch) return new Response("Not Found", { status: 404 });

  const slug = apiMatch[1].toLowerCase();
  const sub = apiMatch[2] || "";
  if (slug === "demo") await seedDemoIfNeeded(env.DB);

  const w = await env.DB.prepare("SELECT * FROM weddings WHERE slug = ?")
    .bind(slug)
    .first<WeddingRow>();

  if (!w) {
    return Response.json({ error: "这份婚礼手账不存在或已过保留期" }, { status: 404 });
  }

  const ip = request.headers.get("cf-connecting-ip") || "local";
  const coupleTitle = `${w.groom} & ${w.bride}`;

  // 宾客口令检查（含输错限流）
  async function requireGuestOrFail(): Promise<Response | null> {
    if (!w!.guest_pin) return null;
    const gKey = `wgfail:${ip}:${slug}`;
    if (await isPinLocked(env.DB, gKey, 20)) {
      return Response.json({ error: "口令尝试次数过多，请 1 小时后再试" }, { status: 429 });
    }
    if (!checkGuestPin(w!, request, url)) {
      const hasAttempt = Boolean(
        request.headers.get("x-guest-pin") || url.searchParams.get("pin")
      );
      if (hasAttempt) await recordPinFail(env.DB, gKey);
      return Response.json({ locked: true, error: "请先输入正确的邀请口令" }, { status: 403 });
    }
    return null;
  }

  if (sub === "/state" && request.method === "GET") {
    const gKey = `wgfail:${ip}:${slug}`;
    if (w.guest_pin && (await isPinLocked(env.DB, gKey, 20))) {
      return Response.json({ error: "口令尝试次数过多，请 1 小时后再试" }, { status: 429 });
    }
    const unlocked = checkGuestPin(w, request, url);
    if (!unlocked) {
      if (request.headers.get("x-guest-pin") || url.searchParams.get("pin")) {
        await recordPinFail(env.DB, gKey);
      }
      return Response.json({
        locked: true,
        slug: w.slug,
        theme: w.theme,
        groom: w.groom,
        bride: w.bride,
      });
    }

    const photosRes = await env.DB.prepare(
      "SELECT id, author, image_data, caption, created_at FROM wedding_photos WHERE slug = ? ORDER BY id DESC LIMIT 20"
    )
      .bind(slug)
      .all<{ id: number; author: string; image_data: string; caption: string; created_at: number }>();

    const isPhotoHidden = w.darkroom === 1 && w.revealed === 0;
    const photos = (photosRes.results || []).map((p) =>
      isPhotoHidden ? { ...p, image_data: "", caption: "", locked: true } : { ...p, locked: false }
    );

    const blessingsRes = await env.DB.prepare(
      "SELECT guest_name, COALESCE(attending, 1) as attending, blessing, created_at FROM wedding_rsvps WHERE slug = ? AND blessing != '' ORDER BY id DESC LIMIT 30"
    )
      .bind(slug)
      .all();

    return Response.json({
      locked: false,
      slug: w.slug,
      groom: w.groom,
      bride: w.bride,
      eventDate: w.event_date,
      venue: w.venue,
      address: w.address,
      story: w.story,
      theme: w.theme,
      darkroom: w.darkroom === 1,
      revealed: w.revealed === 1,
      isDemo: w.slug === "demo",
      timeline: (() => {
        try {
          return JSON.parse(w.timeline_json);
        } catch {
          return [];
        }
      })(),
      photos,
      blessings: blessingsRes.results || [],
      hasOwnerEmail: Boolean(w.owner_email),
    });
  }

  if (sub === "/seat" && request.method === "GET") {
    const blocked = await requireGuestOrFail();
    if (blocked) return blocked;
    const cleanName = stripSpaces(url.searchParams.get("name") || "");
    if (!cleanName) return Response.json({ matches: [] });
    const rows = await env.DB.prepare(
      `SELECT guest_name, table_no, note
       FROM wedding_seats
       WHERE slug = ?
         AND REPLACE(REPLACE(guest_name, ' ', ''), '　', '') LIKE ?
       LIMIT 10`
    )
      .bind(slug, `%${cleanName}%`)
      .all();
    return Response.json({ matches: rows.results || [] });
  }

  if (sub === "/rsvp" && request.method === "POST") {
    const blocked = await requireGuestOrFail();
    if (blocked) return blocked;
    const body = (await request.json()) as {
      guestName?: string;
      attending?: boolean | number;
      guestsCount?: number;
      dietary?: string;
      blessing?: string;
    };
    const guestName = (body.guestName || "").trim().slice(0, 16);
    if (!guestName) return Response.json({ error: "请填写您的姓名" }, { status: 400 });

    const attending =
      body.attending === false || Number(body.attending) === 0 ? 0 : 1;

    let count = 0;
    if (attending === 1) {
      const parsed = Math.floor(Number(body.guestsCount));
      if (isNaN(parsed) || parsed < 1 || parsed > 20) {
        return Response.json({ error: "出席人数请填写 1~20 之间的整数" }, { status: 400 });
      }
      count = parsed;
    }

    const dietary = attending === 1 ? (body.dietary || "").trim().slice(0, 60) : "";
    const blessing = (body.blessing || "").trim().slice(0, 140);
    const now = Date.now();

    const normalizedInput = stripSpaces(guestName);
    const allNames = await env.DB.prepare(
      "SELECT id, guest_name FROM wedding_rsvps WHERE slug = ?"
    )
      .bind(slug)
      .all<{ id: number; guest_name: string }>();
    const matched = (allNames.results || []).find(
      (row) => stripSpaces(row.guest_name) === normalizedInput
    );

    if (matched) {
      await env.DB.prepare(
        `UPDATE wedding_rsvps
         SET guest_name = ?, attending = ?, guests_count = ?, dietary = ?, blessing = ?, created_at = ?
         WHERE id = ?`
      )
        .bind(guestName, attending, count, dietary, blessing, now, matched.id)
        .run();
      return Response.json({ ok: true, updated: true, attending: attending === 1, guestsCount: count });
    }

    await env.DB.prepare(
      "INSERT INTO wedding_rsvps (slug, guest_name, attending, guests_count, dietary, blessing, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
    )
      .bind(slug, guestName, attending, count, dietary, blessing, now)
      .run();
    return Response.json({ ok: true, updated: false, attending: attending === 1, guestsCount: count });
  }

  if (sub === "/photo" && request.method === "POST") {
    const blocked = await requireGuestOrFail();
    if (blocked) return blocked;
    const body = (await request.json()) as { author?: string; image?: string };
    const author = (body.author || "亲友").trim().slice(0, 16) || "亲友";
    const img = (body.image || "").trim();
    if (!img || img.length > 180_000 || !VALID_IMAGE_RE.test(img)) {
      return Response.json({ error: "请选择有效的图片文件" }, { status: 400 });
    }
    const cnt = await env.DB.prepare("SELECT COUNT(*) as c FROM wedding_photos WHERE slug = ?")
      .bind(slug)
      .first<{ c: number }>();
    if ((cnt?.c ?? 0) >= 20) {
      return Response.json({ error: "本场婚礼宾客胶片卷（20张）已满" }, { status: 400 });
    }
    const caption = await captionWeddingPhoto(env, img, coupleTitle);
    await env.DB.prepare(
      "INSERT INTO wedding_photos (slug, author, image_data, caption, created_at) VALUES (?, ?, ?, ?, ?)"
    )
      .bind(slug, author, img, caption, Date.now())
      .run();
    return Response.json({ ok: true, caption });
  }

  if (sub === "/capsule" && request.method === "POST") {
    const blocked = await requireGuestOrFail();
    if (blocked) return blocked;
    if (!w.owner_email) {
      return Response.json({ error: "新人尚未填写纪念日收件邮箱" }, { status: 400 });
    }
    const body = (await request.json()) as { author?: string; message?: string; years?: number };
    const author = (body.author || "祝福好友").trim().slice(0, 16);
    const message = (body.message || "").trim().slice(0, 300);
    const years = body.years === 5 ? 5 : 1;
    if (!message) return Response.json({ error: "写下一句给新人的周年祝福吧" }, { status: 400 });

    await env.DB.prepare(
      "INSERT INTO capsules (room_slug, room_title, author, email, message, send_at) VALUES (?, ?, ?, ?, ?, ?)"
    )
      .bind(slug, `${coupleTitle} 婚礼`, author, w.owner_email, message, Date.now() + years * 365 * 86_400_000)
      .run();
    return Response.json({ ok: true, years });
  }

  if (sub.startsWith("/admin/")) {
    const failKey = `wafail:${ip}:${slug}`;
    if (await isPinLocked(env.DB, failKey, 10)) {
      return Response.json({ error: "管理口令连续输错次数过多，已锁定 1 小时" }, { status: 429 });
    }

    let bodyObj: Record<string, unknown> = {};
    if (request.method === "POST") {
      bodyObj = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    }
    if (!checkAdminPin(w, request, typeof bodyObj.adminPin === "string" ? bodyObj.adminPin : undefined)) {
      await recordPinFail(env.DB, failKey);
      return Response.json({ error: "主家管理口令不正确" }, { status: 403 });
    }
    await clearPinFail(env.DB, failKey);

    if (sub === "/admin/dashboard" && request.method === "GET") {
      const [seatsRes, rsvpsRes, gifts] = await Promise.all([
        env.DB.prepare("SELECT id, guest_name, table_no, note FROM wedding_seats WHERE slug = ? ORDER BY id DESC").bind(slug).all<SeatRow>(),
        env.DB.prepare(
          "SELECT id, guest_name, COALESCE(attending, 1) as attending, guests_count, dietary, blessing, created_at FROM wedding_rsvps WHERE slug = ? ORDER BY id DESC"
        ).bind(slug).all<RsvpRow>(),
        env.DB.prepare("SELECT id, guest_name, amount_yuan, side, note, created_at FROM wedding_gifts WHERE slug = ? ORDER BY id DESC").bind(slug).all(),
      ]);

      const seatRows = seatsRes.results || [];
      const rsvps = rsvpsRes.results || [];
      let attendingPeople = 0;
      let attendingGroups = 0;
      let declinedGroups = 0;
      let dietaryCount = 0;

      const respondedSet = new Set<string>();
      for (const r of rsvps) {
        respondedSet.add(stripSpaces(r.guest_name));
        if (Number(r.attending) === 1) {
          attendingGroups += 1;
          attendingPeople += Math.max(0, Number(r.guests_count) || 0);
          if ((r.dietary || "").trim()) dietaryCount += 1;
        } else {
          declinedGroups += 1;
        }
      }

      const pendingGuests = seatRows.filter(
        (s) => !respondedSet.has(stripSpaces(s.guest_name))
      );

      return Response.json({
        seats: seatRows,
        rsvps,
        pendingGuests,
        rsvpSummary: {
          attendingPeople,
          attendingGroups,
          declinedGroups,
          dietaryCount,
          pendingCount: pendingGuests.length,
          suggestedTables: attendingPeople > 0 ? Math.ceil(attendingPeople / 10) : 0,
        },
        gifts: gifts.results || [],
        revealed: w.revealed === 1,
      });
    }

    if (sub === "/admin/rsvp/delete" && request.method === "POST") {
      const id = Number(bodyObj.id);
      if (id) {
        await env.DB.prepare("DELETE FROM wedding_rsvps WHERE id = ? AND slug = ?").bind(id, slug).run();
      }
      return Response.json({ ok: true });
    }

    if (sub === "/admin/reveal" && request.method === "POST") {
      await env.DB.prepare("UPDATE weddings SET revealed = 1 WHERE slug = ?").bind(slug).run();
      return Response.json({ ok: true });
    }

    if (sub === "/admin/seats/import" && request.method === "POST") {
      const text = String(bodyObj.text || "");
      const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 150);

      const existingRes = await env.DB.prepare(
        "SELECT id, guest_name FROM wedding_seats WHERE slug = ?"
      )
        .bind(slug)
        .all<{ id: number; guest_name: string }>();
      const existingMap = new Map<string, number>();
      for (const row of existingRes.results || []) {
        existingMap.set(stripSpaces(row.guest_name), row.id);
      }

      const stmts = [];
      let imported = 0;
      let updated = 0;
      let skipped = 0;

      for (const line of lines) {
        let parts = line.split(/[,，、;；:：\t]+/).map((p) => p.trim()).filter(Boolean);
        if (parts.length < 2) {
          parts = line.split(/[\s\u3000]+/).map((p) => p.trim()).filter(Boolean);
        }
        if (parts.length < 2 || !parts[0] || /^[¥￥]\s*\d+/.test(parts[1])) {
          skipped += 1;
          continue;
        }
        const name = parts[0].trim().slice(0, 16);
        const tableNo = parts[1].trim().slice(0, 24);
        const note = parts.slice(2).join(" ").trim().slice(0, 32);
        const key = stripSpaces(name);

        if (existingMap.has(key)) {
          stmts.push(
            env.DB.prepare(
              "UPDATE wedding_seats SET guest_name = ?, table_no = ?, note = ? WHERE id = ? AND slug = ?"
            ).bind(name, tableNo, note, existingMap.get(key)!, slug)
          );
          updated += 1;
        } else {
          stmts.push(
            env.DB.prepare(
              "INSERT INTO wedding_seats (slug, guest_name, table_no, note) VALUES (?, ?, ?, ?)"
            ).bind(slug, name, tableNo, note)
          );
          imported += 1;
        }
      }

      if (stmts.length) await env.DB.batch(stmts);
      return Response.json({ ok: true, imported, updated, skipped });
    }

    if (sub === "/admin/seat/delete" && request.method === "POST") {
      const id = Number(bodyObj.id);
      if (id) {
        await env.DB.prepare("DELETE FROM wedding_seats WHERE id = ? AND slug = ?").bind(id, slug).run();
      }
      return Response.json({ ok: true });
    }

    if (sub === "/admin/gift/ocr" && request.method === "POST") {
      const img = String(bodyObj.image || "").trim();
      if (!img || img.length > 600_000 || !VALID_IMAGE_RE.test(img)) {
        return Response.json({ error: "请拍摄清晰的礼簿照片" }, { status: 400 });
      }
      const entries = await parseGiftBookImage(env, img);
      if (!entries.length) {
        return Response.json({ error: "未识别到清晰礼簿条目，请换个光线充足角度重拍" }, { status: 422 });
      }
      return Response.json({ ok: true, entries });
    }

    if (sub === "/admin/gift/save" && request.method === "POST") {
      const entries = Array.isArray(bodyObj.entries) ? bodyObj.entries.slice(0, 60) : [];
      const stmts = [];
      const now = Date.now();
      for (const e of entries as Array<{ name?: string; amount?: number; side?: string; note?: string }>) {
        const name = String(e.name || "").trim().slice(0, 16);
        const amount = Number(e.amount);
        if (name && !isNaN(amount) && amount > 0 && amount < 1_000_000) {
          stmts.push(
            env.DB.prepare(
              "INSERT INTO wedding_gifts (slug, guest_name, amount_yuan, side, note, created_at) VALUES (?, ?, ?, ?, ?, ?)"
            ).bind(
              slug,
              name,
              Math.round(amount * 100) / 100,
              ["男方", "女方", "共同"].includes(String(e.side)) ? String(e.side) : "共同",
              String(e.note || "").trim().slice(0, 30),
              now
            )
          );
        }
      }
      if (stmts.length) await env.DB.batch(stmts);
      return Response.json({ ok: true, saved: stmts.length });
    }

    if (sub === "/admin/gift/delete" && request.method === "POST") {
      const id = Number(bodyObj.id);
      if (id) {
        await env.DB.prepare("DELETE FROM wedding_gifts WHERE id = ? AND slug = ?").bind(id, slug).run();
      }
      return Response.json({ ok: true });
    }
  }

  return new Response("Not Found", { status: 404 });
}
