'use server';

import { createClient } from '@supabase/supabase-js';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { database, demoMode, needsInvitationPassword } from '@/lib/backend';
import { passwordIssue } from '@/lib/password-reset';
import { passwordChangedCookie, passwordChangedPath, passwordChangeUnavailable, updateOwnPassword,
  type PasswordChangeState } from '@/lib/password-change';
import { hasPlatformAccess } from '@/lib/platform-overview-backend';
import { readSessionMemberships } from '@/lib/session-memberships';

export async function changePassword(_previous: PasswordChangeState, form: FormData): Promise<PasswordChangeState> {
  if (demoMode) return { error: 'Il cambio password è disponibile per gli account registrati.' };
  if (!(form instanceof FormData)) return { error: passwordChangeUnavailable };

  const currentPassword = form.get('current_password');
  const password = form.get('password');
  const confirmation = form.get('confirmation');
  if (typeof currentPassword !== 'string' || !currentPassword.length || currentPassword.length > 128) {
    return { error: 'Inserisci la password attuale.', field: 'current_password' };
  }
  const issue = passwordIssue(password, confirmation);
  if (typeof password !== 'string' || issue) {
    return { error: issue?.message ?? 'Inserisci una nuova password.',
      field: typeof password === 'string' && password.length >= 8 && password.length <= 128 ? 'confirmation' : 'password' };
  }
  if (password === currentPassword) {
    return { error: 'Scegli una password diversa da quella attuale.', field: 'password' };
  }

  try {
    const db = await database();
    const { user, members } = await readSessionMemberships(db, null, false, true);
    if (!user?.email || !user.email_confirmed_at || needsInvitationPassword(user)
      || (!members.length && !await hasPlatformAccess(db))) {
      return { error: 'Accedi di nuovo al tuo account per modificare la password.' };
    }

    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    if (!url || !key) return { error: passwordChangeUnavailable };
    const fresh = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const result = await updateOwnPassword(fresh, { id: user.id, email: user.email.toLowerCase() }, currentPassword, password);
    if (result) return result;

    // Invalidate the current browser session without touching its push subscription.
    await db.auth.signOut({ scope: 'local' }).catch(() => undefined);
    const jar = await cookies();
    jar.set(passwordChangedCookie, '1', {
      path: '/login', httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', maxAge: 60,
    });
  } catch {
    return { error: passwordChangeUnavailable };
  }
  redirect(passwordChangedPath);
}
