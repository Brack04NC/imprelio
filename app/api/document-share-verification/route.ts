import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { documentShareToken } from '@/lib/document-share';
import {
  confirmShareRecipientCode, issueShareRecipientCode, shareRecipientCookieName,
  shareRecipientSessionSeconds, shareRecipientVerificationConfigured,
} from '@/lib/document-share-verification';

export const runtime = 'nodejs';

const token = z.string().regex(documentShareToken);
const body = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('send'), token }),
  z.strictObject({ action: z.literal('verify'), token, code: z.string().regex(/^[0-9]{6}$/) }),
]);
const headers = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' };

function reply(payload: { ok: true } | { error: string }, status = 200) {
  return NextResponse.json(payload, { status, headers });
}

export async function POST(request: NextRequest) {
  if (request.headers.get('sec-fetch-site') === 'cross-site'
    || request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') {
    return reply({ error: 'Richiesta di verifica non valida.' }, 400);
  }
  const input = body.safeParse(await request.json().catch(() => null));
  if (!input.success) return reply({ error: 'Controlla il codice di sei cifre e riprova.' }, 400);
  const unavailable = { error: 'Verifica del destinatario temporaneamente indisponibile. Riprova tra poco.' } as const;
  if (!shareRecipientVerificationConfigured()) return reply(unavailable, 503);

  try {
    const action = input.data;
    if (action.action === 'send') {
      await issueShareRecipientCode(action.token);
      return reply({ ok: true });
    }
    const cookie = await confirmShareRecipientCode(action.token, action.code);
    if (!cookie) return reply({ error: 'Codice non valido o scaduto. Controlla il codice o richiedine un altro.' }, 400);
    const response = reply({ ok: true });
    response.cookies.set(shareRecipientCookieName(action.token), cookie, {
      path: `/condivisi/${action.token}`, httpOnly: true, secure: true, sameSite: 'lax', maxAge: shareRecipientSessionSeconds,
    });
    return response;
  } catch {
    return reply(unavailable, 503);
  }
}
