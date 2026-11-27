import { z } from 'zod';
import { getTeamType } from './operation-resources.ts';
import type { OperationRecord } from './operation-types.ts';
import { periodsOverlap } from './vehicle-maintenance.ts';

export const maxSiteStaffPeriods = 50;

const id = z.uuid().toLowerCase();
const date = z.iso.date().refine(value => value >= '0001-01-01');
const period = z.strictObject({ start_date: date, end_date: date });
const periods = z.array(period).min(1).max(maxSiteStaffPeriods)
  .transform(items => items.sort((first, second) => first.start_date.localeCompare(second.start_date)))
  .refine(items => items.every(item => item.end_date >= item.start_date), {
    message: 'La data di fine deve essere uguale o successiva alla data di inizio.',
  })
  .refine(items => items.every((item, index) => !index || !periodsOverlap(items[index - 1], item)), {
    message: 'I periodi inseriti si sovrappongono. Anche il giorno di fine è incluso.',
  });
const assignment = { id, site_id: id, assignee_id: id, periods };
const timestamp = z.iso.datetime({ offset: true });
export const siteStaffAssignmentSchema = z.object({ ...assignment, updated_at: timestamp });
const assignmentAction = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('save'), ...assignment, expected_updated_at: timestamp.nullable() }),
  z.strictObject({ action: z.literal('remove'), id, site_id: id, expected_updated_at: timestamp }),
]);

export type SiteStaffAssignment = z.infer<typeof siteStaffAssignmentSchema>;
export type SiteStaffAssignmentAction = z.infer<typeof assignmentAction>;
export type SiteStaffAssignee = {
  id: string;
  title: string;
  kind: 'employee' | 'worker' | 'crew';
  group: 'employee' | 'worker' | 'internal' | 'external';
  detail: string;
  archived: boolean;
};
export type SiteStaffData = { assignments: SiteStaffAssignment[]; assignees: SiteStaffAssignee[] };

export function siteStaffAssignee(record: Pick<OperationRecord, 'id' | 'title' | 'kind' | 'archived' | 'fields'>): SiteStaffAssignee | null {
  const { id, title, kind, archived, fields } = record;
  if (kind !== 'employee' && kind !== 'worker' && kind !== 'crew') return null;
  const detailField = { employee: 'role', worker: 'qualification', crew: 'specialty' }[kind];
  return { id, title, kind, archived, group: kind === 'crew' ? getTeamType(fields) : kind, detail: fields[detailField] ?? '' };
}

export function validateSiteStaffAssignment(raw: unknown): SiteStaffAssignmentAction {
  const result = assignmentAction.safeParse(raw);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  if (issue?.code === 'custom' && issue.path.length === 1 && issue.path[0] === 'periods') throw new Error(issue.message);
  if (issue?.path[0] === 'periods') throw new Error(`Inserisci date valide e da 1 a ${maxSiteStaffPeriods} periodi.`);
  if (issue?.path[0] === 'assignee_id') throw new Error('Seleziona una persona o una squadra.');
  if (issue?.path[0] === 'site_id') throw new Error('Seleziona un cantiere valido.');
  if (issue?.path[0] === 'expected_updated_at') throw new Error('Ricarica le assegnazioni prima di salvare.');
  throw new Error('Richiesta non valida.');
}
