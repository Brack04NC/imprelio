import 'server-only';

import { createHash, createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { documentShareToken } from './document-share';

export const shareRecipientSessionSeconds = 60 * 60;
const recipient = z.object({ recipient_email: z.email().max(254) });
const otp = /^[0-9]{6}$/;
const sessionValue = /^v1\.([0-9]{1,12})\.([0-9a-f]{64})$/;

function secret() {
  const value = process.env.IMPRELIO_SHARE_VERIFICATION_SECRET?.trim();
  return value && Buffer.byteLength(value, 'utf8') >= 32 ? value : undefined;
}

function configuration() {
  const key = secret();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseSecret = process.env.SUPABASE_SECRET_KEY;
  const resendKey = process.env.RESEND_API_KEY?.trim();
  const sender = z.email().max(254).safeParse(process.env.IMPRELIO_SHARE_FROM_EMAIL?.trim());
  if (!key || !url || !supabaseSecret || !resendKey || !sender.success) return null;
  return { key, url, supabaseSecret, resendKey, sender: sender.data };
}

export function shareRecipientVerificationConfigured() {
  return configuration() !== null;
}

function tokenDigest(token: string) {
  return createHash('sha256').update(token, 'ascii').digest('hex');
}

export function shareRecipientCookieName(token: string) {
  return `__Secure-imprelio-share-${tokenDigest(token).slice(0, 24)}`;
}

function proof(key: string, purpose: 'code' | 'session', fields: string[]) {
  return createHmac('sha256', key).update(JSON.stringify(['imprelio-share', 'v1', purpose, ...fields]), 'utf8').digest('hex');
}

function sessionProof(key: string, token: string, email: string, expires: string) {
  return proof(key, 'session', [tokenDigest(token), email.trim().toLowerCase(), expires]);
}

export function isShareRecipientVerified(cookieValue: string | undefined, token: string, recipientEmail: string) {
  const key = secret();
  const value = sessionValue.exec(cookieValue ?? '');
  if (!key || !documentShareToken.test(token) || !value || Number(value[1]) <= Math.floor(Date.now() / 1000)) return false;
  const expected = sessionProof(key, token, recipientEmail, value[1]);
  return timingSafeEqual(Buffer.from(value[2], 'hex'), Buffer.from(expected, 'hex'));
}

async function recipientFor(action: 'issue' | 'confirm', token: string, code: string, settings: NonNullable<ReturnType<typeof configuration>>) {
  const service = createClient(settings.url, settings.supabaseSecret, { auth: { persistSession: false, autoRefreshToken: false } });
  const digest = tokenDigest(token);
  const rpc = action === 'issue' ? 'imprelio_issue_document_share_code' : 'imprelio_confirm_document_share_code';
  const { data, error } = await service.rpc(rpc, { digest, code_digest: proof(settings.key, 'code', [digest, code]) });
  if (error) throw new Error('Verifica destinatario non disponibile.');
  return data == null ? null : recipient.parse(data).recipient_email;
}

export async function issueShareRecipientCode(token: string) {
  const settings = configuration();
  if (!settings || !documentShareToken.test(token)) throw new Error('Verifica destinatario non disponibile.');
  const code = String(randomInt(1_000_000)).padStart(6, '0');
  const email = await recipientFor('issue', token, code, settings);
  if (!email) return;

  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8_000),
    headers: { Authorization: `Bearer ${settings.resendKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: `Imprelio <${settings.sender}>`, to: [email],
      subject: 'Codice di verifica Imprelio',
      text: `Il codice per aprire il documento condiviso è ${code}.\n\nÈ valido fino a 10 minuti. Se non hai richiesto il codice, puoi ignorare questo messaggio.`,
    }),
  });
  await response.body?.cancel().catch(() => {});
  if (!response.ok) throw new Error('Invio del codice non disponibile.');
}

export async function confirmShareRecipientCode(token: string, code: string) {
  const settings = configuration();
  if (!settings || !documentShareToken.test(token) || !otp.test(code)) return null;
  const email = await recipientFor('confirm', token, code, settings);
  if (!email) return null;
  const expires = String(Math.floor(Date.now() / 1000) + shareRecipientSessionSeconds);
  return `v1.${expires}.${sessionProof(settings.key, token, email, expires)}`;
}
