import { z } from 'zod';
import { calendarDays, calendarLabel, calendarRange, calendarSelection } from './calendar.ts';
import { siteStates } from './domain.ts';
import { isItalianRegion, type ItalianRegion } from './italian-regions.ts';
import { parseStockQuantity } from './operation-resources.ts';
import { scheduleConflictToken } from './schedule-conflicts.ts';
import { siteStaffAssignmentSchema, type SiteStaffPeriod } from './site-staff-assignments.ts';
import { validateVehiclePeriod, vehiclePeriodSchema, periodsOverlap, type VehiclePeriod } from './vehicle-periods.ts';

const id = z.uuid().toLowerCase();
const date = z.iso.date().refine(value => value >= '0001-01-01');
const version = z.iso.datetime({ offset: true });
const time = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).nullish();
export const maxWeeklyTimeSlots = 50;
const timeSlotSchema = z.strictObject({
  start_time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
  end_time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
});
export type WeeklyProgramTimeSlot = z.infer<typeof timeSlotSchema>;
const hours = { start_time: time, end_time: time, time_slots: z.array(timeSlotSchema).max(maxWeeklyTimeSlots).nullish() };
const quantity = z.string().trim().transform(value => value.replace(',', '.')).refine(value => (parseStockQuantity(value) ?? 0n) > 0n);
const dayTarget = { work_date: date, site_id: id, assignee_id: id };
const equipment = z.object({ id, ...dayTarget, ...hours, article_id: id, quantity, updated_at: version }).refine(validWeeklyHours);
const expected = { expected_updated_at: version.nullable() };
const confirmation = { confirm_conflicts: scheduleConflictToken.optional() };

const staffSave = z.strictObject({ action: z.literal('staff_save'), ...dayTarget, ...hours, ...expected });
export const maxWeeklyStaffEntries = 100;
export const maxWeeklyEquipmentItems = 20;
const staffEntries = z.array(staffSave).min(1).max(maxWeeklyStaffEntries);
const staffEquipment = z.strictObject({ id, assignee_id: id, article_id: id, quantity });
const weeklyProgramActions = z.discriminatedUnion('action', [
  staffSave.extend(confirmation),
  z.strictObject({ action: z.literal('staff_remove'), ...dayTarget, ...expected }),
  z.strictObject({ action: z.literal('staff_edit'), ...dayTarget, ...hours, ...expected, ...confirmation,
    previous_site_id: id, previous_assignee_id: id, previous_work_date: date }),
  z.strictObject({ action: z.literal('staff_batch'), entries: staffEntries, ...confirmation }),
  z.strictObject({
    action: z.literal('staff_with_resources'), entries: staffEntries, ...confirmation,
    equipment: staffEquipment.optional(),
    equipment_items: z.array(staffEquipment).min(1).max(maxWeeklyEquipmentItems).optional(),
    vehicle: z.strictObject({ id, assignee_id: id, vehicle_id: id }).optional(),
  }),
  z.strictObject({ action: z.literal('equipment_save'), id, ...dayTarget, ...hours, article_id: id, quantity, ...expected, ...confirmation }),
  z.strictObject({ action: z.literal('equipment_remove'), id, ...expected }),
  z.strictObject({ action: z.literal('vehicle_save'), id, work_date: date, site_id: id, assignee_id: id.nullable(), vehicle_id: id,
    ...hours, ...expected, ...confirmation, previous_work_date: date.optional(), add_staff: z.boolean().optional() }),
  z.strictObject({ action: z.literal('vehicle_remove'), id, work_date: date, ...expected }),
]);
export type WeeklyProgramAction = z.infer<typeof weeklyProgramActions>;
export type WeeklyProgramHours = { start_time?: string | null; end_time?: string | null; time_slots?: readonly WeeklyProgramTimeSlot[] | null };

const stock = z.string().regex(/^-?\d+(?:\.\d{1,3})?$/);
const article = z.object({ id, title: z.string(), unit: z.string(), quantity: stock, available: z.boolean().optional(),
  quantities_by_day: z.record(date, stock).optional() });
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
  staffAvailability: z.array(z.object({ assignment_id: id, work_date: date, absent: z.boolean(), parallel: z.boolean() })).optional(),
});

export type WeeklyProgramData = z.infer<typeof weekData>;
export type WeeklyProgramEquipment = z.infer<typeof equipment>;
export type WeeklyProgramArticle = z.infer<typeof article>;

export function weeklyTimeSlots(hours: WeeklyProgramHours = {}): WeeklyProgramTimeSlot[] {
  const slots = hours.time_slots?.length ? [...hours.time_slots] :
    hours.start_time || hours.end_time ? [{ start_time: hours.start_time ?? '', end_time: hours.end_time ?? '' }] : [];
  if (slots.length > maxWeeklyTimeSlots) throw new Error(`Puoi inserire fino a ${maxWeeklyTimeSlots} fasce orarie.`);
  const sorted = slots.map(slot => timeSlotSchema.parse(slot)).sort((a, b) => a.start_time.localeCompare(b.start_time));
  if (sorted.some((slot, index) => slot.start_time >= slot.end_time ||
    (index > 0 && sorted[index - 1].end_time > slot.start_time))) {
    throw new Error('Controlla le fasce orarie. La fine deve seguire l’inizio e le fasce devono essere distinte.');
  }
  return sorted;
}

function validWeeklyHours(hours: WeeklyProgramHours) {
  try { weeklyTimeSlots(hours); return true; } catch { return false; }
}

