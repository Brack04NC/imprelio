'use server';

import { createClient } from '@supabase/supabase-js';
import { readDemoPasswordLink } from '@/lib/demo-password-link';
import { invalidLink, passwordIssue, updateDemoPassword, type PasswordIssue } from './redeem';

export async function saveDemoPassword(form: FormData): Promise<PasswordIssue | null> {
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
  const proof = readDemoPasswordLink(token, process.env.SUPABASE_SECRET_KEY ?? '');
  if (!proof) return invalidLink;
  try {
    const db = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    return await updateDemoPassword(db, proof, password);
  } catch {
    return { message: 'Servizio temporaneamente non disponibile. Riprova o chiedi un nuovo link all’amministratore.', needsNewLink: false };
  }
}
