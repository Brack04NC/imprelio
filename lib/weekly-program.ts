import { z } from 'zod';
import { calendarDays, calendarLabel, calendarRange, calendarSelection } from './calendar.ts';
import { siteStates } from './domain.ts';
import { isItalianRegion, type ItalianRegion } from './italian-regions.ts';
import { parseStockQuantity } from './operation-resources.ts';
import { siteStaffAssignmentSchema, type SiteStaffPeriod } from './site-staff-assignments.ts';
import { vehiclePeriodSchema, periodsOverlap, type VehiclePeriod } from './vehicle-periods.ts';

const id = z.uuid().toLowerCase();
const date = z.iso.date().refine(value => value >= '0001-01-01');
const version = z.iso.datetime({ offset: true });
const time = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).nullish();
const hours = { start_time: time, end_time: time };
const quantity = z.string().trim().transform(value => value.replace(',', '.')).refine(value => (parseStockQuantity(value) ?? 0n) > 0n);
const dayTarget = { work_date: date, site_id: id, assignee_id: id };
const equipment = z.object({ id, ...dayTarget, ...hours, article_id: id, quantity, updated_at: version }).refine(validWeeklyHours);
const expected = { expected_updated_at: version.nullable() };

const staffSave = z.strictObject({ action: z.literal('staff_save'), ...dayTarget, ...hours, ...expected });
export const maxWeeklyStaffEntries = 100;
const weeklyProgramActions = z.discriminatedUnion('action', [
  staffSave,
  z.strictObject({ action: z.literal('staff_remove'), ...dayTarget, ...expected }),
  z.strictObject({ action: z.literal('staff_edit'), ...dayTarget, ...hours, ...expected,
    previous_site_id: id, previous_assignee_id: id, previous_work_date: date }),
  z.strictObject({ action: z.literal('staff_batch'), entries: z.array(staffSave).min(1).max(maxWeeklyStaffEntries) }),
  z.strictObject({ action: z.literal('equipment_save'), id, ...dayTarget, ...hours, article_id: id, quantity, ...expected }),
  z.strictObject({ action: z.literal('equipment_remove'), id, ...expected }),
  z.strictObject({ action: z.literal('vehicle_save'), id, work_date: date, site_id: id, assignee_id: id.nullable(), vehicle_id: id,
    ...hours, ...expected, previous_work_date: date.optional(), add_staff: z.boolean().optional() }),
  z.strictObject({ action: z.literal('vehicle_remove'), id, work_date: date, ...expected }),
]);
export type WeeklyProgramAction = z.infer<typeof weeklyProgramActions>;
export type WeeklyProgramHours = { start_time?: string | null; end_time?: string | null };

const stock = z.string().regex(/^-?\d+(?:\.\d{1,3})?$/);
const article = z.object({ id, title: z.string(), unit: z.string(), quantity: stock, available: z.boolean().optional() });
const vehicle = z.object({
  id, title: z.string(), status: z.string(), kind: z.literal('article'),
  archived: z.boolean(), fields: z.record(z.string(), z.string()),
});
const vehicleAssignment = z.object({
  id, vehicle_id: id, site_id: id.nullable(), assignee_id: id.nullable(),
  periods: z.array(vehiclePeriodSchema).min(1), booked_by: z.string().nullish(), updated_at: version,
}).refine(row => Boolean(row.site_id || row.assignee_id));
const weekData = z.object({
  weekStart: date, weekEnd: date,
  sites: z.array(z.object({
    id, name: z.string(), city: z.string(), client_id: id.nullable(), client: z.string(),
    region_code: z.custom<ItalianRegion>(value => typeof value === 'string' && isItalianRegion(value)).nullish(),
    status: z.enum(siteStates).optional(),
  })),
  assignees: z.array(z.object({
    id, title: z.string(), kind: z.enum(['employee', 'worker', 'crew']), group: z.enum(['employee', 'worker', 'internal', 'external']),
    detail: z.string(), archived: z.boolean(),
  })),
  staff: z.array(siteStaffAssignmentSchema),
  equipment: z.array(equipment),
  articles: z.array(article),
  vehicles: z.array(vehicle),
  vehicleAssignments: z.array(vehicleAssignment),
});

export type WeeklyProgramData = z.infer<typeof weekData>;
export type WeeklyProgramEquipment = z.infer<typeof equipment>;
export type WeeklyProgramArticle = z.infer<typeof article>;

function validWeeklyHours({ start_time, end_time }: WeeklyProgramHours) {
  if (!start_time && !end_time) return true;
  return Boolean(start_time && end_time && start_time < end_time);
}

