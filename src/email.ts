export interface EmailEnv {
  DB: D1Database;
  RESEND_API_KEY?: string;
  MAIL_FROM: string;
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
): Promise<boolean> {
  if (!env.RESEND_API_KEY) {
    console.log("[Resend Mock]", payload.to, payload.subject);
    return false;
  }

  const ok = await consumeQuota(env.DB, 1);
  if (!ok) {
    console.warn("[Resend Quota Guard] 接近每日 100 封限额，跳过发信");
    return false;
  }

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: env.MAIL_FROM,
      to: [payload.to],
      subject: payload.subject,
      html: payload.html,
    }),
  });

  if (!res.ok) {
    console.error("[Resend Error]", res.status, await res.text());
    return false;
  }
  return true;
}

export async function sendResendBatch(
  env: EmailEnv,
  emails: Array<{ to: string; subject: string; html: string }>
): Promise<void> {
  const uniqueMap = new Map<string, { to: string; subject: string; html: string }>();
  for (const item of emails) {
    const clean = item.to.trim().toLowerCase();
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean) && !uniqueMap.has(clean)) {
      uniqueMap.set(clean, { ...item, to: clean });
    }
  }

  const list = Array.from(uniqueMap.values()).slice(0, 95);
  if (!list.length) return;
  if (!env.RESEND_API_KEY) {
    console.log(`[Resend Batch Mock] 跳过发送 ${list.length} 封`);
    return;
  }

  const ok = await consumeQuota(env.DB, list.length);
  if (!ok) return;

  const res = await fetch("https://api.resend.com/emails/batch", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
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

  if (!res.ok) {
    console.error("[Resend Batch Error]", res.status, await res.text());
  }
}
