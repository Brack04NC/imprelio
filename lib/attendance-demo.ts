import { z } from 'zod';
import { plusDays } from './domain.ts';
import { demoSiteOptions, localOperations, operationSamples } from './operations-demo.ts';
import { attendanceEntrySchema, attendanceMonthRange, attendanceOverlapError, attendanceOverlaps, attendancePersonAvailable, validateAttendanceAction, validateAttendanceBatch,
  type AttendanceAction, type AttendanceBatch, type AttendanceEntry, type AttendancePerson, type AttendanceSave } from './attendance.ts';

export const attendanceKey = 'imprelio-attendance-v1';
const stored = z.array(attendanceEntrySchema);

function peopleFrom(records: ReturnType<typeof operationSamples>): AttendancePerson[] {
  return records.flatMap(record => record.kind === 'employee' || record.kind === 'worker'
    ? [{ id: record.id, name: record.title, kind: record.kind, archived: record.archived,
      archived_at: record.archived ? record.updated_at : undefined }] : [])
    .sort((first, second) => first.name.localeCompare(second.name, 'it'));
}

export function attendancePeopleSamples(today: string) {
  return peopleFrom(operationSamples(today));
}

export function localAttendancePeople(today: string) {
  return peopleFrom(localOperations(today, 'personale'));
}

function samples(today: string): AttendanceEntry[] {
  const data = operationSamples(today);
  const worker = data.find(record => record.kind === 'worker');
  const employee = data.find(record => record.kind === 'employee');
  if (!worker?.site_id || !employee) return [];
  const updated_at = today + 'T08:00:00Z';
  const sample = (i: number, values: Omit<AttendanceEntry, 'id' | 'updated_at'>) => ({
    ...values, updated_at, id: 'e860b069-84dd-4b3e-92b7-' + String(i).padStart(12, '0'),
  });
  return [
    sample(1, { person_id: worker.id, work_date: today, kind: 'work', start_time: '08:00', end_time: '12:00', workplace: 'site', site_id: worker.site_id }),
    sample(2, { person_id: worker.id, work_date: today, kind: 'work', start_time: '13:00', end_time: '16:00', workplace: 'warehouse', site_id: null }),
    sample(3, { person_id: employee.id, work_date: today, kind: 'work', start_time: '09:00', end_time: '13:00', workplace: 'office', site_id: null }),
    sample(4, { person_id: employee.id, work_date: today, kind: 'leave', start_time: '14:00', end_time: '16:00', workplace: null, site_id: null }),
    sample(5, { person_id: worker.id, work_date: plusDays(today, -1), kind: 'vacation', start_time: null, end_time: null, workplace: null, site_id: null }),
  ];
}

function readLocal(today: string) {
  const source = localStorage.getItem(attendanceKey);
  if (source === null) return samples(today);
  try {
    const result = stored.safeParse(JSON.parse(source));
    if (result.success) return result.data;
  } catch { /* Leave the stored value intact if it cannot be read. */ }
  throw new Error('Impossibile leggere le presenze della demo.');
}

function withinRange(entries: AttendanceEntry[], from: string, to: string) {
  return entries.filter(entry => from <= entry.work_date && entry.work_date <= to);
}

export function attendanceSamples(today: string, month: string) {
  const { from, to } = attendanceMonthRange(month);
  return withinRange(samples(today), from, to);
}

export function localAttendanceRange(today: string, from: string, to: string) {
  return withinRange(readLocal(today), from, to);
}

export function localAttendance(today: string, month: string) {
  const { from, to } = attendanceMonthRange(month);
  return localAttendanceRange(today, from, to);
}

function requireLocalSite(siteId: string | null, sites: ReadonlySet<string>) {
  if (siteId && !sites.has(siteId)) throw new Error('Il cantiere non è disponibile.');
}

function localEntry({ id, person_id, work_date, kind, start_time, end_time, workplace, site_id }: AttendanceSave, updated_at: string): AttendanceEntry {
  return { id, person_id, work_date, kind, start_time, end_time, workplace, site_id, updated_at };
}

export function writeLocalAttendance(today: string, input: AttendanceAction) {
  const action = validateAttendanceAction(input);
  const entries = readLocal(today);
  const previous = entries.find(entry => entry.id === action.id);
  const people = localAttendancePeople(today);
  const priorPerson = previous && people.find(person => person.id === previous.person_id);
  if (previous && (!priorPerson || (priorPerson.archived && action.action === 'save' && action.person_id !== priorPerson.id))) {
    throw new Error('La persona della registrazione non è più disponibile.');
  }
  if (action.expected_updated_at && (previous || action.action === 'save') && previous?.updated_at !== action.expected_updated_at) {
    throw new Error('La registrazione è cambiata. Aggiorna il calendario e verifica i dati.');
  }
  const remaining = entries.filter(entry => entry.id !== action.id);
  if (action.action === 'remove') {
    if (previous) localStorage.setItem(attendanceKey, JSON.stringify(remaining));
    return null;
  }
  if (!people.some(person => person.id === action.person_id && attendancePersonAvailable(person, action.work_date, action.end_time)))
    throw new Error('La persona selezionata non è disponibile per questa fascia.');
  requireLocalSite(action.site_id, new Set(demoSiteOptions(today, true).map(site => site.id)));
  if (remaining.some(entry => attendanceOverlaps(action, entry))) throw new Error(attendanceOverlapError);
  const saved = localEntry(action, new Date().toISOString());
  localStorage.setItem(attendanceKey, JSON.stringify([...remaining, saved]));
  return saved;
}

export function writeLocalAttendanceBatch(today: string, input: AttendanceBatch): AttendanceEntry[] {
  const batch = validateAttendanceBatch(input);
  const entries = readLocal(today);
  const byId = new Map(entries.map(entry => [entry.id, entry]));
  const people = new Map(localAttendancePeople(today).map(person => [person.id, person]));
  const sites = new Set(demoSiteOptions(today, true).map(site => site.id));
  const now = new Date().toISOString();
  const added: AttendanceEntry[] = [];
  const saved = batch.entries.map(action => {
    const person = people.get(action.person_id);
    if (!person || !attendancePersonAvailable(person, action.work_date, action.end_time))
      throw new Error('Una delle persone selezionate non è disponibile per la fascia.');
    requireLocalSite(action.site_id, sites);
    const previous = byId.get(action.id);
    if (previous) {
      const retry = localEntry(action, previous.updated_at);
      if ((Object.keys(retry) as (keyof AttendanceEntry)[]).every(key => retry[key] === previous[key])) return previous;
      throw new Error('Una delle registrazioni è già stata salvata con dati diversi. Controlla il calendario prima di riprovare.');
    }
    if (entries.some(entry => attendanceOverlaps(action, entry)))
      throw new Error(`${person.name} ha già una registrazione che si sovrappone alla fascia scelta.`);
    const entry = localEntry(action, now);
    added.push(entry);
    return entry;
  });
  if (added.length) localStorage.setItem(attendanceKey, JSON.stringify([...entries, ...added]));
  return saved;
}
