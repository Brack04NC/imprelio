import { z } from 'zod';
import { localAttendanceRange } from './attendance-demo.ts';
import { readLocalCrewMemberships } from './crew-memberships-demo.ts';
import { getDemo } from './demo.ts';
import { localOperations } from './operations-demo.ts';
import {
  siteStaffAssignee, siteStaffAssignmentSchema, validateSiteStaffAssignment,
  type SiteStaffAssignment, type SiteStaffAssignmentAction, type SiteStaffData,
} from './site-staff-assignments.ts';
import { StaffAvailabilityError } from './staff-availability.ts';
import { vehiclePeriodEnd, vehiclePeriodStart } from './vehicle-periods.ts';

export const siteStaffAssignmentsKey = 'imprelio-site-staff-assignments-v1';
const storedAssignments = z.array(siteStaffAssignmentSchema);

function readStorage(): SiteStaffAssignment[] {
  const source = localStorage.getItem(siteStaffAssignmentsKey);
  if (source === null) return [];
  try {
    const result = storedAssignments.safeParse(JSON.parse(source));
    if (result.success) return result.data;
  } catch { /* Preserve the stored value if it cannot be read. */ }
  throw new Error('Impossibile leggere le assegnazioni della demo.');
}

function requireSite(today: string, siteId: string) {
  if (!getDemo(today).sites.some(site => site.id === siteId))
    throw new Error('Il cantiere non è più disponibile.');
}

export function readLocalSiteStaffAssignments(today: string, siteId: string): SiteStaffData {
  requireSite(today, siteId);
  const { assignments, assignees } = readLocalCompanySiteStaffAssignments(today);
  return { assignments: assignments.filter(row => row.site_id === siteId), assignees };
}

export function readLocalCompanySiteStaffAssignments(today: string): SiteStaffData {
  const sites = new Set(getDemo(today).sites.map(site => site.id));
  const assignees = localOperations(today, 'personale').flatMap(record => {
    const assignee = siteStaffAssignee(record);
    return assignee ? [assignee] : [];
  }).sort((a, b) => a.title.localeCompare(b.title, 'it') || a.id.localeCompare(b.id));
  const assigneeIds = new Set(assignees.map(assignee => assignee.id));
  return {
    assignments: readStorage().filter(row => sites.has(row.site_id) && assigneeIds.has(row.assignee_id)),
    assignees,
  };
}

export function writeLocalSiteStaffAssignment(today: string, input: SiteStaffAssignmentAction): SiteStaffAssignment | null {
  return writeLocalSiteStaffAssignments(today, [input])[0];
}

export function writeLocalSiteStaffAssignments(today: string, inputs: readonly SiteStaffAssignmentAction[], beforeSave?: () => void,
  requireFullAvailability = true) {
  const stored = readStorage();
  let rows = stored;
  const results = inputs.map(input => {
    const changed = changeAssignment(today, rows, input, requireFullAvailability);
    rows = changed.rows;
    return changed.assignment;
  });
  beforeSave?.();
  if (rows !== stored) localStorage.setItem(siteStaffAssignmentsKey, JSON.stringify(rows));
  return results;
}

function checkAvailability(today: string, action: Extract<SiteStaffAssignmentAction, { action: 'save' }>,
  previous: SiteStaffAssignment | undefined, people: ReturnType<typeof localOperations>, crew: boolean) {
  const { assignee_id, periods } = action;
  const previousPeriods = previous?.assignee_id === assignee_id ? previous.periods : [];
  const members = crew ? readLocalCrewMemberships(today, assignee_id) : [];
  const entries = localAttendanceRange(today, periods[0].start_date, periods[periods.length - 1].end_date);
  for (const entry of entries) {
    if (entry.kind === 'work') continue;
    const { id, person_id, work_date, start_time, end_time, kind } = entry;
    const assigned = crew ? members.some(member => member.person_id === person_id && member.start_date <= work_date
      && (!member.end_date || member.end_date >= work_date)) : person_id === assignee_id;
    if (!assigned) continue;
    const person = people.find(record => record.id === person_id && !record.archived);
    if (!person) continue;
    const from = work_date + 'T' + (start_time || '00:00');
    const to = work_date + 'T' + (end_time || '24:00');
    const newConflict = periods.some(period => {
      const start = vehiclePeriodStart(period);
      const end = vehiclePeriodEnd(period);
      let uncovered = start > from ? start : from;
      const until = end < to ? end : to;
      for (const old of previousPeriods) {
        if (vehiclePeriodStart(old) > uncovered) break;
        const oldEnd = vehiclePeriodEnd(old);
        if (oldEnd > uncovered) uncovered = oldEnd;
      }
      return uncovered < until;
    });
    if (newConflict) throw new StaffAvailabilityError({ person_name: person.title, work_date, start_time, end_time,
      absence: { entry_id: id, person_id, kind } });
  }
}

function changeAssignment(today: string, rows: SiteStaffAssignment[], input: SiteStaffAssignmentAction, requireFullAvailability: boolean) {
  const action = validateSiteStaffAssignment(input);
  requireSite(today, action.site_id);
  const previous = rows.find(row => row.id === action.id);
  if (previous && previous.site_id !== action.site_id) throw new Error('Assegnazione non disponibile.');
  const people = localOperations(today, 'personale');
  const previousAssignee = people.find(person => person.id === previous?.assignee_id);
  if (previous && (!previousAssignee || previousAssignee.archived))
    throw new Error('L’assegnatario precedente è archiviato o non è più disponibile.');
  if (action.action === 'save' && previous?.assignee_id === action.assignee_id &&
    previous.periods.length === action.periods.length && previous.periods.every((period, index) =>
      period.start_date === action.periods[index].start_date && period.end_date === action.periods[index].end_date
      && period.start_time === action.periods[index].start_time && period.end_time === action.periods[index].end_time))
    return { rows, assignment: previous };
  if ((previous || action.action === 'save') && (previous?.updated_at ?? null) !== action.expected_updated_at)
    throw new Error('L’assegnazione è cambiata. Aggiorna la scheda prima di riprovare.');
  const remaining = rows.filter(row => row.id !== action.id);
  if (action.action === 'remove') {
    return { rows: previous ? remaining : rows, assignment: null };
  }
  const assignee = people.find(person => person.id === action.assignee_id && !person.archived);
  if (!assignee) throw new Error('La persona o la squadra selezionata non è più disponibile.');
  if (remaining.some(row => row.site_id === action.site_id && row.assignee_id === action.assignee_id))
    throw new Error('Questa persona o squadra è già assegnata al cantiere. Modifica l’assegnazione esistente.');
  if (requireFullAvailability) checkAvailability(today, action, previous, people, assignee.kind === 'crew');
  const { id, site_id, assignee_id, periods } = action;
  const nextTime = Math.max(Date.now(), previous ? Date.parse(previous.updated_at) + 1 : 0);
  const assignment = { id, site_id, assignee_id, periods, updated_at: new Date(nextTime).toISOString() };
  return { rows: [assignment, ...remaining], assignment };
}
