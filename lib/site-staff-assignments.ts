import { z } from 'zod';
import { plusDays } from './domain.ts';
import { getTeamType } from './operation-resources.ts';
import type { OperationRecord } from './operation-types.ts';
import { validateVehiclePeriod, vehiclePeriodSchema } from './vehicle-periods.ts';

export const maxSiteStaffPeriods = 500;

const id = z.uuid().toLowerCase();
const period = vehiclePeriodSchema.refine(slot => slot.end_date >= slot.start_date, {
  message: 'La data di fine deve essere uguale o successiva alla data di inizio.',
}).superRefine((slot, context) => {
  if (!slot.start_time && !slot.end_time) return;
  const error = slot.start_date !== slot.end_date ? 'Gli orari del personale devono essere nello stesso giorno.' : staffHoursError(slot);
  if (error) context.addIssue({ code: 'custom', message: error });
});

function staffHoursError(slot: SiteStaffPeriod) {
  try { validateVehiclePeriod(slot); }
  catch (error) { return error instanceof Error ? error.message : 'Controlla gli orari del periodo.'; }
}

const periods = z.array(period).min(1).max(maxSiteStaffPeriods)
  .transform(items => items.sort((first, second) => first.start_date.localeCompare(second.start_date) || (first.start_time ?? '').localeCompare(second.start_time ?? '')))
  .refine(items => items.every((item, index) => !index || items[index - 1].end_date < item.start_date || (items[index - 1].end_date === item.start_date && Boolean(items[index - 1].end_time && item.start_time && items[index - 1].end_time! <= item.start_time))), {
    message: 'I periodi inseriti si sovrappongono. Controlla le date e le fasce orarie.',
  });
const assignment = { id, site_id: id, assignee_id: id, periods };
const timestamp = z.iso.datetime({ offset: true });
export const siteStaffAssignmentSchema = z.object({ ...assignment, updated_at: timestamp });
const assignmentAction = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('save'), ...assignment, expected_updated_at: timestamp.nullable() }),
  z.strictObject({ action: z.literal('remove'), id, site_id: id, expected_updated_at: timestamp }),
]);

export type SiteStaffAssignment = z.infer<typeof siteStaffAssignmentSchema>;
export type SiteStaffPeriod = z.infer<typeof vehiclePeriodSchema>;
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

export function removeSiteStaffDay(periods: readonly SiteStaffPeriod[], day: string) {
  return periods.flatMap(period => {
    if (day < period.start_date || day > period.end_date) return [period];
    const remaining: SiteStaffPeriod[] = [];
    if (day > period.start_date) remaining.push({ start_date: period.start_date, end_date: plusDays(day, -1) });
    if (day < period.end_date) remaining.push({ start_date: plusDays(day, 1), end_date: period.end_date });
    return remaining;
  });
}

export function putSiteStaffDay(periods: readonly SiteStaffPeriod[], day: string, startTime?: string | null, endTime?: string | null) {
  const ordered = (items: SiteStaffPeriod[]) => items.sort((a, b) => a.start_date.localeCompare(b.start_date));
  if (startTime && endTime)
    return ordered([...periods, { start_date: day, end_date: day, start_time: startTime, end_time: endTime }]);
  const previous = periods.find(period => !period.start_time && period.end_date === plusDays(day, -1));
  const next = periods.find(period => !period.start_time && period.start_date === plusDays(day, 1));
  return ordered([
    ...periods.filter(period => period !== previous && period !== next),
    { start_date: previous?.start_date ?? day, end_date: next?.end_date ?? day },
  ]);
}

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
  if (issue?.code === 'custom' && issue.path[0] === 'periods') throw new Error(issue.message);
  if (issue?.path[0] === 'periods') throw new Error(`Inserisci date valide e da 1 a ${maxSiteStaffPeriods} periodi.`);
  if (issue?.path[0] === 'assignee_id') throw new Error('Seleziona una persona o una squadra.');
  if (issue?.path[0] === 'site_id') throw new Error('Seleziona un cantiere valido.');
  if (issue?.path[0] === 'expected_updated_at') throw new Error('Ricarica le assegnazioni prima di salvare.');
  throw new Error('Richiesta non valida.');
}