export function validateWeeklyProgramAction(raw: unknown): WeeklyProgramAction {
  const validated = weeklyProgramActions.safeParse(raw);
  if (validated.success) {
    const action = validated.data;
    const timed = action.action === 'staff_batch' || action.action === 'staff_with_resources' ? action.entries : (
      action.action === 'staff_save' || action.action === 'staff_edit' || action.action === 'equipment_save' || action.action === 'vehicle_save'
        ? [action] : []);
    for (const entry of timed) {
      if (entry.time_slots?.length && (entry.start_time || entry.end_time))
        throw new Error('Le fasce multiple sostituiscono la coppia di orari singola.');
      try { weeklyTimeSlots(entry); }
      catch { throw new Error('Inserisci ora di inizio e fine. La fine deve essere successiva all’inizio e le fasce non possono sovrapporsi.'); }
      for (const period of weeklyDayPeriods(entry.work_date, entry)) validateVehiclePeriod(period);
    }
    if (action.action === 'vehicle_save' && action.add_staff && !action.assignee_id)
      throw new Error('Seleziona la persona o squadra da aggiungere al cantiere.');
    if (action.action === 'staff_with_resources') {
      const { entries, equipment, equipment_items, vehicle } = action;
      if (equipment && equipment_items) throw new Error('Invia una sola lista di attrezzature.');
      const items = equipment_items ?? (equipment ? [equipment] : []);
      const assignees = new Set(entries.map(entry => entry.assignee_id));
      if (!items.length && !vehicle) throw new Error('Seleziona almeno un’attrezzatura o un veicolo da abbinare.');
      if (assignees.size !== entries.length) throw new Error('Seleziona ogni persona o squadra una sola volta.');
      if (items.some(item => !assignees.has(item.assignee_id)) || (vehicle && !assignees.has(vehicle.assignee_id)))
        throw new Error('Abbina ogni risorsa a una delle persone o squadre selezionate.');
      if (new Set(items.map(item => item.id)).size !== items.length
        || new Set(items.map(item => `${item.assignee_id}:${item.article_id}`)).size !== items.length)
        throw new Error('Per la stessa persona o squadra somma le quantità in una sola riga per attrezzatura.');
      const first = entries[0];
      const slots = JSON.stringify(weeklyTimeSlots(first));
      if (entries.some(entry => entry.site_id !== first.site_id || entry.work_date !== first.work_date ||
        JSON.stringify(weeklyTimeSlots(entry)) !== slots))
        throw new Error('Le assegnazioni abbinate devono avere lo stesso cantiere, giorno e orari.');
    }
    return action;
  }
  const issue = validated.error.issues[0]?.path.at(-1);
  if (issue === 'work_date' || issue === 'previous_work_date') throw new Error('Seleziona un giorno valido.');
  if (issue === 'start_time' || issue === 'end_time' || validated.error.issues[0]?.path.includes('time_slots')) throw new Error('Inserisci orari validi.');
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

export function weeklyStaffPeriods(row: { periods: readonly SiteStaffPeriod[] }, day: string) {
  return row.periods.filter(period => period.start_date <= day && period.end_date >= day);
}

export function weeklyStaffCovers(row: { periods: readonly SiteStaffPeriod[] }, day: string) {
  return row.periods.some(period => period.start_date <= day && period.end_date >= day);
}

export function weeklyVehicleIncludes(period: VehiclePeriod, workDate: string) {
  return periodsOverlap(period, weeklyDayPeriod(workDate));
}

export function weeklyDayPeriods(day: string, times?: WeeklyProgramHours): VehiclePeriod[] {
  const date = { start_date: day, end_date: day };
  const slots = weeklyTimeSlots(times);
  return slots.length ? slots.map(slot => ({ ...date, ...slot })) : [date];
}

export function weeklyDayPeriod(day: string, times?: WeeklyProgramHours): VehiclePeriod {
  return weeklyDayPeriods(day, times)[0];
}

export function isWeeklyVehicleDay(periods: readonly VehiclePeriod[], workDate: string) {
  return periods.length > 0 && periods.every(period => period.start_date === workDate && period.end_date === workDate);
}

export function weeklyEquipmentAvailable(article: WeeklyProgramArticle, bookings: readonly WeeklyProgramEquipment[],
  workDate: string, excludeId?: string, times?: WeeklyProgramHours) {
  const quantity = article.quantities_by_day?.[workDate] ?? article.quantity;
  const [whole, fraction = ''] = quantity.replace(/^-/, '').split('.');
  const balance = BigInt(whole) * 1000n + BigInt(fraction.padEnd(3, '0'));
  const available = quantity.startsWith('-') ? -balance : balance;
  const requested = weeklyTimeSlots(times);
  const windows = requested.length ? requested : [{ start_time: '00:00', end_time: '24:00' }];
  let peak = 0n;
  for (const window of windows) {
    const changes = new Map<string, bigint>();
    for (const booking of bookings) {
      if (booking.id === excludeId || booking.article_id !== article.id || booking.work_date !== workDate) continue;
      const slots = weeklyTimeSlots(booking);
      for (const slot of slots.length ? slots : [{ start_time: '00:00', end_time: '24:00' }]) {
        const from = slot.start_time < window.start_time ? window.start_time : slot.start_time;
        const to = slot.end_time > window.end_time ? window.end_time : slot.end_time;
        if (from >= to) continue;
        const quantity = parseStockQuantity(booking.quantity) ?? 0n;
        changes.set(from, (changes.get(from) ?? 0n) + quantity);
        changes.set(to, (changes.get(to) ?? 0n) - quantity);
      }
    }
    let committed = 0n;
    for (const time of [...changes.keys()].sort()) {
      committed += changes.get(time)!;
      if (committed > peak) peak = committed;
    }
  }
  return available - peak;
}
