export interface EmailEnv {
  DB: D1Database;
  RESEND_API_KEY?: string;
  MAIL_FROM: string;
}

export interface EmailResult {
  ok: boolean;
  error?: string;
}

function getUtcDay(): string {
  return new Date().toISOString().slice(0, 10);
}

async function consumeQuota(db: D1Database, count: number): Promise<boolean> {
  const day = getUtcDay();
  const row = await db
    .prepare("SELECT sent_count FROM email_quota WHERE day = ?")
    .bind(day)
    .first<{ sent_count: number }>();

  const current = row?.sent_count ?? 0;
  if (current + count > 95) return false;

  await db
    .prepare(
      `INSERT INTO email_quota (day, sent_count) VALUES (?, ?)
       ON CONFLICT(day) DO UPDATE SET sent_count = sent_count + ?`
    )
    .bind(day, count, count)
    .run();

  return true;
}

export async function sendResendEmail(
  env: EmailEnv,
  payload: { to: string; subject: string; html: string }
): Promise<EmailResult> {
  const apiKey = env.RESEND_API_KEY?.trim();
  if (!apiKey) {
    console.warn("[Resend] 未检测到 RESEND_API_KEY");
    return { ok: false, error: "Worker 未配置 RESEND_API_KEY 密钥" };
  }

  const ok = await consumeQuota(env.DB, 1);
  if (!ok) {
    return { ok: false, error: "已达到今日 95 封安全发信限额" };
  }

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      // 关键修复：Resend 要求原生 fetch 必须带 User-Agent，否则报 403 (1010)
      "User-Agent": "58zy-vip/1.0",
    },
    body: JSON.stringify({
      from: env.MAIL_FROM,
      to: [payload.to],
      subject: payload.subject,
      html: payload.html,
    }),
  });

  const bodyText = await res.text();
  if (!res.ok) {
    console.error("[Resend Error]", res.status, bodyText);
    return { ok: false, error: `Resend ${res.status}: ${bodyText}` };
  }

  console.log("[Resend Sent]", bodyText);
  return { ok: true };
}

export async function sendResendBatch(
  env: EmailEnv,
  emails: Array<{ to: string; subject: string; html: string }>
): Promise<EmailResult> {
  const uniqueMap = new Map<string, { to: string; subject: string; html: string }>();
  for (const item of emails) {
    const clean = item.to.trim().toLowerCase();
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean) && !uniqueMap.has(clean)) {
      uniqueMap.set(clean, { ...item, to: clean });
    }
  }

  const list = Array.from(uniqueMap.values()).slice(0, 95);
  if (!list.length) return { ok: true };

  const apiKey = env.RESEND_API_KEY?.trim();
  if (!apiKey) {
    console.warn("[Resend Batch] 未检测到 RESEND_API_KEY");
    return { ok: false, error: "Worker 未配置 RESEND_API_KEY 密钥" };
  }

  const ok = await consumeQuota(env.DB, list.length);
  if (!ok) return { ok: false, error: "已达到今日发信安全限额" };

  const res = await fetch("https://api.resend.com/emails/batch", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "User-Agent": "58zy-vip/1.0",
    },
    body: JSON.stringify(
      list.map((item) => ({
        from: env.MAIL_FROM,
        to: [item.to],
        subject: item.subject,
        html: item.html,
      }))
    ),
  });

  const bodyText = await res.text();
  if (!res.ok) {
    console.error("[Resend Batch Error]", res.status, bodyText);
    return { ok: false, error: `Resend Batch ${res.status}: ${bodyText}` };
  }

  console.log("[Resend Batch Sent]", bodyText);
  return { ok: true };
}
