import { randomBytes } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';

// Run from a trusted admin terminal. The app claims the pending invitation
// on password sign-in, after Supabase confirms the user's identity.
async function main() {
  const [emailInput = '', organization, ...extra] = process.argv.slice(2);
  const email = emailInput.trim().toLowerCase();
  if (extra.length || !z.email().safeParse(email).success || !z.uuid().safeParse(organization).success)
    throw new Error('Uso: node --env-file=.env.local scripts/crea-coordinatore.mjs EMAIL UUID_AZIENDA');
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Error('Configura NEXT_PUBLIC_SUPABASE_URL e SUPABASE_SECRET_KEY.');
  if (!process.stdout.isTTY) throw new Error('Esegui in un terminale interattivo: la password di un nuovo account viene mostrata una sola volta.');

  const db = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
  const company = await db.from('organizations').select('id,name').eq('id', organization).single();
  if (company.error) throw new Error('Verifica UUID azienda, progetto e permessi della chiave server.');
  const member = await db.from('organization_members').select('active,role')
    .eq('organization_id', organization).eq('email', email).maybeSingle();
  if (member.error) throw member.error;
  if (member.data) {
    if (!member.data.active) throw new Error('Accesso disattivato. Puoi riattivarlo da Gestione accessi.');
    console.log(`Accesso già attivo per ${email} in ${company.data.name} (ruolo: ${member.data.role}).`);
    return;
  }

  const password = randomBytes(24).toString('base64url') + 'aA1!';
  const { error } = await db.auth.admin.createUser({ email, password, email_confirm: true });
  if (error && !['email_exists', 'user_already_exists'].includes(error.code)) throw error;
  if (!error) console.log(`Nuovo account ${email}. Conserva la password: ${password}`);
  else console.log('Account Supabase già presente. Usa la sua password attuale.');

  const invitation = await db.from('invitations').upsert({ organization_id: organization, email },
    { onConflict: 'organization_id,email', ignoreDuplicates: true });
  if (invitation.error) throw new Error(`Account presente, associazione aziendale non completata. Verifica i permessi e ripeti il comando. ${invitation.error.message}`);
  console.log(`Accesso predisposto per ${company.data.name}. Il primo login attiva il ruolo coordinatore.`);
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
