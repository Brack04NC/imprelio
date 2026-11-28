import { z } from 'zod';
import type { OperationRecord } from './operation-types.ts';

const optionalId = z.uuid().nullable();
export const warehouseFilters = z.object({
  kind: z.enum(['article', 'movement']), fleet: z.boolean(), archive: z.boolean().nullable(),
  site: optionalId, vehicle: optionalId, article: optionalId.default(null), selected: optionalId, query: z.string(), status: z.string().max(64),
  page: z.number().int().min(1).max(2147483647), today: z.iso.date(),
});
export type WarehouseFilters = z.infer<typeof warehouseFilters>;
export type WarehousePage = {
  records: OperationRecord[]; related: OperationRecord[]; balances: Record<string, string>;
  active: number; archived: number; total: number; page: number; archive: boolean;
  linkedArticle: { id: string; title: string } | null;
  hasArticles: boolean; linkedRecord: boolean; linkedVehicle: { id: string; title: string; archived: boolean } | null;
};
export function warehouseStart(today: string, query: { tipo?: string; veicolo?: string; scheda?: string; cantiere?: string; articolo?: string }): WarehouseFilters {
  const id = (input: unknown) => {
    const value = z.uuid().safeParse(input);
    return value.success ? value.data.toLowerCase() : null;
  };
  const vehicle = id(query.veicolo);
  const kind = !vehicle && query.tipo === 'movement' ? 'movement' : 'article';
  return { kind, fleet: !!vehicle || query.tipo === 'veicoli', vehicle, article: kind === 'movement' ? id(query.articolo) : null, selected: id(query.scheda),
    site: kind === 'movement' ? id(query.cantiere) : null, query: '', status: '', archive: null, page: 1, today };
}
export function warehouseKey(input: WarehouseFilters) {
  return JSON.stringify([input.kind, input.fleet, input.archive, input.site, input.vehicle, input.article, input.selected,
    input.query.trim(), input.status, input.page, input.today]);
}
