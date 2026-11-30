import { z } from 'zod';
import { calendarDays, calendarLabel, calendarRange, calendarSelection } from './calendar.ts';
import { plusDays, siteStates } from './domain.ts';
import { isItalianRegion, type ItalianRegion } from './italian-regions.ts';
import { parseStockQuantity } from './operation-resources.ts';
import { maxSiteStaffPeriods, siteStaffAssignmentSchema, type SiteStaffAssignment } from './site-staff-assignments.ts';
import { vehiclePeriodSchema, periodsOverlap, type VehiclePeriod } from './vehicle-periods.ts';

const id = z.uuid().toLowerCase();
const date = z.iso.date().refine(value => value >= '0001-01-01');
const version = z.iso.datetime({ offset: true });
const quantity = z.string().trim().transform(value => value.replace(',', '.')).refine(value => (parseStockQuantity(value) ?? 0n) > 0n);
const dayTarget = { work_date: date, site_id: id, assignee_id: id };
const equipment = z.object({ id, ...dayTarget, article_id: id, quantity, updated_at: version });
const expected = { expected_updated_at: version.nullable() };

const staffSave = z.strictObject({ action: z.literal('staff_save'), ...dayTarget, ...expected });
export const maxWeeklyStaffEntries = 100;
const weeklyProgramActions = z.discriminatedUnion('action', [
  staffSave,
  z.strictObject({ action: z.literal('staff_remove'), ...dayTarget, ...expected }),
  z.strictObject({ action: z.literal('staff_batch'), entries: z.array(staffSave).min(1).max(maxWeeklyStaffEntries) }),
  z.strictObject({ action: z.literal('equipment_save'), id, ...dayTarget, article_id: id, quantity, ...expected }),
  z.strictObject({ action: z.literal('equipment_remove'), id, ...expected }),
  z.strictObject({ action: z.literal('vehicle_save'), id, work_date: date, site_id: id, assignee_id: id.nullable(), vehicle_id: id, ...expected }),
  z.strictObject({ action: z.literal('vehicle_remove'), id, work_date: date, ...expected }),
]);
export type WeeklyProgramAction = z.infer<typeof weeklyProgramActions>;

const stock = z.string().regex(/^-?\d+(?:\.\d{1,3})?$/);
const article = z.object({ id, title: z.string(), unit: z.string(), quantity: stock, available: z.boolean().optional() });
const vehicle = z.object({
  id, title: z.string(), status: z.string(), kind: z.literal('article'),
  archived: z.boolean(), fields: z.record(z.string(), z.string()),
});
const vehicleAssignment = z.object({
  id, vehicle_id: id, site_id: id.nullable(), assignee_id: id.nullable(),
  periods: z.array(vehiclePeriodSchema).min(1), updated_at: version,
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

export function validateWeeklyProgramAction(raw: unknown): WeeklyProgramAction {
  const validated = weeklyProgramActions.safeParse(raw);
  if (validated.success) return validated.data;
  const issue = validated.error.issues[0]?.path.at(-1);
  if (issue === 'work_date') throw new Error('Seleziona un giorno valido.');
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

type StaffPeriod = SiteStaffAssignment['periods'][number];
export function weeklyStaffCovers(row: { periods: readonly StaffPeriod[] }, day: string) {
  return row.periods.some(period => period.start_date <= day && period.end_date >= day);
}

function adjustStaffDay(periods: readonly StaffPeriod[], day: string, add: boolean): StaffPeriod[] {
  if (add) return [...periods, { start_date: day, end_date: day }];
  return periods.flatMap(period => {
    if (day < period.start_date || day > period.end_date) return [period];
    const remaining = [];
    if (period.start_date < day) remaining.push({ start_date: period.start_date, end_date: plusDays(day, -1) });
    if (day < period.end_date) remaining.push({ start_date: plusDays(day, 1), end_date: period.end_date });
    return remaining;
  });
}

export function updateWeeklyStaffDays(periods: readonly StaffPeriod[], days: readonly string[], add: boolean) {
  const changes = [...new Set(days)].filter(day => weeklyStaffCovers({ periods }, day) !== add);
  if (!changes.length) return [...periods];
  const intervals = changes.reduce((current, day) => adjustStaffDay(current, day, add), [...periods]);
  intervals.sort((a, b) => a.start_date.localeCompare(b.start_date));
  const merged: StaffPeriod[] = [];
  for (const period of intervals) {
    const previous = merged.at(-1);
    if (previous && period.start_date === plusDays(previous.end_date, 1)) previous.end_date = period.end_date;
    else merged.push({ ...period });
  }
  if (merged.length > maxSiteStaffPeriods) throw new Error(`Puoi salvare fino a ${maxSiteStaffPeriods} periodi per assegnazione.`);
  return merged;
}

export function weeklyVehicleIncludes(period: VehiclePeriod, workDate: string) {
  return periodsOverlap(period, { start_date: workDate, end_date: workDate });
}

export function isWeeklyVehicleDay(periods: readonly VehiclePeriod[], workDate: string) {
  return periods.length === 1 && periods[0].start_date === workDate && periods[0].end_date === workDate
    && !periods[0].start_time && !periods[0].end_time;
}

export function weeklyEquipmentAvailable(article: WeeklyProgramArticle, bookings: readonly WeeklyProgramEquipment[], workDate: string, excludeId?: string) {
  const [whole, fraction = ''] = article.quantity.replace(/^-/, '').split('.');
  const balance = BigInt(whole) * 1000n + BigInt(fraction.padEnd(3, '0'));
  let available = article.quantity.startsWith('-') ? -balance : balance;
  for (const booking of bookings) {
    if (booking.id !== excludeId && booking.article_id === article.id && booking.work_date === workDate) {
      available -= parseStockQuantity(booking.quantity) ?? 0n;
    }
  }
  return available;
}
