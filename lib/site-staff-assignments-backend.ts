import 'server-only';
import type { database } from './backend';
import { siteStaffAssignee, siteStaffAssignmentSchema, type SiteStaffAssignment, type SiteStaffAssignmentAction, type SiteStaffAssignee, type SiteStaffData } from './site-staff-assignments';

type Database = Awaited<ReturnType<typeof database>>;
const pageSize = 500;

async function readAssignments(db: Database, org: string, site: string) {
  const assignments: SiteStaffAssignment[] = [];
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await db.from('site_staff_assignments')
      .select('id,site_id,assignee_id,periods,updated_at')
      .eq('organization_id', org).eq('site_id', site).order('id').range(offset, offset + pageSize - 1);
    if (error) throw error;
    assignments.push(...siteStaffAssignmentSchema.array().parse(data));
    if (data.length < pageSize) return assignments;
  }
}

async function readAssignees(db: Database, org: string, site: string) {
  const page = await db.rpc('imprelio_assignment_subjects', { org, site }).order('title').order('id').range(0, pageSize - 1);
  if (!page.error) {
    type Row = Parameters<typeof siteStaffAssignee>[0];
    const records = (page.data as Row[]).map(siteStaffAssignee).filter((row): row is SiteStaffAssignee => row !== null);
    for (let offset = pageSize; records.length === offset; offset += pageSize) {
      const next = await db.rpc('imprelio_assignment_subjects', { org, site }).order('title').order('id').range(offset, offset + pageSize - 1);
      if (next.error) throw next.error;
      records.push(...(next.data as Row[]).map(siteStaffAssignee).filter((row): row is SiteStaffAssignee => row !== null));
    }
    return records;
  }
  if (!['PGRST202', '42883'].includes(page.error.code)) throw page.error;
  const assignees: SiteStaffAssignee[] = [];
  const columns = 'id,title,kind,archived,role:fields->>role,qualification:fields->>qualification,specialty:fields->>specialty,team_type:fields->>team_type';
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await db.from('operation_records').select(columns)
      .eq('organization_id', org).in('kind', ['employee', 'worker', 'crew'])
      .order('title').order('id').range(offset, offset + pageSize - 1);
    if (error) throw error;
    for (const row of data) {
      const fields = { role: row.role ?? '', qualification: row.qualification ?? '', specialty: row.specialty ?? '', team_type: row.team_type ?? '' };
      const subject = siteStaffAssignee({ id: row.id, title: row.title, kind: row.kind, archived: row.archived, fields });
      if (subject) assignees.push(subject);
    }
    if (data.length < pageSize) return assignees;
  }
}

export async function readSiteStaffAssignments(db: Database, org: string, site: string): Promise<SiteStaffData> {
  const { data, error } = await db.from('sites').select('id').eq('organization_id', org).eq('id', site).maybeSingle();
  if (error) throw error;
  if (!data) throw Object.assign(new Error('Cantiere non disponibile.'), { code: 'P0002' });
  const [assignments, assignees] = await Promise.all([readAssignments(db, org, site), readAssignees(db, org, site)]);
  return { assignments, assignees };
}

export async function writeSiteStaffAssignment(db: Database, org: string, action: SiteStaffAssignmentAction) {
  const parameters = { org, payload: action };
  let { data, error } = await db.rpc('imprelio_site_staff_assignment_write_v3', parameters);
  if (error?.code === 'PGRST202' || error?.code === '42883') {
    if (action.action === 'save' && action.periods.some((period, index, periods) =>
      index > 0 && periods[index - 1].end_date >= period.start_date)) {
      throw Object.assign(new Error('Per salvare più fasce nello stesso giorno serve la migrazione 053.'), { code: 'staff_slots_migration_missing' });
    }
    ({ data, error } = await db.rpc('imprelio_site_staff_assignment_write_v2', parameters));
  }
  if (error?.code === 'PGRST202' || error?.code === '42883') {
    if (action.action === 'save' && (action.periods.length > 50 || action.periods.some(period => period.start_time)))
      throw Object.assign(new Error('Per questo piano del personale serve la migrazione 050.'), { code: 'staff_hours_migration_missing' });
    ({ data, error } = await db.rpc('imprelio_site_staff_assignment_write', parameters));
  }
  if (error) throw error;
  return action.action === 'remove' ? null : siteStaffAssignmentSchema.parse(data);
}
