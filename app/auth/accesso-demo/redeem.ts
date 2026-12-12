import type { SupabaseClient } from '@supabase/supabase-js';

export type PasswordIssue = { message: string; needsNewLink: boolean };
export const invalidLink: PasswordIssue = {
  message: 'Link scaduto, incompleto o già utilizzato. Chiedi un nuovo link all’amministratore di Imprelio.',
  needsNewLink: true,
};

export function passwordIssue(password: unknown, confirmation: unknown): PasswordIssue | null {
  if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
    return { message: 'Scegli una password da 8 a 128 caratteri.', needsNewLink: false };
  }
  if (password !== confirmation) return { message: 'Le due password devono coincidere.', needsNewLink: false };
  return null;
}

export async function updateDemoPassword(
  db: SupabaseClient,
  proof: { hash: string; userId: string; companyId: string; email: string },
  password: string,
): Promise<PasswordIssue | null> {
  const { data, error } = await db.auth.verifyOtp({ type: 'recovery', token_hash: proof.hash });
  if (error || !data.session) return invalidLink;
  try {
    if (data.user?.id !== proof.userId || data.user.email?.toLowerCase() !== proof.email) return invalidLink;
    const eligibility = await db.rpc('imprelio_demo_password_self_eligible', { org: proof.companyId });
    if (eligibility.error || eligibility.data !== true) return invalidLink;
    const changed = await db.auth.updateUser({
      password, data: { imprelio_password_pending: false, imprelio_demo_password_configured: true },
    });
    if (changed.error?.code === 'weak_password' || changed.error?.code === 'same_password') {
      return {
        message: 'La password deve essere nuova e rispettare i requisiti di sicurezza. Richiedi un nuovo link per sceglierne un’altra.',
        needsNewLink: true,
      };
    }
    if (changed.error) return { message: 'Salvataggio non riuscito. Richiedi un nuovo link per riprovare.', needsNewLink: true };
    return null;
  } finally {
    // This client belongs only to the recovery request and uses memory-only storage.
    await db.auth.signOut({ scope: 'local' }).catch(() => undefined);
  }
}
