import 'server-only';
import { attendanceDayPageSize } from './attendance';
import { performanceEnabled } from './performance-rollout';
import type { database } from './backend';
import type { AttendanceAction, AttendanceBatch, AttendanceDayCount, AttendanceEntry, AttendancePerson } from './attendance';

type Database = Awaited<ReturnType<typeof database>>;
const pageSize = 500;
const columns = 'id,person_id,work_date,kind,start_time,end_time,workplace,site_id,updated_at';

function normalize({ id, person_id, work_date, kind, start_time, end_time, workplace, site_id, updated_at }: AttendanceEntry): AttendanceEntry {
  return {
    id, person_id, work_date, kind, start_time: start_time?.slice(0, 5) ?? null, end_time: end_time?.slice(0, 5) ?? null,
    workplace, site_id, updated_at,
  };
}

export function isAttendanceMigrationMissing(error: unknown) {
  const code = (error as { code?: string } | null)?.code;
  return code === '42P01' || code === '42883' || code === 'PGRST202' || code === 'PGRST205';
}

export async function readAttendance(db: Database, organization: string, from: string, to: string, site?: string, person?: string, place?: string) {
  const entries: AttendanceEntry[] = [];
  for (let offset = 0; ; offset += pageSize) {
    const query = db.from('attendance_entries').select(columns).eq('organization_id', organization)
      .gte('work_date', from).lte('work_date', to).order('work_date').order('id').range(offset, offset + pageSize - 1);
    if (site) query.eq('site_id', site);
    if (person) query.eq('person_id', person);
    if (place) query.eq('kind', 'work').eq('workplace', place);
    const { data, error } = await query;
    if (error) throw error;
    entries.push(...(data as AttendanceEntry[]).map(normalize));
    if (data.length < pageSize) return entries;
  }
}

export async function readAttendanceDayPage(db: Database, org: string, day: string, after?: string) {
  const query = db.from('attendance_entries').select(columns).eq('organization_id', org).eq('work_date', day)
    .order('id').limit(attendanceDayPageSize);
  if (after) query.gt('id', after);
  const { data, error } = await query;
  if (error) throw error;
  return (data as AttendanceEntry[]).map(normalize);
}

export async function readAttendanceCalendar(db: Database, org: string, from: string, to: string, day: string, person: string) {
  if (!performanceEnabled('presenze', org)) return { entries: await readAttendance(db, org, from, to), counts: null };
  if (person) return { entries: await readAttendance(db, org, from, to, undefined, person), counts: null };
  const [counts, entries] = await Promise.all([
    db.rpc('imprelio_attendance_month_counts', { org, date_from: from, date_to: to }),
    readAttendanceDayPage(db, org, day),
  ]);
  if (counts.error) {
    if (isAttendanceMigrationMissing(counts.error)) return { entries: await readAttendance(db, org, from, to), counts: null };
    throw counts.error;
  }
  return { entries, counts: counts.data as AttendanceDayCount[] };
}

export async function readAttendancePeople(db: Database, organization: string): Promise<AttendancePerson[]> {
  const people: AttendancePerson[] = [];
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await db.from('operation_records').select('id,title,kind,archived,updated_at')
      .eq('organization_id', organization).in('kind', ['employee', 'worker'])
      .order('title').order('id').range(offset, offset + pageSize - 1);
    if (error) throw error;
    for (const record of data) {
      if (record.kind === 'employee' || record.kind === 'worker') {
        people.push({ id: record.id, name: record.title, kind: record.kind, archived: record.archived,
          archived_at: record.archived ? record.updated_at : undefined });
      }
    }
    if (data.length < pageSize) return people;
  }
}

export async function writeAttendance(db: Database, organization: string, action: AttendanceAction) {
  const { data, error } = await db.rpc('imprelio_attendance_write', { org: organization, payload: action });
  if (error) throw error;
  return data ? normalize(data as AttendanceEntry) : null;
}

export async function createAttendanceBatch(db: Database, organization: string, batch: AttendanceBatch): Promise<AttendanceEntry[]> {
  const { data, error } = await db.rpc('imprelio_attendance_create_batch', { org: organization, payload: batch.entries });
  if (error) throw error;
  if (!Array.isArray(data) || data.length !== batch.entries.length) throw new Error('Risposta incompleta dal registro presenze.');
  return (data as AttendanceEntry[]).map(normalize);
}
