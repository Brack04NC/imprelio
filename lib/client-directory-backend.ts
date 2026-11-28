import 'server-only';

import type { database } from './backend';
import { clientSearchKey, paginateClients, readClientDirectory, type ClientPage } from './client-directory';
import { performanceEnabled } from './performance-rollout';

export async function readClientPage(db: Awaited<ReturnType<typeof database>>, org: string, search: string,
  page: number, selectedId: string | null): Promise<ClientPage> {
  if (performanceEnabled('clienti', org)) {
    const { data, error } = await db.rpc('imprelio_client_page', {
      org, search_term: clientSearchKey(search), requested_page: page, selected_client: selectedId,
    });
    if (!error) return data as ClientPage;
    if (!['PGRST202', '42883'].includes(error.code)) throw error;
  }
  return paginateClients(await readClientDirectory(db, org), search, page, selectedId);
}
