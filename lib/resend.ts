import 'server-only';

type Email = { from: string; to: string[]; subject: string; text: string };

export async function sendResendEmail(apiKey: string, email: Email, options: { idempotencyKey?: string; timeoutMs?: number } = {}) {
  const headers: Record<string, string> = { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' };
  if (options.idempotencyKey) headers['Idempotency-Key'] = options.idempotencyKey;
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(options.timeoutMs ?? 8000),
    headers, body: JSON.stringify(email),
  });
  await response.body?.cancel().catch(() => {});
  return response.ok;
}
