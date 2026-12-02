import 'server-only';
import type { database } from './backend';
import { crewProfile, type CrewMembership, type CrewMembershipAction } from './crew-memberships';
import type { OperationRecord } from './operation-types';

type Database = Awaited<ReturnType<typeof database>>;
const pageSize = 500;
const columns = 'id,crew_id,person_id,start_date,end_date,updated_at';

export function isCrewMembershipsMigrationMissing(error: unknown) {
  const code = (error as { code?: string } | null)?.code;
  return code === '42P01' || code === '42883' || code === 'PGRST202' || code === 'PGRST205';
}

export async function readCrewProfile(db: Database, org: string, crewId: string) {
  const { data, error } = await db.from('operation_records').select('id,kind,title,fields,archived')
    .eq('organization_id', org).eq('id', crewId).eq('kind', 'crew').maybeSingle();
  if (error) throw error;
  return data ? crewProfile(data as Pick<OperationRecord, 'id' | 'title' | 'kind' | 'fields' | 'archived'>) : null;
}

export async function readCrewMemberships(db: Database, org: string, crewId: string): Promise<CrewMembership[]> {
  const entries: CrewMembership[] = [];
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await db.from('crew_memberships').select(columns).eq('organization_id', org).eq('crew_id', crewId)
      .order('start_date', { ascending: false }).order('id').range(offset, offset + pageSize - 1);
    if (error) throw error;
    entries.push(...data as CrewMembership[]);
    if (data.length < pageSize) return entries;
  }
}

export async function writeCrewMembership(db: Database, org: string, action: CrewMembershipAction): Promise<CrewMembership | null> {
  const { data, error } = await db.rpc('imprelio_crew_membership_write', { org, payload: action });
  if (error) throw error;
  return data as CrewMembership | null;
}
