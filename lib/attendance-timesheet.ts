import { z } from 'zod';
import { attendanceKindLabels, attendanceMinutes, attendanceMonthRange, attendancePlaceLabels, type AttendanceEntry, type AttendancePerson } from './attendance.ts';
import { attendanceReportPlace, buildAttendanceReport } from './attendance-report.ts';
import { calendarRange, calendarSelection, type CalendarView } from './calendar.ts';

export const timesheetPath = '/gestione/presenze/resoconto';
type Query = { periodo?: unknown; data?: unknown; persona?: unknown; luogo?: unknown };
export type TimesheetFilters = { period: CalendarView; date: string; person: string; place: string };
type Site = { id: string; name: string };
const uuid = z.uuid();

export function timesheetFilters(query: Query, today: string): TimesheetFilters {
  const { view, date } = calendarSelection(query.periodo, query.data, today) ?? calendarSelection('mese', query.data, today)!;
  const person = uuid.safeParse(query.persona);
  let place = '';
  if (query.luogo === 'site' || query.luogo === 'office' || query.luogo === 'warehouse') place = query.luogo;
  else if (typeof query.luogo === 'string' && query.luogo.startsWith('site:')) {
    const site = uuid.safeParse(query.luogo.slice(5));
    if (site.success) place = 'site:' + site.data.toLowerCase();
  }
  return { period: view, date, person: person.success ? person.data.toLowerCase() : '', place };
}

export function timesheetRange({ period, date }: TimesheetFilters) {
  if (period === 'mese') return attendanceMonthRange(date.slice(0, 7));
  const { from, to } = calendarRange({ view: period, date });
  return { from, to };
}

export function timesheetHref(filters: TimesheetFilters) {
  const params = new URLSearchParams({ periodo: filters.period, data: filters.date });
  if (filters.person) params.set('persona', filters.person);
  if (filters.place) params.set('luogo', filters.place);
  return timesheetPath + '?' + params;
}

export function timesheetPlaceName(place: string, sites: Site[]) {
  if (place.startsWith('site:')) return sites.find(site => site.id === place.slice(5))?.name || 'Cantiere non disponibile';
  if (place === 'site') return 'Tutti i cantieri';
  if (place === 'warehouse' || place === 'office') return attendancePlaceLabels[place];
  return 'Tutti i luoghi';
}

type TimesheetRow = { id: string; date: string; kind: AttendanceEntry['kind']; from: string | null; to: string | null; minutes: number | null; place: string };

export function buildTimesheet(entries: AttendanceEntry[], people: AttendancePerson[], sites: Site[], filters: TimesheetFilters) {
  const { from, to } = timesheetRange(filters);
  const siteId = filters.place.startsWith('site:') ? filters.place.slice(5) : '';
  const selected = [...new Map(entries.map(entry => [entry.id, entry])).values()].filter(entry =>
    entry.work_date >= from && entry.work_date <= to && (!filters.person || entry.person_id === filters.person)
    && (!filters.place || (entry.kind === 'work' && (siteId ? entry.workplace === 'site' && entry.site_id === siteId : entry.workplace === filters.place))));
  selected.sort((a, b) => a.work_date.localeCompare(b.work_date) || (a.start_time ?? '').localeCompare(b.start_time ?? '') || a.id.localeCompare(b.id));
  const report = buildAttendanceReport({ entries: selected, people }, { from, to, site: siteId }, sites);
  const siteNames = new Map(sites.map(site => [site.id, site.name]));
  const byPerson = new Map<string, TimesheetRow[]>();
  for (const entry of selected) {
    const minutes = attendanceMinutes(entry);
    if (minutes === null && (entry.kind === 'work' || entry.start_time !== null || entry.end_time !== null)) continue;
    const rows = byPerson.get(entry.person_id) ?? [];
    rows.push({ id: entry.id, date: entry.work_date, kind: entry.kind, from: entry.start_time, to: entry.end_time,
      minutes, place: entry.kind === 'work' ? attendanceReportPlace(entry, siteNames).label : '' });
    byPerson.set(entry.person_id, rows);
  }
  return { from, to, summary: report.summary, groups: report.people.map(person => ({ ...person, rows: byPerson.get(person.id) ?? [] })) };
}

export type Timesheet = ReturnType<typeof buildTimesheet>;

export function timesheetCsv(report: Timesheet) {
  const headers = ['Data', 'Persona', 'Qualifica', 'Causale', 'Luogo di lavoro', 'Dalle', 'Alle', 'Minuti lavorati', 'Minuti di assenza', 'Giornate intere di assenza'];
  return [headers, ...report.groups.flatMap(person => person.rows.map(row => [
    row.date, person.name, person.kind === 'worker' ? 'Operaio' : person.kind === 'employee' ? 'Dipendente' : '',
    attendanceKindLabels[row.kind], row.place, row.from, row.to, row.kind === 'work' ? row.minutes : null,
    row.kind !== 'work' ? row.minutes : null, row.kind !== 'work' && row.minutes === null ? 1 : null,
  ]))];
}
