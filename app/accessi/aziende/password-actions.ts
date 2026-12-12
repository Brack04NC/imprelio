'use server';

import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { authRedirect, database, demoMode } from '@/lib/backend';
import { createDemoPasswordToken } from '@/lib/demo-password-link';
import { readPlatformDemoPasswordTargets } from '@/lib/platform-overview-backend';

export async function prepareDemoPasswordLink(companyId: string, userId: string): Promise<{ link: string } | { error: string }> {
  const unavailable = { error: 'Accesso non disponibile per questo profilo demo.' };
  if (demoMode || !z.uuid().safeParse(companyId).success || !z.uuid().safeParse(userId).success) return unavailable;
  try {
    const session = await database();
    // The RPC runs with the operator's session and verifies the platform delegation and target memberships.
    const targets = await readPlatformDemoPasswordTargets(session, companyId);
    if (!targets) return { error: 'Applica la migrazione 085 per preparare gli accessi demo.' };
    const target = targets.find(member => member.user_id === userId);
    if (!target) return unavailable;

    const secret = process.env.SUPABASE_SECRET_KEY;
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    if (!url || !secret || secret.length < 32) return { error: 'Verifica la configurazione Supabase del server.' };
    const link = new URL('/auth/accesso-demo', authRedirect());
    if (link.protocol !== 'https:' && !(link.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(link.hostname))) {
      return { error: 'Configura un indirizzo HTTPS per Imprelio.' };
    }

    const service = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
    const { data, error } = await service.auth.admin.generateLink({ type: 'recovery', email: target.email });
    if (error?.status === 429) return { error: 'Sono stati richiesti più link in poco tempo. Attendi un minuto e riprova.' };
    if (error || data.user.id !== target.user_id || data.user.email?.toLowerCase() !== target.email.toLowerCase()
      || data.properties.verification_type !== 'recovery') return unavailable;
    const token = createDemoPasswordToken({
      companyId, userId: target.user_id, email: target.email.toLowerCase(), hash: data.properties.hashed_token,
    }, secret);
    link.hash = new URLSearchParams({ token }).toString();
    return { link: link.href };
  } catch {
    return { error: 'Impossibile preparare il link. Verifica gli accessi e riprova.' };
  }
}
