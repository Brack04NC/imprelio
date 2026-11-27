import 'server-only';

import { z } from 'zod';
import type { database } from './backend';
import { marcheWorkbookUrl, regionalCatalogFileMaxBytes, type RegionalCatalogImportRow } from './regional-catalog-import';
import { regionalCatalogSettingsSchema, unavailableRegionalCatalogSettings } from './regional-catalog-settings';

type Database = Awaited<ReturnType<typeof database>>;

type CatalogInput = {
  region_code: string; edition: string; title: string; valid_from: string; valid_to: string;
  reuse_reference: string; format: 'csv' | 'marche_xlsx'; sha256: string; entries: RegionalCatalogImportRow[];
};

export async function readRegionalCatalogSettings(db: Database, org: string) {
  const { data, error } = await db.rpc('imprelio_regional_catalog_settings', { org });
  if (error?.code === 'PGRST202' || error?.code === '42883') return unavailableRegionalCatalogSettings;
  if (error) throw error;
  return regionalCatalogSettingsSchema.parse(data);
}

export async function setRegionalCatalogSource(db: Database, org: string, region: string, sourceUrl: string) {
  const { error } = await db.rpc('imprelio_regional_source_set', { org, selected_region: region, url: new URL(sourceUrl).href });
  if (error) throw error;
}

export async function recordMarcheCatalogCheck(db: Database, org: string, fingerprint: string) {
  const { data, error } = await db.rpc('imprelio_regional_marche_check', { org, fingerprint });
  if (error) throw error;
  return z.boolean().parse(data);
}

export async function importRegionalCatalog(db: Database, org: string, payload: CatalogInput) {
  const { data, error } = await db.rpc('imprelio_regional_catalog_import', { org, payload });
  if (error) throw error;
  return z.object({ id: z.uuid(), imported: z.boolean() }).parse(data);
}

export class CatalogDownloadError extends Error {}

export async function downloadMarcheCatalogWorkbook() {
  try {
    // Never fetch the organization-configured URL. Only the verified public artifact is a server input.
    const response = await fetch(marcheWorkbookUrl, {
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15_000),
      headers: { Range: `bytes=0-${regionalCatalogFileMaxBytes - 1}` },
    });
    if (!response.ok || !response.body) throw new CatalogDownloadError('Il portale Marche è temporaneamente non disponibile.');
    const expectedSize = Number(response.headers.get('content-length') ?? 0);
    if (expectedSize > regionalCatalogFileMaxBytes) throw new CatalogDownloadError('Il file sul portale supera il limite di importazione.');
    if (response.status === 206) {
      const range = /^bytes 0-(\d+)\/(\d+)$/.exec(response.headers.get('content-range') ?? '');
      if (!range || Number(range[1]) + 1 !== Number(range[2])) throw new CatalogDownloadError('Il portale ha restituito un file incompleto.');
    }
    const reader = response.body.getReader();
    const blocks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > regionalCatalogFileMaxBytes) {
          await reader.cancel();
          throw new CatalogDownloadError('Il file sul portale supera il limite di importazione.');
        }
        blocks.push(value);
      }
    } finally { reader.releaseLock(); }
    const file = Buffer.concat(blocks, size);
    if (file[0] !== 0x50 || file[1] !== 0x4b || file[2] !== 0x03 || file[3] !== 0x04) {
      throw new CatalogDownloadError('Il portale non ha restituito un file Excel.');
    }
    return file;
  } catch (error) {
    if (error instanceof CatalogDownloadError) throw error;
    throw new CatalogDownloadError('Non è stato possibile scaricare il file dal portale Marche. Riprova o caricalo dal computer.');
  }
}
