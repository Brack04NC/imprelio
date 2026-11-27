import 'server-only';

import type { database } from './backend';
import { regionalCatalogLookupSchema, regionalCatalogSearchSchema, type RegionalCatalogSearch } from './regional-pricing';

type Database = Awaited<ReturnType<typeof database>>;

export const disabledRegionalCatalog: RegionalCatalogSearch = { enabled: false, catalogs: [], catalog: null, entries: [] };

export async function searchRegionalCatalog(db: Database, org: string, region: string, edition: string | null, query: string) {
  const { data, error } = await db.rpc('imprelio_regional_catalog_search', {
    org, region, requested_edition: edition, needle: query,
  });
  if (error?.code === '42883' || error?.code === 'PGRST202') return disabledRegionalCatalog;
  if (error) throw error;
  return regionalCatalogSearchSchema.parse(data);
}

export async function lookupRegionalCatalog(db: Database, org: string, edition: string, codes: string[]) {
  const { data, error } = await db.rpc('imprelio_regional_catalog_lookup', {
    org, requested_edition: edition, codes: [...new Set(codes)],
  });
  if (error) throw error;
  return regionalCatalogLookupSchema.parse(data);
}
