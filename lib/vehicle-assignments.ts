import { z } from 'zod';
import { formatDate, plusDays } from './domain.ts';
import { demoSiteOptions, localOperations, operationSamples } from './operations-demo.ts';
import type { OperationRecord, SiteOption } from './operation-types.ts';
import type { ScheduleBlock } from './schedule-block.ts';
import { maintenanceBookingError, overlapsVehicleMaintenance, periodsOverlap } from './vehicle-maintenance.ts';
import { describeVehiclePeriod, maxVehiclePeriods, validateVehiclePeriod, vehiclePeriodSchema, vehiclePeriodStart, vehiclePeriodState } from './vehicle-periods.ts';
export { maxVehiclePeriods, describeVehiclePeriod, repeatVehiclePeriod, vehiclePeriodState, type VehiclePeriod } from './vehicle-periods.ts';

export class VehicleCalendarBookingConflict extends Error {
  constructor(block: ScheduleBlock) {
    const date = formatDate(block.work_date, { day: 'numeric', month: 'long', year: 'numeric' });
    const hours = block.start_time && block.end_time ? ` dalle ${block.start_time} alle ${block.end_time}` : '';
    const site = block.site_title ? ` presso ${block.site_title}` : '';
    super(`${block.resource_name} è già impegnato in Calendario il ${date}${hours}${site}.`);
    this.name = 'VehicleCalendarBookingConflict';
  }
}

export const vehicleAssignmentsKey = 'imprelio-vehicle-assignments-v1';

const version = z.iso.datetime({ offset: true }).nullable().default(null);
const assignmentSchema = z.object({
  id: z.uuid(), vehicle_id: z.uuid(), assignee_id: z.uuid().nullable().default(null),
  site_id: z.uuid().nullable().default(null), periods: z.array(vehiclePeriodSchema).min(1).max(maxVehiclePeriods),
});
const assignmentActionSchema = z.discriminatedUnion('action', [
  assignmentSchema.extend({ action: z.literal('save'), expected_updated_at: version }).strict(),
  z.object({ action: z.literal('remove'), id: z.uuid(), expected_updated_at: version }).strict(),
]);
const storedAssignmentsSchema = z.array(assignmentSchema.extend({ updated_at: z.iso.datetime({ offset: true }), booked_by: z.string().nullish() })
  .refine(hasAssignmentTarget));

function hasAssignmentTarget(target: { assignee_id: string | null; site_id: string | null }) {
  return Boolean(target.assignee_id || target.site_id);
}

export type VehicleAssignment = z.infer<typeof storedAssignmentsSchema>[number];
export type VehicleAssignmentAction = z.infer<typeof assignmentActionSchema>;
export type VehicleSubject = Pick<OperationRecord, 'id' | 'title' | 'kind' | 'status' | 'fields' | 'archived'>;

export const assigneeGroups = [
  { value: 'internal', label: 'Squadre interne', singular: 'Squadra interna' },
  { value: 'external', label: 'Squadre esterne', singular: 'Squadra esterna' },
  { value: 'worker', label: 'Operai', singular: 'Operaio' },
  { value: 'employee', label: 'Dipendenti', singular: 'Dipendente' },
] as const;

export function vehicleAssigneeGroup(subject: VehicleSubject) {
  if (subject.kind === 'worker' || subject.kind === 'employee') return subject.kind;
  if (subject.kind === 'crew') return subject.fields.team_type === 'internal' ? 'internal' : 'external';
  return null;
}

export function isSelectableVehicle(subject: VehicleSubject) {
  return subject.kind === 'article' && subject.fields.category === 'vehicles' && subject.status === 'active' && !subject.archived;
}

export function isSelectableAssignee(subject: VehicleSubject) {
  return !subject.archived && vehicleAssigneeGroup(subject) !== null;
}

