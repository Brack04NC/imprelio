import { z } from 'zod';
import { formatDate, plusDays } from './domain.ts';

export const maxVehiclePeriods = 50;
const date = z.iso.date().refine(value => value >= '0001-01-01');
const hour = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const vehiclePeriodSchema = z.strictObject({
  start_date: date, end_date: date, start_time: hour.optional(), end_time: hour.optional(),
});
export type VehiclePeriod = z.infer<typeof vehiclePeriodSchema>;

const romeClock = new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const offsets = new Intl.DateTimeFormat('en', { timeZone: 'Europe/Rome', timeZoneName: 'longOffset' });
export function romeTime(now = new Date()) { return romeClock.format(now); }

// Both offsets around a clock change are possible. A gap has no matching instant
// and a repeated local minute has two. SQL applies the same rule in Europe/Rome.
function offsetAt(instant: number) {
  const zone = offsets.formatToParts(instant).find(part => part.type === 'timeZoneName')?.value ?? '';
  const match = /^GMT([+-])(\d\d):(\d\d)(?::(\d\d))?$/.exec(zone);
  if (!match) return 0;
  return (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 3600 + Number(match[3]) * 60 + Number(match[4] ?? 0)) * 1000;
}

function uniqueRomeMinute(day: string, time: string) {
  const local = Date.parse(day + 'T' + time + ':00Z');
  const before = offsetAt(local - 86_400_000);
  const after = offsetAt(local + 86_400_000);
  return [...new Set([before, after])].filter(offset => offsetAt(local - offset) === offset).length === 1;
}

export function vehiclePeriodStart(period: VehiclePeriod) { return period.start_date + 'T' + (period.start_time ?? '00:00'); }
export function vehiclePeriodEnd(period: VehiclePeriod) { return period.end_date + 'T' + (period.end_time ?? '24:00'); }

export function periodsOverlap(first: VehiclePeriod, second: VehiclePeriod) {
  return vehiclePeriodStart(first) < vehiclePeriodEnd(second) && vehiclePeriodStart(second) < vehiclePeriodEnd(first);
}

export function vehiclePeriodState(period: VehiclePeriod, today: string, time = '00:00'): 'scheduled' | 'active' | 'past' {
  const now = today + 'T' + time;
  if (now < vehiclePeriodStart(period)) return 'scheduled';
  return now < vehiclePeriodEnd(period) ? 'active' : 'past';
}

export function validateVehiclePeriod(period: VehiclePeriod) {
  if (!vehiclePeriodSchema.safeParse(period).success) throw new Error('Inserisci date e orari validi.');
  if (Boolean(period.start_time) !== Boolean(period.end_time)) throw new Error('Inserisci entrambi gli orari della fascia.');
  if (vehiclePeriodStart(period) >= vehiclePeriodEnd(period)) throw new Error('La fine del periodo deve essere successiva all’inizio.');
  if (period.start_time && period.end_time && (!uniqueRomeMinute(period.start_date, period.start_time) || !uniqueRomeMinute(period.end_date, period.end_time))) {
    throw new Error('L’orario scelto coincide con il cambio dell’ora in Italia. Scegli un orario univoco.');
  }
  return period;
}

export function repeatVehiclePeriod(start: string, end: string, startTime: string, endTime: string, weekdays: readonly number[]) {
  if (!date.safeParse(start).success || !date.safeParse(end).success || end < start) throw new Error('Controlla le date della ripetizione.');
  if (!hour.safeParse(startTime).success || !hour.safeParse(endTime).success || startTime === endTime) throw new Error('Inserisci due orari diversi per la fascia ripetuta.');
  const selected = new Set(weekdays.filter(value => Number.isInteger(value) && value >= 0 && value <= 6));
  if (!selected.size) throw new Error('Seleziona almeno un giorno della settimana.');
  const periods: VehiclePeriod[] = [];
  for (let day = start; ; day = plusDays(day, 1)) {
    if (selected.has(new Date(day + 'T12:00:00Z').getUTCDay())) {
      if (periods.length >= maxVehiclePeriods) throw new Error('Puoi salvare fino a 50 periodi per assegnazione.');
      const endDate = endTime < startTime ? plusDays(day, 1) : day;
      periods.push(validateVehiclePeriod({ start_date: day, end_date: endDate, start_time: startTime, end_time: endTime }));
    }
    if (day === end) break;
  }
  if (!periods.length) throw new Error('Il periodo scelto non comprende i giorni selezionati.');
  return periods;
}

export function describeVehiclePeriod(period: VehiclePeriod) {
  const label = (value: string) => formatDate(value, { day: 'numeric', month: 'short', year: 'numeric' });
  if (!period.start_time) return period.start_date === period.end_date ? label(period.start_date) : label(period.start_date) + ' – ' + label(period.end_date);
  return period.start_date === period.end_date ? label(period.start_date) + ' · ' + period.start_time + '–' + period.end_time
    : label(period.start_date) + ' ' + period.start_time + ' – ' + label(period.end_date) + ' ' + period.end_time;
}
