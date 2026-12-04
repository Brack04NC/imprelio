import { z } from 'zod';
import type { Organization } from './domain.ts';

const email = z.string().trim().toLowerCase().max(254).pipe(z.union([z.literal(''), z.email()]));
const phone = z.string().trim().max(50).regex(/^(?:(?=.*[0-9])[+0-9() ./-]+)?$/);
export const maxAdditionalCompanyPhones = 12;
const website = z.string().trim().max(500).transform((value, ctx) => {
  if (!value) return '';
  try {
    if (/[\s\\\p{Cc}]/u.test(value)) throw new Error();
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : 'https://' + value);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password
      || !/^[a-z0-9_-]+(?:\.[a-z0-9_-]+)+\.?$/i.test(url.hostname) || url.href.length > 500) throw new Error();
    return url.href;
  } catch {
    ctx.addIssue({ code: 'custom', message: 'Inserisci un sito web valido.' });
    return z.NEVER;
  }
});
const contactDetails = {
  additional_phones: z.array(phone.refine(Boolean)).max(maxAdditionalCompanyPhones),
  website,
  operational_address: z.string().trim().max(250),
  legal_representative: z.string().trim().max(140),
  rea_number: z.string().trim().toUpperCase().max(40).regex(/^[A-Z0-9 ./-]*$/),
};

const companySettingsBaseSchema = z.strictObject({
  legal_name: z.string().trim().min(1).max(140),
  vat_number: z.string().trim().transform(value => value.replace(/^IT(?=[0-9]{11}$)/i, '')).pipe(z.string().regex(/^(?:[0-9]{11})?$/)),
  tax_code: z.string().trim().toUpperCase().pipe(z.string().regex(/^(?:[0-9]{11}|[A-Z0-9]{16})?$/)),
  address: z.string().trim().max(250),
  email, pec: email,
  phone,
  sdi_code: z.string().trim().toUpperCase().pipe(z.string().regex(/^(?:[A-Z0-9]{6,7})?$/)),
});
export const companySettingsSchema = companySettingsBaseSchema.extend({
  additional_phones: contactDetails.additional_phones.default([]),
  website: contactDetails.website.default(''),
  operational_address: contactDetails.operational_address.default(''),
  legal_representative: contactDetails.legal_representative.default(''),
  rea_number: contactDetails.rea_number.default(''),
});
const companySettingsUpdateSchema = companySettingsBaseSchema.extend({
  additional_phones: contactDetails.additional_phones.optional(),
  website: contactDetails.website.optional(),
  operational_address: contactDetails.operational_address.optional(),
  legal_representative: contactDetails.legal_representative.optional(),
  rea_number: contactDetails.rea_number.optional(),
});
export const companySettingsLegacyColumns = 'legal_name,vat_number,tax_code,address,email,pec,phone,sdi_code,updated_at';
export const companySettingsColumns = `${companySettingsLegacyColumns},additional_phones,website,operational_address,legal_representative,rea_number` as const;

const revision = z.iso.datetime({ offset: true }).nullable();
export const companySettingsRecordSchema = companySettingsSchema.extend({ updated_at: revision });
export const companySettingsSaveSchema = z.strictObject({ profile: companySettingsUpdateSchema, expected_updated_at: revision });
export type CompanySettingsInput = z.infer<typeof companySettingsSchema>;
export type CompanySettingsRecord = z.infer<typeof companySettingsRecordSchema>;

export function emptyCompanySettings(name: string): CompanySettingsRecord {
  return { legal_name: name, vat_number: '', tax_code: '', address: '', email: '', pec: '', phone: '', sdi_code: '',
    additional_phones: [], website: '', operational_address: '', legal_representative: '', rea_number: '', updated_at: null };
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