export function missingAssignmentTargets(assignments: VehicleAssignment[] | null, subjects: VehicleSubject[], sites: SiteOption[]) {
  const subjectIds = new Set(subjects.map(subject => subject.id));
  const siteIds = new Set(sites.map(site => site.id));
  const operations = new Set<string>();
  const worksites = new Set<string>();
  for (const assignment of assignments ?? []) {
    if (assignment.assignee_id && !subjectIds.has(assignment.assignee_id)) operations.add(assignment.assignee_id);
    if (assignment.site_id && !siteIds.has(assignment.site_id)) worksites.add(assignment.site_id);
  }
  return { operation: [...operations], site: [...worksites] };
}

export function validateVehicleAssignment(raw: unknown): VehicleAssignmentAction {
  const result = assignmentActionSchema.safeParse(raw);
  if (!result.success) {
    const field = result.error.issues[0]?.path[0];
    if (field === 'periods') throw new Error('Inserisci da 1 a 50 periodi con date e orari validi.');
    if (field === 'vehicle_id') throw new Error('Seleziona un veicolo.');
    if (field === 'assignee_id') throw new Error('Seleziona la persona o la squadra a cui assegnare il veicolo.');
    if (field === 'site_id') throw new Error('Seleziona il cantiere a cui assegnare il veicolo.');
    throw new Error('Richiesta non valida.');
  }
  if (result.data.action === 'remove') return result.data;
  if (!hasAssignmentTarget(result.data)) throw new Error('Seleziona un cantiere, una persona o una squadra.');
  const { periods } = result.data;
  const sorted = periods.map(validateVehiclePeriod).sort((a, b) => vehiclePeriodStart(a).localeCompare(vehiclePeriodStart(b)));
  if (sorted.some((period, index) => index > 0 && periodsOverlap(sorted[index - 1], period)))
    throw new Error('I periodi inseriti si sovrappongono.');
  return { ...result.data, periods: sorted };
}

export function hasVehicleConflict(action: Extract<VehicleAssignmentAction, { action: 'save' }>, assignments: readonly VehicleAssignment[]) {
  return Boolean(findVehicleConflict(action, assignments));
}

function findVehicleConflict(action: Extract<VehicleAssignmentAction, { action: 'save' }>, assignments: readonly VehicleAssignment[]) {
  for (const assignment of assignments) {
    if (assignment.vehicle_id !== action.vehicle_id || assignment.id === action.id) continue;
    const period = assignment.periods.find(other => action.periods.some(requested => periodsOverlap(requested, other)));
    if (period) return { assignment, period };
  }
  return null;
}

export function vehicleAssignmentState(assignment: VehicleAssignment, today: string, time = '00:00') {
  if (assignment.periods.some(period => vehiclePeriodState(period, today, time) === 'active')) return 'active';
  if (assignment.periods.some(period => vehiclePeriodState(period, today, time) === 'scheduled')) return 'scheduled';
  return 'past';
}

export function vehicleSubjectSamples(today: string): VehicleSubject[] {
  return operationSamples(today).filter(subject => subject.kind === 'article' && subject.fields.category === 'vehicles'
    || vehicleAssigneeGroup(subject));
}

export function localVehicleSubjects(today: string): VehicleSubject[] {
  return [...localOperations(today, 'magazzino').filter(subject => subject.kind === 'article' && subject.fields.category === 'vehicles'),
    ...localOperations(today, 'personale')];
}

export function vehicleAssignmentSamples(today: string): VehicleAssignment[] {
  const subjects = vehicleSubjectSamples(today);
  const vehicle = subjects.find(isSelectableVehicle);
  const assignee = subjects.find(subject => subject.kind === 'crew');
  if (!vehicle || !assignee) return [];
  return [{
    id: '30638ab7-70df-485d-81da-000000000100', vehicle_id: vehicle.id, assignee_id: assignee.id, site_id: null,
    periods: [{ start_date: plusDays(today, -14), end_date: plusDays(today, -12) },
      { start_date: plusDays(today, -9), end_date: plusDays(today, -7) }],
    updated_at: plusDays(today, -14) + 'T08:00:00Z',
  }];
}

