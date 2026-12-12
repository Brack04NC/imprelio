'use server';

import { redirect } from 'next/navigation';
import { cookies } from 'next/headers';
import { z } from 'zod';
import { database, demoMode, needsInvitationPassword } from '@/lib/backend';
import { internalDocumentReturnPath } from '@/lib/document-share';
import { agendaReminderReturnPath, pwaPushDeviceCookie } from '@/lib/pwa-push';

export async function signIn(form: FormData) {
  if (demoMode) redirect('/');
  const document = internalDocumentReturnPath(form.get('documento'));
  const reminder = document ? null : agendaReminderReturnPath(form.get('promemoria'));
  function loginError(code: string) {
    const query = new URLSearchParams({ errore: code });
    if (document) query.set('documento', document);
    if (reminder) query.set('promemoria', reminder);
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
  const { data, error } = await db.auth.signInWithPassword(result.data);
  if (error) redirect(loginError('credenziali'));
  if (needsInvitationPassword(data.user)) redirect('/auth/imposta-password');
  const { error: activationError } = await db.rpc('claim_imprelio_invitations');
  if (activationError) redirect(loginError('attivazione'));
  redirect(document ?? reminder ?? '/');
}

export async function signOut() {
  if (!demoMode) {
    const db = await database();
    const jar = await cookies();
    const pushDevice = z.uuid().safeParse(jar.get(pwaPushDeviceCookie)?.value);
    if (pushDevice.success) {
      await db.rpc('imprelio_clear_pwa_push', { device: pushDevice.data }).then(() => undefined, () => undefined);
      jar.delete(pwaPushDeviceCookie);
    }
    await db.auth.signOut({ scope: 'local' });
  }
  redirect('/login');
}
