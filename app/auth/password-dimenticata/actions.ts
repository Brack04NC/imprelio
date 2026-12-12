'use server';

import { createClient } from '@supabase/supabase-js';
import { after } from 'next/server';
import { z } from 'zod';

export type RecoveryRequestState = { status: 'ready' | 'sent' | 'invalid' | 'unavailable' };

const recoveryEmail = z.string().trim().toLowerCase().pipe(z.email().max(254));

export async function requestPasswordReset(_previous: RecoveryRequestState, form: FormData): Promise<RecoveryRequestState> {
  const parsed = recoveryEmail.safeParse(form instanceof FormData ? form.get('email') : null);
  if (!parsed.success) return { status: 'invalid' };
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return { status: 'unavailable' };

  const email = parsed.data;
  // Return the same response before consulting Auth for any submitted address.
  after(async () => {
    if (email.endsWith('.local')) return;
    try {
      const { auth } = createClient(url, key, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      });
      const { error } = await auth.resetPasswordForEmail(email);
      if (error && (error.status == null || error.status >= 500)) {
        console.warn('Invio del recupero password temporaneamente non disponibile.');
      }
    } catch {
      console.warn('Invio del recupero password temporaneamente non disponibile.');
    }
  });
  return { status: 'sent' };
}
