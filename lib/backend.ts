import 'server-only';
import { createServerClient } from '@supabase/ssr';
import { createClient, type User } from '@supabase/supabase-js';
import { after } from 'next/server';
import { notFound } from 'next/navigation';
import { measureSupabase } from './performance-upstream';
import { cookies, headers } from 'next/headers';
import { demoIdentity } from './demo';
import type { Access, Action, Client, Identity, Organization, Workspace, WorkspaceInput } from './domain';
import { memberProfileSchema } from './member-profile';
import { performanceEnabled } from './performance-rollout';
import { canAccessSection } from './organization-roles';
import { brandingSummary } from './organization-branding';
import { missingProfileColumns, profileColumns, readSessionMemberships, selectSessionOrganization, sessionSubjectHeader, type RequestedOrganization } from './session-memberships';

export const demoMode = !process.env.NEXT_PUBLIC_SUPABASE_URL && !process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY && !process.env.SUPABASE_SECRET_KEY;

export async function database(measuredFetch?: typeof fetch) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new Error('Configurazione Supabase incompleta');
  const jar = await cookies();
  return createServerClient(url, key, {
    cookieOptions: { httpOnly: true, secure: process.env.NODE_ENV === 'production' },
    ...(measuredFetch ? { global: { fetch: measuredFetch } } : {}),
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

export async function session(requested: RequestedOrganization = null, claim = false, checkAuthService = false) {
  if (demoMode) {
    const org = selectSessionOrganization(demoIdentity.orgs, requested);
    const identity = org ? { ...demoIdentity, org, performancePilot: performanceEnabled('misure', org.id, true) } : null;
    return { identity, db: null, signedIn: true };
  }
  const requestHeaders = await headers();
  const route = requestHeaders.get('x-imprelio-performance-route');
  const measure = route && process.env.IMPRELIO_PERFORMANCE_ROLLOUT?.includes('misure@') ? measureSupabase() : null;
  const db = await database(measure?.fetch);
  const hint = claim ? null : requestHeaders.get(sessionSubjectHeader);
  const { user, members } = await readSessionMemberships(db, hint, claim, checkAuthService);
  if (!user) return { identity: null, db, signedIn: false };
  const orgs: Organization[] = members.map(({ organizations, role }) => ({ id: organizations.id, name: organizations.name, role }));
  const org = selectSessionOrganization(orgs, requested);
  const email = user.email ?? '';
  const membership = members.find(member => member.organizations.id === org?.id);
  const branding = org && brandingSummary(org.id, membership?.organizations.organization_branding);
  const profile = memberProfileSchema.safeParse(membership);
  const identity: Identity | null = org ? { email, name: email.split('@')[0], accountId: user.id,
    org: branding ? { ...org, branding } : org, orgs, demo: false, performancePilot: performanceEnabled('misure', org.id),
    ...(profile.success ? { profile: profile.data } : {}) } : null;
  if (measure && identity?.performancePilot) {
    const source = requestHeaders.get('x-imprelio-performance-api') ? 'api'
      : requestHeaders.get('rsc') === '1' ? 'rsc' : 'direct';
    after(() => {
      const samples = Object.entries(measure.samples()).map(([name, value]) => ({ route, source, name, value, device: 'server', display: 'server' }));
      console.info(JSON.stringify({ event: 'imprelio.performance', samples }));
    });
  }
  return { identity, db, signedIn: true };
}

export async function pageSession(requested: RequestedOrganization, section?: string) {
  const current = await session(requested);
  if (current.signedIn && requested != null && !current.identity) notFound();
  if (section && current.identity && !canAccessSection(current.identity.org.role, section)) notFound();
  return current;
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
  let useOptions = true;
  for (let offset = 0; ; offset += pageSize) {
    const legacy = () => db.from('clients').select('id,name')
      .eq('organization_id', org).order('name').order('id').range(offset, offset + pageSize - 1);
    let result = useOptions
      ? await db.rpc('imprelio_client_options', { org }).order('name').order('id').range(offset, offset + pageSize - 1)
      : await legacy();
    if (offset === 0 && result.error && ['PGRST202', '42883'].includes(result.error.code)) {
      useOptions = false;
      result = await legacy();
    }
    if (result.error) throw result.error;
    clients.push(...result.data);
    if (result.data.length < pageSize) return clients;
  }
}

export async function readAccess(db: Database, org: string): Promise<Access> {
  const columns = 'user_id,email,role,active';
  const list = (selection: string) => db.from('organization_members').select(selection).eq('organization_id', org)
    .order('email').overrideTypes<Access['members'], { merge: false }>();
  const invitations = (selection: string) => db.from('invitations').select(selection).eq('organization_id', org)
    .order('created_at', { ascending: false }).overrideTypes<Access['invitations'], { merge: false }>();
  const roles = 'all_sites,site_ids';
  const invitationColumns = 'email,created_at,role,' + roles;
  const [currentMembers, currentInvitations] = await Promise.all([
    list(columns + ',' + profileColumns + ',' + roles),
    invitations(invitationColumns + ',expires_at'),
  ]);
  const invitationExpiryAvailable = !currentInvitations.error;
  const invitationsWithRoles = missingProfileColumns(currentInvitations.error?.code)
    ? await invitations(invitationColumns) : currentInvitations;
  const rolesAvailable = !missingProfileColumns(invitationsWithRoles.error?.code);
  const [members, invites] = await Promise.all([
    missingProfileColumns(currentMembers.error?.code)
      ? list(columns + ',' + profileColumns).then(ret => missingProfileColumns(ret.error?.code) ? list(columns) : ret)
      : currentMembers,
    rolesAvailable ? invitationsWithRoles : invitations('email,created_at'),
  ]);
  if (members.error || invites.error) throw members.error ?? invites.error;
  return { members: members.data, invitations: invites.data, rolesAvailable, invitationExpiryAvailable };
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
  if (action.action === 'cancelInvitation') {
    if (org.role !== 'admin') return 'Solo un amministratore può annullare gli inviti.';
    const { error } = await db.rpc('imprelio_cancel_invitation', { org: org.id, candidate: action.email });
    if (!error) return null;
    if (['42883', 'PGRST202'].includes(error.code)) return 'Applica la migrazione 078 in Supabase per annullare gli inviti.';
    if (error.code === '42501') return 'Solo un amministratore può annullare gli inviti.';
    return 'Impossibile annullare l’invito. Riprova.';
  }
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
  if (action.action === 'job') {
    const resources = Boolean(action.equipment_ids || action.vehicle_ids);
    const hours = Boolean(action.end_time || action.assignee_ids?.length);
    if (resources || hours) {
      const { error } = await db.from('interventions').select(resources ? 'end_time,assignee_ids,equipment_ids,vehicle_ids' : 'end_time,assignee_ids')
        .eq('organization_id', org.id).limit(0);
      if (error) return ['42703', 'PGRST204'].includes(error.code)
        ? resources ? 'Per salvare le dotazioni dell’intervento applica la migrazione 065 in Supabase.'
          : 'Per salvare gli orari e i nominativi applica la migrazione 056 in Supabase.'
        : 'Impossibile verificare i dati dell’intervento. Riprova.';
    }
  }
  const manage = action.action === 'invite' || action.action === 'member' || action.action === 'memberRole';
  const args = { org: org.id, payload: action };
  const mutation = await db.rpc(manage ? 'imprelio_manage_membership' : 'imprelio_write', args);
  let error = mutation.error;
  if (manage && error && ['42883', 'PGRST202'].includes(error.code)) {
    if (action.action === 'memberRole' || (action.action === 'invite' && action.role && action.role !== 'coordinator')) {
      return 'Aggiorna il database con la migrazione 058 per assegnare i ruoli operativi.';
    }
    ({ error } = await db.rpc('imprelio_write', args));
  }
  if (error) {
    if (action.action === 'job' && ['P0420', 'PZ068'].includes(error.code)) throw error;
    if (action.action === 'job' && error.code === '23P01' && error.message.startsWith('Veicolo in manutenzione')) return error.message;
    if (action.action === 'job' && error.code === '22023') return 'Controlla orari e nominativi dell’intervento.';
    if (error.code === '23505' && action.action === 'invite') return 'Questa persona ha già accesso all’azienda.';
    if (error.code === 'P0002' || error.code === '23503') return 'Il dato collegato non è più disponibile.';
    if (manage && error.code === '22023') return error.message;
    if (error.code === '42501') return 'Operazione riservata al profilo abilitato.';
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
