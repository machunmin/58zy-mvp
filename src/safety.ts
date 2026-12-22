import { Env } from "./room";
import { extractSafetyMetrics, rewriteSafetyReport } from "./ai";

const aiHits = new Map<string, { count: number; resetAt: number }>();

function checkMemoryRate(ip: string, maxPerHour = 25): boolean {
  const now = Date.now();
  if (aiHits.size > 300) {
    for (const [k, v] of aiHits) {
      if (now > v.resetAt) aiHits.delete(k);
    }
  }
  const cur = aiHits.get(ip);
  if (!cur || now > cur.resetAt) {
    aiHits.set(ip, { count: 1, resetAt: now + 3600_000 });
    return true;
  }
  if (cur.count >= maxPerHour) return false;
  cur.count += 1;
  return true;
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
    if (!checkMemoryRate(`ext:${ip}`, 30)) {
      return Response.json({ error: "提取过于频繁，请稍后再试" }, { status: 429 });
    }
    const body = (await request.json().catch(() => ({}))) as { rawText?: string };
    const rawText = String(body.rawText || "").trim();
    if (rawText.length < 6) {
      return Response.json({ error: "请先粘贴一段包含数字的台账或汇报文字" }, { status: 400 });
    }
    const metrics = await extractSafetyMetrics(env, rawText);
    if (!Object.keys(metrics).length) {
      return Response.json({ error: "未能提取到有效数据，请换一段或检查 AI 密钥" }, { status: 422 });
    }
    return Response.json({ ok: true, metrics });
  }

  if (path === "/api/safety/rewrite" && request.method === "POST") {
    const ip = request.headers.get("cf-connecting-ip") || "local";
    if (!checkMemoryRate(`rw:${ip}`, 25)) {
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
    const text = await rewriteSafetyReport(env, mode, draftText, audience);
    if (!text) {
      return Response.json({ error: "AI 暂未返回结果，请稍后重试" }, { status: 502 });
    }
    return Response.json({ ok: true, text });
  }

  return new Response("Not Found", { status: 404 });
}
