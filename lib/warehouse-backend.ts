import 'server-only';
import type { database } from './backend';
import { optionPageSize, type OptionPage } from './option-pages';
import type { OperationRecord } from './operation-types';
import type { WarehouseFilters, WarehousePage } from './warehouse';

type Database = Awaited<ReturnType<typeof database>>;

export async function readWarehousePage(db: Database, org: string, f: WarehouseFilters) {
  const { data, error } = await db.rpc('imprelio_warehouse_page', { org, item_kind: f.kind, fleet: f.fleet,
    archived_view: f.archive, site_filter: f.site, vehicle_filter: f.vehicle, selected_id: f.selected, needle: f.query,
    state_filter: f.status, page_no: f.page, today: f.today, article_filter: f.article });
  if (error) throw error;
  return data as WarehousePage;
}

export async function warehouseRecord(db: Database, org: string, id: string) {
  const { data, error } = await db.from('operation_records')
    .select('id,kind,title,status,site_id,record_date,updated_at,archived,fields,lines')
    .eq('organization_id', org).in('kind', ['article', 'movement']).eq('id', id).maybeSingle();
  if (error) throw error;
  return data as OperationRecord | null;
}

export async function warehouseArticleOptions(db: Database, org: string, offset: number): Promise<OptionPage> {
  const { data, error } = await db.from('operation_records').select('id,title,unit:fields->>unit')
    .eq('organization_id', org).eq('kind', 'article').eq('archived', false)
    .or('fields->>category.is.null,fields->>category.neq.vehicles').order('id').range(offset, offset + optionPageSize - 1)
    .overrideTypes<{ id: string; title: string; unit: string | null }[], { merge: false }>();
  if (error) throw error;
  return { options: data.map(row => ({ value: row.id, label: [row.title, row.unit].filter(Boolean).join(' · ') })),
    next: data.length === optionPageSize ? offset + optionPageSize : null };
}
