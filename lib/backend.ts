import 'server-only';
import { createServerClient } from '@supabase/ssr';
import { createClient, type User } from '@supabase/supabase-js';
import { cookies } from 'next/headers';
import { demoIdentity } from './demo';
import type { Access, Action, Client, Identity, Organization, Workspace, WorkspaceInput } from './domain';
import { memberProfileSchema, type MemberProfile } from './member-profile';
import { organizationBrandingSchema } from './organization-branding';

export const demoMode = !process.env.NEXT_PUBLIC_SUPABASE_URL && !process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY && !process.env.SUPABASE_SECRET_KEY;

export async function database() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new Error('Configurazione Supabase incompleta');
  const jar = await cookies();
  return createServerClient(url, key, {
    cookies: {
      getAll: () => jar.getAll(),
      setAll: entries => {
        try {
          for (const { name, value, options } of entries) jar.set(name, value, options);
        } catch { /* The proxy persists refreshed cookies when rendering a page. */ }
      },
    },
  });
}

type Database = Awaited<ReturnType<typeof database>>;

const profileColumns = 'profile_alias,profile_icon';
const missingProfileColumns = (code?: string) => code === '42703' || code === 'PGRST204';

export async function session(preferred: string | null = null, claim = false, checkAuthService = false) {
  if (demoMode) return { identity: demoIdentity, db: null, signedIn: true };
  const db = await database();
  const { data: { user }, error: authError } = await db.auth.getUser();
  if (checkAuthService && authError && (!authError.status || authError.status === 429 || authError.status >= 500)
    && authError.name !== 'AuthSessionMissingError') throw authError;
  if (!user) return { identity: null, db, signedIn: false };
  if (claim) {
    const { error } = await db.rpc('claim_imprelio_invitations');
    if (error) throw error;
  }
  type MemberRow = Partial<MemberProfile> & {
    role: Organization['role'];
    organizations: { id: string; name: string; organization_branding?: unknown };
  };
  const memberships = (columns: string) => db.from('organization_members').select(columns)
    .eq('user_id', user.id).eq('active', true).order('organization_id')
    .overrideTypes<MemberRow[], { merge: false }>();
  const withBranding = 'role,organizations!inner(id,name,organization_branding(sidebar_name,sidebar_logo,updated_at))';
  let { data, error } = await memberships(profileColumns + ',' + withBranding);
  if (missingProfileColumns(error?.code)) {
    ({ data, error } = await memberships(withBranding));
  }
  if (['PGRST200', 'PGRST205', '42P01'].includes(error?.code ?? '')) {
    ({ data, error } = await memberships('role, organizations!inner(id,name)'));
  }
  if (error) throw error;
  const orgs: Organization[] = (data ?? []).map(({ organizations, role }) => ({ id: organizations.id, name: organizations.name, role }));
  const org = orgs.find(item => item.id === preferred) ?? orgs[0];
  const email = user.email ?? '';
  const membership = data?.find(member => member.organizations.id === org?.id);
  const branding = organizationBrandingSchema.safeParse(membership?.organizations.organization_branding);
  const profile = memberProfileSchema.safeParse(membership);
  const identity: Identity | null = org ? { email, name: email.split('@')[0], accountId: user.id,
    org: branding.success ? { ...org, branding: branding.data } : org, orgs, demo: false,
    ...(profile.success ? { profile: profile.data } : {}) } : null;
  return { identity, db, signedIn: true };
}

export async function readWorkspace(db: Database, org: string, filters: WorkspaceInput): Promise<Workspace> {
  const { data, error } = await db.rpc('imprelio_workspace', {
    org, needle: filters.q, state: filters.status, requested_page: filters.page, selected: filters.siteId,
  });
  if (error) throw error;
  return data as Workspace;
}

export async function readClientOptions(db: Database, org: string): Promise<Client[]> {
  const clients: Client[] = [];
  const pageSize = 500;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await db.from('clients').select('id,name')
      .eq('organization_id', org).order('name').order('id').range(offset, offset + pageSize - 1);
    if (error) throw error;
    clients.push(...data);
    if (data.length < pageSize) return clients;
  }
}

export async function readAccess(db: Database, org: string): Promise<Access> {
  const columns = 'user_id,email,role,active';
  const list = (selection: string) => db.from('organization_members').select(selection).eq('organization_id', org)
    .order('email').overrideTypes<Access['members'], { merge: false }>();
  const [currentMembers, invites] = await Promise.all([
    list(columns + ',' + profileColumns),
    db.from('invitations').select('email,created_at').eq('organization_id', org).order('created_at', { ascending: false }),
  ]);
  const members = missingProfileColumns(currentMembers.error?.code) ? await list(columns) : currentMembers;
  if (members.error || invites.error) throw members.error ?? invites.error;
  return { members: members.data, invitations: invites.data };
}

export function authRedirect() {
  const vercelHost = process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL;
  const siteUrl = process.env.IMPRELIO_SITE_URL || (vercelHost ? `https://${vercelHost}` : 'http://localhost:3000');
  const url = new URL('/auth/conferma', siteUrl);
  return url.href;
}

export function needsInvitationPassword(user: User) {
  return user.user_metadata.imprelio_password_pending === true;
}

export async function write(db: Database, org: Organization, action: Action) {
  if (action.action === 'memberProfile') {
    if (org.role !== 'admin') return 'Solo un amministratore può modificare i profili.';
    const { error } = await db.rpc('imprelio_save_member_profile', {
      org: org.id, member_id: action.id, profile_alias: action.profile_alias, profile_icon: action.profile_icon,
    });
    if (!error) return null;
    if (['42883', 'PGRST202'].includes(error.code)) return 'Applica la migrazione 032 in Supabase per modificare i profili.';
    if (error.code === 'P0002') return 'Il profilo non è più disponibile in questa azienda.';
    if (error.code === '42501') return 'Solo un amministratore può modificare i profili.';
    if (error.code === '22023' || error.code === '23514') return 'Controlla l’alias e l’icona del profilo.';
    return 'Impossibile salvare il profilo. Riprova.';
  }
  if (action.action === 'site' && action.region_code !== undefined) {
    const { error } = await db.from('sites').select('region_code').eq('organization_id', org.id).limit(0);
    if (error) return ['42703', 'PGRST204'].includes(error.code)
      ? 'Per salvare la regione del cantiere applica la migrazione 026 in Supabase.'
      : 'Impossibile verificare la regione del cantiere. Riprova.';
  }
  const { error } = await db.rpc('imprelio_write', { org: org.id, payload: action });
  if (error) {
    if (error.code === '23505' && action.action === 'invite') return 'Questa persona ha già accesso all’azienda.';
    if (error.code === 'P0002' || error.code === '23503') return 'Il dato collegato non è più disponibile.';
    return 'Salvataggio non riuscito. Riprova.';
  }
  if (action.action !== 'invite') return null;
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!secret) return 'Invito registrato. Configura l’invio email e riprova.';
  const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, secret, { auth: { persistSession: false, autoRefreshToken: false } });
  const result = await admin.auth.admin.inviteUserByEmail(action.email, {
    redirectTo: authRedirect(), data: { imprelio_password_pending: true },
  });
  if (result.error?.code === 'email_exists' || result.error?.code === 'user_already_exists') {
    const existing = await db.auth.signInWithOtp({
      email: action.email, options: { shouldCreateUser: false, emailRedirectTo: authRedirect() },
    });
    if (!existing.error) return null;
  }
  return result.error ? 'Invito registrato. L’email non è partita: riprova tra poco.' : null;
}