export function validateWeeklyProgramAction(raw: unknown): WeeklyProgramAction {
  const validated = weeklyProgramActions.safeParse(raw);
  if (validated.success) {
    const action = validated.data;
    const timed = action.action === 'staff_batch' ? action.entries : (
      action.action === 'staff_save' || action.action === 'staff_edit' || action.action === 'equipment_save' || action.action === 'vehicle_save'
        ? [action] : []);
    if (timed.some(entry => !validWeeklyHours(entry))) throw new Error('Inserisci ora di inizio e fine. La fine deve essere successiva all’inizio.');
    if (action.action === 'vehicle_save' && action.add_staff && !action.assignee_id)
      throw new Error('Seleziona la persona o squadra da aggiungere al cantiere.');
    return action;
  }
  const issue = validated.error.issues[0]?.path.at(-1);
  if (issue === 'work_date' || issue === 'previous_work_date') throw new Error('Seleziona un giorno valido.');
  if (issue === 'start_time' || issue === 'end_time') throw new Error('Inserisci orari validi.');
  if (issue === 'quantity') throw new Error('Inserisci una quantità positiva con al massimo tre decimali.');
  if (issue === 'entries') throw new Error(`Seleziona da 1 a ${maxWeeklyStaffEntries} assegnazioni di personale.`);
  throw new Error('Controlla i dati dell’assegnazione prima di salvare.');
}

export function parseWeeklyProgramEquipment(raw: unknown): WeeklyProgramEquipment[] {
  return equipment.array().parse(raw);
}

export function weeklyProgramSelection(rawDate: unknown, today: string) {
  const selected = calendarSelection('settimana', rawDate, today)!;
  const { from: weekStart, to: weekEnd } = calendarRange(selected);
  return { date: selected.date, weekStart, weekEnd, days: calendarDays(selected), label: calendarLabel(selected) };
}

export function weeklyProgramData(raw: unknown, weekStart: string): WeeklyProgramData {
  const data = weekData.parse(raw);
  const week = weeklyProgramSelection(weekStart, weekStart);
  if (data.weekStart !== week.weekStart || data.weekEnd !== week.weekEnd)
    throw new Error('La risposta del Programma non corrisponde alla settimana richiesta.');
  return data;
}

export function weeklyStaffCovers(row: { periods: readonly SiteStaffPeriod[] }, day: string) {
  return row.periods.some(period => period.start_date <= day && period.end_date >= day);
}

export function weeklyVehicleIncludes(period: VehiclePeriod, workDate: string) {
  return periodsOverlap(period, weeklyDayPeriod(workDate));
}

export function weeklyDayPeriod(day: string, times?: WeeklyProgramHours): VehiclePeriod {
  const date = { start_date: day, end_date: day };
  if (!times?.start_time || !times.end_time) return date;
  return { ...date, start_time: times.start_time, end_time: times.end_time };
}

export function isWeeklyVehicleDay(periods: readonly VehiclePeriod[], workDate: string) {
  return periods.length === 1 && periods[0].start_date === workDate && periods[0].end_date === workDate;
}

export function weeklyEquipmentAvailable(article: WeeklyProgramArticle, bookings: readonly WeeklyProgramEquipment[],
  workDate: string, excludeId?: string, times?: WeeklyProgramHours) {
  const [whole, fraction = ''] = article.quantity.replace(/^-/, '').split('.');
  const balance = BigInt(whole) * 1000n + BigInt(fraction.padEnd(3, '0'));
  const available = article.quantity.startsWith('-') ? -balance : balance;
  const startsAt = times?.start_time ?? '00:00';
  const endsAt = times?.end_time ?? '24:00';
  const changes = new Map<string, bigint>();
  for (const booking of bookings) {
    if (booking.id === excludeId || booking.article_id !== article.id || booking.work_date !== workDate) continue;
    const bookingStart = booking.start_time ?? '00:00';
    const bookingEnd = booking.end_time ?? '24:00';
    const from = bookingStart < startsAt ? startsAt : bookingStart;
    const to = bookingEnd > endsAt ? endsAt : bookingEnd;
    if (from >= to) continue;
    const quantity = parseStockQuantity(booking.quantity) ?? 0n;
    changes.set(from, (changes.get(from) ?? 0n) + quantity);
    changes.set(to, (changes.get(to) ?? 0n) - quantity);
  }
  let committed = 0n;
  let peak = 0n;
  for (const date of [...changes.keys()].sort()) {
    committed += changes.get(date)!;
    if (committed > peak) peak = committed;
  }
  return available - peak;
}
