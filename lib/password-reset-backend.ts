import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { readDemoPasswordLink } from './demo-password-link.ts';
import { invalidPasswordLink, passwordIssue, type PasswordIssue, type PasswordResetKind } from './password-reset.ts';

type RecoveryProof = { kind: 'email'; hash: string } |
  { kind: 'demo'; hash: string; userId: string; companyId: string; email: string };

export async function updateRecoveredPassword(
  db: SupabaseClient,
  proof: RecoveryProof,
  password: string,
): Promise<PasswordIssue | null> {
  const invalidLink = invalidPasswordLink(proof.kind);
  const { data, error } = await db.auth.verifyOtp({ type: 'recovery', token_hash: proof.hash });
  if (error || !data.session) return invalidLink;
  try {
    if (!data.user) return invalidLink;
    if (proof.kind === 'demo') {
      if (data.user.id !== proof.userId || data.user.email?.toLowerCase() !== proof.email) return invalidLink;
      const eligibility = await db.rpc('imprelio_demo_password_self_eligible', { org: proof.companyId });
      if (eligibility.error || eligibility.data !== true) return invalidLink;
    }
    const changed = await db.auth.updateUser({
      password, data: { imprelio_password_pending: false, ...(proof.kind === 'demo' && { imprelio_demo_password_configured: true }) },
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

export async function savePasswordFromRecovery(form: FormData, kind: PasswordResetKind): Promise<PasswordIssue | null> {
  const invalidLink = invalidPasswordLink(kind);
  if (!(form instanceof FormData)) return invalidLink;
  const token = form.get('token');
  if (typeof token !== 'string') return invalidLink;
  form.delete('token');
  const password = form.get('password');
  const issue = passwordIssue(password, form.get('confirmation'));
  if (issue || typeof password !== 'string') return issue ?? invalidLink;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return invalidLink;

  let proof: RecoveryProof;
  if (kind === 'demo') {
    const target = readDemoPasswordLink(token, process.env.SUPABASE_SECRET_KEY ?? '');
    if (!target) return invalidLink;
    proof = { kind, ...target };
  } else {
    if (!/^[a-zA-Z0-9_-]{20,256}$/.test(token)) return invalidLink;
    proof = { kind, hash: token };
  }
  try {
    const db = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    return await updateRecoveredPassword(db, proof, password);
  } catch {
    return { message: 'Servizio temporaneamente non disponibile. Riprova tra poco.', needsNewLink: false };
  }
}
