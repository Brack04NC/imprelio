import { z } from 'zod';
import { getDemo } from './demo.ts';
import { localOperations } from './operations-demo.ts';
import {
  siteStaffAssignee, siteStaffAssignmentSchema, validateSiteStaffAssignment,
  type SiteStaffAssignment, type SiteStaffAssignmentAction, type SiteStaffData,
} from './site-staff-assignments.ts';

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
  const assignees = localOperations(today, 'personale').flatMap(record => {
    const assignee = siteStaffAssignee(record);
    return assignee ? [assignee] : [];
  }).sort((a, b) => a.title.localeCompare(b.title, 'it') || a.id.localeCompare(b.id));
  const assigneeIds = new Set(assignees.map(assignee => assignee.id));
  return {
    assignments: readStorage().filter(row => row.site_id === siteId && assigneeIds.has(row.assignee_id)),
    assignees,
  };
}

export function writeLocalSiteStaffAssignment(today: string, input: SiteStaffAssignmentAction): SiteStaffAssignment | null {
  const action = validateSiteStaffAssignment(input);
  requireSite(today, action.site_id);
  const rows = readStorage();
  const previous = rows.find(row => row.id === action.id);
  if (previous && previous.site_id !== action.site_id) throw new Error('Assegnazione non disponibile.');
  const people = localOperations(today, 'personale');
  const previousAssignee = people.find(person => person.id === previous?.assignee_id);
  if (previous && (!previousAssignee || previousAssignee.archived))
    throw new Error('L’assegnatario precedente è archiviato o non è più disponibile.');
  if (action.action === 'save' && previous?.assignee_id === action.assignee_id &&
    previous.periods.length === action.periods.length && previous.periods.every((period, index) =>
      period.start_date === action.periods[index].start_date && period.end_date === action.periods[index].end_date))
    return previous;
  if ((previous || action.action === 'save') && (previous?.updated_at ?? null) !== action.expected_updated_at)
    throw new Error('L’assegnazione è cambiata. Aggiorna la scheda prima di riprovare.');
  const remaining = rows.filter(row => row.id !== action.id);
  if (action.action === 'remove') {
    if (previous) localStorage.setItem(siteStaffAssignmentsKey, JSON.stringify(remaining));
    return null;
  }
  const assignee = people.find(person => person.id === action.assignee_id && !person.archived);
  if (!assignee) throw new Error('La persona o la squadra selezionata non è più disponibile.');
  if (remaining.some(row => row.site_id === action.site_id && row.assignee_id === action.assignee_id))
    throw new Error('Questa persona o squadra è già assegnata al cantiere. Modifica l’assegnazione esistente.');
  const { id, site_id, assignee_id, periods } = action;
  const nextTime = Math.max(Date.now(), previous ? Date.parse(previous.updated_at) + 1 : 0);
  const assignment = { id, site_id, assignee_id, periods, updated_at: new Date(nextTime).toISOString() };
  localStorage.setItem(siteStaffAssignmentsKey, JSON.stringify([assignment, ...remaining]));
  return assignment;
}
