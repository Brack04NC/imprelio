import { z } from 'zod';
import { session } from '@/lib/backend';
import { warehouseFilters } from '@/lib/warehouse';
import { readWarehousePage, warehouseArticleOptions, warehouseRecord } from '@/lib/warehouse-backend';

const requestSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('page'), filters: warehouseFilters }),
  z.object({ mode: z.literal('options'), offset: z.number().int().nonnegative().max(2147483647) }),
  z.object({ mode: z.literal('editor'), id: z.uuid().nullable(), articles: z.boolean() }),
]);
const headers = { 'Cache-Control': 'private, no-store' };

export async function POST(request: Request) {
  const org = z.uuid().safeParse(new URL(request.url).searchParams.get('azienda'));
  const input = requestSchema.safeParse(await request.json().catch(() => null));
  if (!org.success || !input.success || request.headers.get('sec-fetch-site') === 'cross-site')
    return Response.json({ error: 'Richiesta non valida.' }, { status: 400, headers });
  const { db, identity } = await session(org.data);
  if (!db || identity?.org.id !== org.data) return Response.json({ error: 'Azienda non accessibile.' }, { status: 403, headers });
  const data = input.data;
  try {
    if (data.mode === 'page') return Response.json(await readWarehousePage(db, org.data, data.filters), { headers });
    if (data.mode === 'options') return Response.json(await warehouseArticleOptions(db, org.data, data.offset), { headers });
    const [record, articles] = await Promise.all([
      data.id ? warehouseRecord(db, org.data, data.id) : null,
      data.articles ? warehouseArticleOptions(db, org.data, 0) : { options: [], next: null },
    ]);
    if (data.id && !record) return Response.json({ error: 'La scheda non è più disponibile.' }, { status: 404, headers });
    return Response.json({ record, articles }, { headers });
  } catch {
    return Response.json({ error: 'Impossibile caricare il magazzino. Riprova.' }, { status: 503, headers });
  }
}
