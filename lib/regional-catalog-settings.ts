import { z } from 'zod';
import { regionalCatalogEditionSchema, regionalCatalogSourceUrlSchema, regionalRegionCodeSchema } from './regional-pricing.ts';

const fingerprint = z.string().regex(/^[0-9a-f]{64}$/);
const dateTime = z.iso.datetime({ offset: true });

export const regionalCatalogSettingsSchema = z.object({
  available: z.boolean(),
  enabled: z.boolean(),
  sources: z.array(z.object({
    region_code: regionalRegionCodeSchema,
    source_url: regionalCatalogSourceUrlSchema,
    updated_at: dateTime,
    last_checked_at: dateTime.nullable(),
    last_checked_sha256: fingerprint.nullable(),
    last_checked_matches: z.boolean().nullable(),
  })),
  catalogs: z.array(regionalCatalogEditionSchema.extend({
    organization_id: z.uuid().nullable(),
    imported_at: dateTime,
    published_at: dateTime,
    entries_count: z.number().int().nonnegative(),
  })),
});

export type RegionalCatalogSettingsData = z.infer<typeof regionalCatalogSettingsSchema>;

export const unavailableRegionalCatalogSettings: RegionalCatalogSettingsData = {
  available: false, enabled: false, sources: [], catalogs: [],
};

export const regionalReuseReferenceSchema = z.string().trim().min(1).max(700);

export const regionalCatalogSettingsAction = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('source'), region_code: regionalRegionCodeSchema, source_url: regionalCatalogSourceUrlSchema }),
  z.strictObject({ action: z.literal('verify') }),
  z.strictObject({ action: z.literal('reload'), reuse_reference: regionalReuseReferenceSchema }),
]);

export const regionalCsvEditionInput = z.object({
  edition: z.string().trim().min(1).max(40), valid_from: z.iso.date(), valid_to: z.iso.date(),
}).refine(value => value.valid_from <= value.valid_to, { message: 'Periodo di validità non valido.' });

export const marcheCatalogEditionInput = { edition: '2026', valid_from: '2026-07-01', valid_to: '2026-12-31' } as const;
