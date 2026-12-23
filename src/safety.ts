import { Env } from "./room";
import { extractSafetyMetrics, rewriteSafetyReport } from "./ai";

// 仅存 IP 频控计数（绝不存储任何企业安全台账文本！）
async function checkGlobalSafetyRate(
  db: D1Database,
  key: string,
  maxPerHour: number
): Promise<boolean> {
  const now = Date.now();
  try {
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
  } catch {
    return true;
  }
}

export async function handleSafetyRequest(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;

  if ((path === "/safety" || path === "/safety/") && request.method === "GET") {
    const res = await env.ASSETS.fetch(new URL("/safety.html", request.url));
    const headers = new Headers(res.headers);
    headers.set("content-type", "text/html; charset=utf-8");
    headers.set("cache-control", "no-store");
    return new Response(res.body, { status: res.status, headers });
  }

  if (path === "/api/safety/extract" && request.method === "POST") {
    const ip = request.headers.get("cf-connecting-ip") || "local";
    if (!(await checkGlobalSafetyRate(env.DB, `sf_ext:${ip}`, 25))) {
      return Response.json({ error: "AI 提取过于频繁，请稍后再试" }, { status: 429 });
    }
    const body = (await request.json().catch(() => ({}))) as { rawText?: string };
    const rawText = String(body.rawText || "").trim();
    if (rawText.length < 6) {
      return Response.json({ error: "请先粘贴一段包含数字的台账或汇报文字" }, { status: 400 });
    }
    if (rawText.length > 5000) {
      return Response.json({ error: "单次粘贴文字请控制在 5000 字以内" }, { status: 400 });
    }
    const metrics = await extractSafetyMetrics(env, rawText);
    if (!Object.keys(metrics).length) {
      return Response.json({ error: "未能提取到有效数据，请换一段或检查 AI 密钥" }, { status: 422 });
    }
    return Response.json({ ok: true, metrics });
  }

  if (path === "/api/safety/rewrite" && request.method === "POST") {
    const ip = request.headers.get("cf-connecting-ip") || "local";
    if (!(await checkGlobalSafetyRate(env.DB, `sf_rw:${ip}`, 20))) {
      return Response.json({ error: "AI 改写过于频繁，请稍后再试" }, { status: 429 });
    }
    const body = (await request.json().catch(() => ({}))) as {
      mode?: "ppt" | "speech" | "polish" | "problem";
      audience?: string;
      draftText?: string;
    };
    const allowedModes = new Set(["ppt", "speech", "polish", "problem"]);
    const mode = allowedModes.has(body.mode || "")
      ? (body.mode as "ppt" | "speech" | "polish" | "problem")
      : "polish";
    const audience = ["group", "reg", "internal"].includes(body.audience || "")
      ? body.audience!
      : "group";
    const draftText = String(body.draftText || "").trim();
    if (draftText.length < 80) {
      return Response.json({ error: "草稿内容太短，请先填写基本数据生成总结" }, { status: 400 });
    }
    if (draftText.length > 8000) {
      return Response.json({ error: "草稿篇幅过长（限 8000 字以内）" }, { status: 400 });
    }
    const text = await rewriteSafetyReport(env, mode, draftText, audience);
    if (!text) {
      return Response.json({ error: "AI 暂未返回结果，请稍后重试" }, { status: 502 });
    }
    return Response.json({ ok: true, text });
  }

  return new Response("Not Found", { status: 404 });
}
