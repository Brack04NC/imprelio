import { z } from 'zod';
import { isItalianRegion, type ItalianRegion } from './italian-regions.ts';

export const marcheRegionCode = '11';
export const marcheCatalogSource = 'https://www.regione.marche.it/Regione-Utile/Edilizia-e-Lavori-Pubblici/Prezzario-regionale-lavori-pubblici';

export function regionalCodeKey(value: string) {
  return value.replace(/\s+/g, '').toUpperCase();
}

const regionalCode = /^[A-Z0-9][A-Z0-9./_*-]{0,79}$/;

export const regionalRegionCodeSchema = z.custom<ItalianRegion>(value => typeof value === 'string' && isItalianRegion(value));
export const regionalCatalogSourceUrlSchema = z.url({ protocol: /^https$/, hostname: /^(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]*$/i })
  .max(500).refine(value => {
    try {
      const url = new URL(value);
      return !url.username && !url.password && !url.port;
    } catch { return false; }
  });

export const regionalCatalogEditionSchema = z.object({
  id: z.uuid(),
  region_code: regionalRegionCodeSchema,
  organization_id: z.uuid().nullish(),
  edition: z.string().min(1).max(40),
  title: z.string().min(1).max(160),
  decision: z.string().min(1).max(240),
  source_url: regionalCatalogSourceUrlSchema,
  workbook_url: regionalCatalogSourceUrlSchema,
  valid_from: z.iso.date(),
  valid_to: z.iso.date(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});

export const regionalCatalogEntrySchema = z.object({
  id: z.uuid(),
  catalog_id: z.uuid(),
  code: z.string().max(80).refine(value => regionalCode.test(regionalCodeKey(value))),
  description: z.string().min(1).max(8000),
  unit: z.string().min(1).max(40),
  price_cents: z.number().int().min(1).max(99_999_999_999),
});

export const regionalCatalogSearchSchema = z.object({
  enabled: z.boolean(),
  catalogs: z.array(regionalCatalogEditionSchema),
  catalog: regionalCatalogEditionSchema.nullable(),
  entries: z.array(regionalCatalogEntrySchema),
});

export const regionalCatalogLookupInput = z.object({
  catalog_id: z.uuid(),
  codes: z.array(z.string().max(80).transform(regionalCodeKey).refine(value => regionalCode.test(value))).max(350),
});

export const regionalCatalogLookupSchema = z.object({ entries: z.array(regionalCatalogEntrySchema) });

export type RegionalCatalogEdition = z.infer<typeof regionalCatalogEditionSchema>;
export type RegionalCatalogEntry = z.infer<typeof regionalCatalogEntrySchema>;
export type RegionalCatalogSearch = z.infer<typeof regionalCatalogSearchSchema>;

export function regionalPriceDecimal(priceCents: number) {
  const cents = BigInt(priceCents);
  return `${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`;
}
