import { z } from 'zod';
import { plusDays } from './domain.ts';

const id = z.uuid().toLowerCase();
const date = z.iso.date().refine(value => value >= '0001-01-01');
const timestamp = z.iso.datetime({ offset: true });
const maxArea = 100_000_000;
const maxRate = 1_000_000;
export const maxScaffoldExtensions = 100;
export const scaffoldExpiryDays = 7;
export const scaffoldRecordColumns = 'id,site_id,label,area_hundredths,planned_mount_on,mounted_on,dismantled_on,rental_start_on,rental_end_on,monthly_rate_cents,notes,extensions,removed_at,created_at,updated_at';

const text = (limit: number) => z.string().trim().refine(value => [...value].length <= limit);
const fields = {
  label: text(160).min(1),
  area_hundredths: z.int().min(1).max(maxArea),
  planned_mount_on: date.nullable(),
  mounted_on: date.nullable(),
  dismantled_on: date.nullable(),
  rental_start_on: date.nullable(),
  rental_end_on: date.nullable(),
  monthly_rate_cents: z.int().nonnegative().max(maxRate).nullable(),
  notes: text(2000),
};
const extension = z.object({
  previous_end_on: date, end_on: date, note: z.string(), extended_at: timestamp,
}).refine(value => value.end_on > value.previous_end_on);
const version = { id, expected_updated_at: timestamp };
const actions = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('save'), id, expected_updated_at: timestamp.nullable(), ...fields }),
  z.strictObject({ action: z.literal('extend'), ...version, end_on: date, note: text(500) }),
  z.strictObject({ action: z.literal('remove'), ...version }),
  z.strictObject({ action: z.literal('restore'), ...version }),
]);

export const scaffoldRecordSchema = z.object({
  id, site_id: id, ...fields, label: z.string(), notes: z.string(),
  extensions: z.array(extension).max(maxScaffoldExtensions),
  removed_at: timestamp.nullable(), created_at: timestamp, updated_at: timestamp,
});
export type ScaffoldRecord = z.infer<typeof scaffoldRecordSchema>;
export type ScaffoldAction = z.infer<typeof actions>;

const inputErrors: Record<string, string> = {
  label: 'Indica la zona o la facciata del ponteggio.',
  area_hundredths: 'Inserisci una superficie maggiore di zero con al massimo due decimali.',
  monthly_rate_cents: 'Inserisci un canone in euro con al massimo due decimali.',
  notes: 'Le note possono contenere fino a 2.000 caratteri.',
  note: 'La nota della proroga può contenere fino a 500 caratteri.',
  expected_updated_at: 'Aggiorna il registro prima di modificare questa scheda.',
};

export function validateScaffoldAction(raw: unknown, today: string): ScaffoldAction {
  const parsed = actions.safeParse(raw);
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0];
    const message = typeof field === 'string' ? inputErrors[field] : undefined;
    throw new Error(message || 'Controlla le date e i dati del ponteggio.');
  }
  const input = parsed.data;
  if (input.action !== 'save') return input;
  const { mounted_on, dismantled_on, rental_start_on, rental_end_on, monthly_rate_cents } = input;
  if ((mounted_on && mounted_on > today) || (dismantled_on && dismantled_on > today))
    throw new Error('Montaggio e smontaggio effettivi devono avere una data odierna o precedente.');
  if (dismantled_on && (!mounted_on || dismantled_on < mounted_on))
    throw new Error('Lo smontaggio deve coincidere con il montaggio effettivo o avvenire dopo.');
  if (Boolean(rental_start_on) !== Boolean(rental_end_on))
    throw new Error('Indica sia l’inizio sia la scadenza del noleggio.');
  if (rental_start_on && rental_end_on && rental_end_on < rental_start_on)
    throw new Error('La scadenza del noleggio deve coincidere con l’inizio o essere successiva.');
  if (monthly_rate_cents !== null && !rental_start_on)
    throw new Error('Indica le date di noleggio prima di inserire il canone.');
  return input;
}

export function scaffoldStatus(row: Pick<ScaffoldRecord, 'mounted_on' | 'dismantled_on'>) {
  if (row.dismantled_on) return 'dismantled';
  return row.mounted_on ? 'mounted' : 'planned';
}

export function scaffoldExpiry(row: Pick<ScaffoldRecord, 'rental_end_on' | 'dismantled_on' | 'removed_at'>, today: string) {
  const end = row.rental_end_on;
  if (!end || row.dismantled_on || row.removed_at) return null;
  if (end < today) return 'overdue';
  if (end === today) return 'due';
  return end <= plusDays(today, scaffoldExpiryDays) ? 'soon' : 'upcoming';
}

export function scaffoldMonthlyCents(row: Pick<ScaffoldRecord, 'area_hundredths' | 'monthly_rate_cents'>) {
  return row.monthly_rate_cents === null ? null : Math.floor((row.area_hundredths * row.monthly_rate_cents + 50) / 100);
}

const areaFormat = new Intl.NumberFormat('it-IT', { maximumFractionDigits: 2 });
const currencyFormat = new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' });

export function formatScaffoldArea(hundredths: number) {
  return areaFormat.format(hundredths / 100);
}

export function formatScaffoldMoney(cents: number) {
  return currencyFormat.format(cents / 100);
}

function parseHundredths(value: string) {
  const input = value.trim();
  const italian = /^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(input);
  const match = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(italian ? input.replaceAll('.', '') : input);
  return match ? Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0')) : null;
}

export function parseScaffoldArea(value: string) {
  const amount = parseHundredths(value);
  return amount !== null && amount > 0 && amount <= maxArea ? amount : null;
}

export function parseScaffoldRate(value: string) {
  const amount = parseHundredths(value);
  return amount !== null && amount <= maxRate ? amount : null;
}
