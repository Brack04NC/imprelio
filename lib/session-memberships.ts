import type { SupabaseClient } from '@supabase/supabase-js';
import type { Organization } from './domain';
import type { MemberProfile } from './member-profile';

export const sessionSubjectHeader = 'x-imprelio-session-subject';
export const profileColumns = 'profile_alias,profile_icon';
export const missingProfileColumns = (code?: string) => code === '42703' || code === 'PGRST204';
export type RequestedOrganization = string | string[] | null | undefined;

export function selectSessionOrganization(active: Organization[], requested: RequestedOrganization) {
  if (requested == null) return active[0];
  if (typeof requested !== 'string') return undefined;
  const id = requested.toLowerCase();
  return active.find(organization => organization.id === id);
}

const subjectFormat = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const withBranding = 'role,organizations!inner(id,name,organization_branding(sidebar_name,has_logo:imprelio_has_sidebar_logo,updated_at))';
const legacyBranding = withBranding.replace('has_logo:imprelio_has_sidebar_logo', 'sidebar_logo');
const currentColumns = profileColumns + ',' + withBranding;

export function sessionRequestHeaders(incoming: Headers, verifiedSubject?: string) {
  const forwarded = new Headers(incoming);
  forwarded.delete(sessionSubjectHeader);
  if (verifiedSubject && subjectFormat.test(verifiedSubject)) forwarded.set(sessionSubjectHeader, verifiedSubject);
  return forwarded;
}

type MemberRow = Partial<MemberProfile> & {
  role: Organization['role'];
  organizations: { id: string; name: string; organization_branding?: unknown };
};

export async function readSessionMemberships(db: SupabaseClient, hint: string | null, claim: boolean, checkAuthService: boolean) {
  const memberships = (userId: string, columns: string) => db.from('organization_members').select(columns)
    .eq('user_id', userId).eq('active', true).order('organization_id')
    .overrideTypes<MemberRow[], { merge: false }>();
  const pending = !claim && hint && subjectFormat.test(hint) ? Promise.resolve(memberships(hint, currentColumns)) : null;
  // Authentication can finish after PostgREST, or return no user. Only surface the
  // speculative read (including its error) after getUser confirms the same account.
  void pending?.catch(() => {});
  const { data: { user }, error: authError } = await db.auth.getUser();
  if (checkAuthService && authError && (!authError.status || authError.status === 429 || authError.status >= 500)
    && authError.name !== 'AuthSessionMissingError') throw authError;
  if (!user) return { user, members: [] };
  if (claim) {
    const { error } = await db.rpc('claim_imprelio_invitations');
    if (error) throw error;
  }
  let { data, error } = await (pending && hint === user.id ? pending : memberships(user.id, currentColumns));
  if (missingProfileColumns(error?.code)) {
    if (error?.message?.includes('imprelio_has_sidebar_logo')) {
      ({ data, error } = await memberships(user.id, profileColumns + ',' + legacyBranding));
      if (missingProfileColumns(error?.code)) ({ data, error } = await memberships(user.id, legacyBranding));
    } else {
      ({ data, error } = await memberships(user.id, withBranding));
      if (missingProfileColumns(error?.code)) ({ data, error } = await memberships(user.id, legacyBranding));
    }
  }
  if (['PGRST200', 'PGRST205', '42P01'].includes(error?.code ?? '')) {
    ({ data, error } = await memberships(user.id, 'role, organizations!inner(id,name)'));
  }
  if (error) throw error;
  return { user, members: data ?? [] };
}
