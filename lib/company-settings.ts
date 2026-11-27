import { z } from 'zod';
import type { Organization } from './domain.ts';

const email = z.string().trim().toLowerCase().max(254).pipe(z.union([z.literal(''), z.email()]));
export const companySettingsSchema = z.strictObject({
  legal_name: z.string().trim().min(1).max(140),
  vat_number: z.string().trim().transform(value => value.replace(/^IT(?=[0-9]{11}$)/i, '')).pipe(z.string().regex(/^(?:[0-9]{11})?$/)),
  tax_code: z.string().trim().toUpperCase().pipe(z.string().regex(/^(?:[0-9]{11}|[A-Z0-9]{16})?$/)),
  address: z.string().trim().max(250),
  email, pec: email,
  phone: z.string().trim().max(50).regex(/^(?:(?=.*[0-9])[+0-9() ./-]+)?$/),
  sdi_code: z.string().trim().toUpperCase().pipe(z.string().regex(/^(?:[A-Z0-9]{6,7})?$/)),
});
const revision = z.iso.datetime({ offset: true }).nullable();
export const companySettingsRecordSchema = companySettingsSchema.extend({ updated_at: revision });
export const companySettingsSaveSchema = z.strictObject({ profile: companySettingsSchema, expected_updated_at: revision });
export type CompanySettingsInput = z.infer<typeof companySettingsSchema>;
export type CompanySettingsRecord = z.infer<typeof companySettingsRecordSchema>;

export function emptyCompanySettings(name: string): CompanySettingsRecord {
  return { legal_name: name, vat_number: '', tax_code: '', address: '', email: '', pec: '', phone: '', sdi_code: '', updated_at: null };
}

type Company = Pick<Organization, 'id' | 'name'>;
export const companySettingsDemoKey = (id: string) => 'imprelio-company-settings-v1:' + id;
export function readDemoCompanySettings(org: Company): CompanySettingsRecord {
  const raw = localStorage.getItem(companySettingsDemoKey(org.id));
  if (raw === null) return emptyCompanySettings(org.name);
  const result = companySettingsRecordSchema.safeParse(JSON.parse(raw));
  if (!result.success) throw new Error('I dati aziendali salvati nel browser non sono leggibili.');
  return result.data;
}

export const companySettingsConflictMessage = 'Un altro amministratore ha aggiornato questi dati. Ricarica la scheda prima di salvare.';
export function saveDemoCompanySettings(org: Company, profile: CompanySettingsInput, expected: string | null) {
  const { updated_at, ...previous } = readDemoCompanySettings(org);
  if (updated_at && JSON.stringify(previous) === JSON.stringify(profile)) return { ...previous, updated_at };
  if (expected !== updated_at) throw new Error(companySettingsConflictMessage);
  const stamp = Math.max(Date.now(), updated_at ? Date.parse(updated_at) + 1 : 0);
  const saved = { ...profile, updated_at: new Date(stamp).toISOString() };
  localStorage.setItem(companySettingsDemoKey(org.id), JSON.stringify(saved));
  return saved;
}
