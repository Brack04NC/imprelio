'use server';

import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { database } from '@/lib/backend';

type RecoveryDispatch = { status: 'accepted' } | { status: 'error'; message: string };
const recoveryTarget = z.object({ org: z.uuid(), member: z.uuid() });
const recoveryEmail = z.email().max(254);

export async function sendMemberPasswordRecovery(org: string, member: string): Promise<RecoveryDispatch> {
  const unavailable = { status: 'error', message: 'Il recupero password non è disponibile per questo profilo.' } as const;
  const failure = { status: 'error', message: 'Impossibile inviare il recupero password. Riprova tra poco.' } as const;
  const target = recoveryTarget.safeParse({ org, member });
  if (!target.success) return unavailable;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return unavailable;

  try {
    const db = await database();
    const { data, error } = await db.rpc('imprelio_member_password_recovery_email', target.data);
    if (error?.code === 'PGRST202' || error?.code === '42883') {
      return { status: 'error', message: 'Applica la migrazione 086 per inviare il recupero password da Gestione accessi.' };
    }
    if (error?.code === '42501') return unavailable;
    if (error) return failure;
    const email = recoveryEmail.safeParse(data);
    if (!email.success || email.data.toLowerCase().endsWith('.local')) return unavailable;

    // Keep the recovery flow independent of the administrator's session.
    const { auth } = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const result = await auth.resetPasswordForEmail(email.data);
    if (result.error?.status === 429 || result.error?.code === 'over_email_send_rate_limit' ||
      result.error?.code === 'over_request_rate_limit') {
      return { status: 'error', message: 'Limite di invio raggiunto. Attendi prima di richiedere un altro link.' };
    }
    if (result.error) return failure;
    return { status: 'accepted' };
  } catch {
    return failure;
  }
}