export function localVehicleAssignments(today: string): VehicleAssignment[] {
  try {
    const result = storedAssignmentsSchema.safeParse(JSON.parse(localStorage.getItem(vehicleAssignmentsKey) ?? 'null'));
    if (result.success) return result.data;
  } catch { /* An unavailable browser store starts with sample records. */ }
  return vehicleAssignmentSamples(today);
}

export function prepareLocalVehicleAssignment(today: string, action: VehicleAssignmentAction, actorName?: string): {
  assignment: VehicleAssignment | null;
  rows: VehicleAssignment[] | null;
} {
  const rows = localVehicleAssignments(today);
  const existing = rows.find(row => row.id === action.id);
  const remaining = rows.filter(row => row.id !== action.id);
  if (action.action === 'remove') {
    if (existing && existing.updated_at !== action.expected_updated_at) throw new VehicleAssignmentConflict();
    return { assignment: null, rows: existing ? remaining : null };
  }
  const subjects = localVehicleSubjects(today);
  const { action: _, expected_updated_at, ...data } = action;
  if (existing && existing.vehicle_id === data.vehicle_id && existing.assignee_id === data.assignee_id &&
    existing.site_id === data.site_id && JSON.stringify(existing.periods) === JSON.stringify(data.periods)) return { assignment: existing, rows: null };
  if ((existing?.updated_at ?? null) !== expected_updated_at) throw new VehicleAssignmentConflict();
  const vehicle = subjects.find(subject => subject.id === action.vehicle_id && isSelectableVehicle(subject));
  if (!vehicle) throw new Error('Il veicolo selezionato non è più disponibile in magazzino.');
  if (!hasAssignmentTarget(action)) throw new Error('Seleziona un cantiere, una persona o una squadra.');
  if (action.site_id && !demoSiteOptions(today, true).some(site => site.id === action.site_id))
    throw new Error('Il cantiere selezionato non è più disponibile.');
  if (action.assignee_id && !subjects.some(subject => subject.id === action.assignee_id && isSelectableAssignee(subject)))
    throw new Error('La persona o la squadra selezionata non è più disponibile.');
  if (overlapsVehicleMaintenance(vehicle, action.periods)) throw new Error(maintenanceBookingError);
  const conflict = findVehicleConflict(action, rows);
  if (conflict) {
    const { assignment, period } = conflict;
    const assignee = subjects.find(subject => subject.id === assignment.assignee_id)?.title;
    const site = demoSiteOptions(today, true).find(option => option.id === assignment.site_id)?.name;
    const destination = [assignee, site].filter(Boolean).join(' · ');
    const creator = assignment.booked_by ? ` Prenotato da ${assignment.booked_by}.` : '';
    throw new Error(`Il veicolo è già assegnato${destination ? ' a ' + destination : ''} (${describeVehiclePeriod(period)}).${creator}`);
  }
  const timestamp = Math.max(Date.now(), existing ? Date.parse(existing.updated_at) + 1 : 0);
  const booked_by = existing ? existing.booked_by : actorName?.trim().slice(0, 120) || 'Utente demo';
  const assignment = { ...data, updated_at: new Date(timestamp).toISOString(), booked_by };
  return { assignment, rows: [assignment, ...remaining] };
}

export function updateLocalVehicleAssignment(today: string, action: VehicleAssignmentAction, actorName?: string) {
  const { assignment, rows } = prepareLocalVehicleAssignment(today, action, actorName);
  if (rows) localStorage.setItem(vehicleAssignmentsKey, JSON.stringify(rows));
  return assignment;
}

export class VehicleAssignmentConflict extends Error {
  constructor() { super('L’assegnazione è cambiata. Ricarica i dati prima di modificarla.'); }
}
