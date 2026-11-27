'use server';

import { redirect } from 'next/navigation';
import { z } from 'zod';
import { database, demoMode } from '@/lib/backend';
import { internalDocumentReturnPath } from '@/lib/document-share';

export async function signIn(form: FormData) {
  if (demoMode) redirect('/');
  const document = internalDocumentReturnPath(form.get('documento'));
  function loginError(code: string) {
    const query = new URLSearchParams({ errore: code });
    if (document) query.set('documento', document);
    return `/login?${query}`;
  }
  const result = z.object({
    email: z.email(),
    password: z.string().min(8).max(128),
  }).safeParse({
    email: String(form.get('email') ?? '').trim().toLowerCase(),
    password: String(form.get('password') ?? ''),
  });
  if (!result.success) redirect(loginError('credenziali'));

  const db = await database();
  const { error } = await db.auth.signInWithPassword(result.data);
  if (error) redirect(loginError('credenziali'));
  const { error: activationError } = await db.rpc('claim_imprelio_invitations');
  if (activationError) redirect(loginError('attivazione'));
  redirect(document ?? '/');
}

export async function signOut() {
  if (!demoMode) {
    const db = await database();
    await db.auth.signOut({ scope: 'local' });
  }
  redirect('/login');
}
