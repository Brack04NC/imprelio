import type { SupabaseClient, User } from '@supabase/supabase-js';

export const passwordChangedCookie = 'imprelio_password_changed';
export const passwordChangedPath = '/login?password=modificata';

export type PasswordChangeState = { error?: string; field?: 'current_password' | 'password' | 'confirmation' };

export const passwordChangeUnavailable = 'Il servizio non è disponibile. Riprova tra poco.';
const credentialsError = 'La password attuale non è corretta.';
const securityCheck = 'Il tuo account richiede una verifica di sicurezza aggiuntiva. Contatta l’assistenza per cambiare la password.';

function isSameAccount(user: User | null | undefined, account: { id: string; email: string }) {
  return user?.id === account.id && user.email?.toLowerCase() === account.email && Boolean(user.email_confirmed_at);
}

// This client uses memory-only storage. Only its new password-authenticated
// session can update the password for the verified owner of the browser session.
export async function updateOwnPassword(db: SupabaseClient, account: { id: string; email: string },
  currentPassword: string, password: string): Promise<PasswordChangeState | null> {
  const { data, error } = await db.auth.signInWithPassword({ email: account.email, password: currentPassword });
  if (error || !data.session) {
    if (error?.status === 429) return { error: 'Troppi tentativi. Attendi qualche minuto prima di riprovare.' };
    if (error?.code === 'invalid_credentials') return { error: credentialsError, field: 'current_password' };
    if (error?.code === 'insufficient_aal' || error?.code === 'mfa_verification_failed') return { error: securityCheck };
    return { error: passwordChangeUnavailable };
  }
  try {
    if (!isSameAccount(data.user, account)) return { error: passwordChangeUnavailable };
    const verified = await db.auth.getUser(data.session.access_token);
    const user = verified.data.user;
    if (verified.error || !isSameAccount(user, account)) return { error: passwordChangeUnavailable };
    if (user?.factors?.some(factor => factor.status === 'verified')) return { error: securityCheck };

    const changed = await db.auth.updateUser({ password, current_password: currentPassword });
    if (changed.error?.code === 'weak_password' || changed.error?.code === 'same_password') {
      return { error: 'Scegli una password diversa che rispetti i requisiti di sicurezza.', field: 'password' };
    }
    if (changed.error?.code === 'insufficient_aal' || changed.error?.code === 'reauthentication_needed') {
      return { error: securityCheck };
    }
    if (changed.error?.status === 429) return { error: 'Troppi tentativi. Attendi qualche minuto prima di riprovare.' };
    if (changed.error || !isSameAccount(changed.data.user, account)) return { error: passwordChangeUnavailable };
    return null;
  } finally {
    await db.auth.signOut({ scope: 'local' }).catch(() => undefined);
  }
}
