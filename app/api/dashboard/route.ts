import { z } from 'zod';
import { session } from '@/lib/backend';
import { romeDate } from '@/lib/domain';
import { readWidgetPreview, widgetOptions } from '@/lib/dashboard-preview-backend';
import { maxDashboardWidgets, widgetDataKey, widgetRequestSchema } from '@/lib/home-dashboard';

const schema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('preview'), widgets: z.array(widgetRequestSchema).max(maxDashboardWidgets) }),
  z.object({ mode: z.literal('options'), kind: widgetRequestSchema.shape.kind, offset: z.number().int().nonnegative().max(2147483647).default(0) }),
]);
const headers = { 'Cache-Control': 'private, no-store' };

export async function POST(request: Request) {
  const org = z.uuid().safeParse(new URL(request.url).searchParams.get('azienda'));
  const input = schema.safeParse(await request.json().catch(() => null));
  if (!org.success || !input.success || request.headers.get('sec-fetch-site') === 'cross-site')
    return Response.json({ error: 'Richiesta non valida.' }, { status: 400, headers });
  const { db, identity } = await session(org.data);
  if (!db || identity?.org.id !== org.data) return Response.json({ error: 'Azienda non accessibile.' }, { status: 403, headers });
  const today = romeDate();
  if (input.data.mode === 'options') {
    try { return Response.json(await widgetOptions(db, org.data, today, input.data.kind, input.data.offset), { headers }); }
    catch { return Response.json({ error: 'Impossibile caricare le opzioni.' }, { status: 503, headers }); }
  }
  const unique = new Map(input.data.widgets.map(widget => [widgetDataKey(widget), widget]));
  const entries = await Promise.all([...unique].map(async ([key, widget]) => {
    try { return [key, await readWidgetPreview(db, org.data, today, widget)] as const; }
    catch { return [key, null] as const; }
  }));
  return Response.json(Object.fromEntries(entries), { headers });
}
