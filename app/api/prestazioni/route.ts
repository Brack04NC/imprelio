import { type NextRequest } from 'next/server';
import { z } from 'zod';
import { session } from '@/lib/backend';
import { measuredRoutes, clientMetrics, sources } from '@/lib/performance-metrics';
import { performanceEnabled } from '@/lib/performance-rollout';

const batch = z.strictObject({
  org: z.uuid(),
  samples: z.array(z.strictObject({
    route: z.enum(measuredRoutes), name: z.enum(clientMetrics), source: z.enum(sources),
    device: z.enum(['desktop','mobile']), display: z.enum(['pwa','browser']), value: z.number().min(0).max(1e9),
  })).min(1).max(24),
});
const reply = (status: number) => new Response(null, { status, headers: { 'Cache-Control': 'private, no-store' } });
export async function POST(request: NextRequest) {
  if (request.headers.get('sec-fetch-site') === 'cross-site' ||
      URL.parse(request.headers.get('origin') || '')?.host !== request.headers.get('host') ||
      request.headers.get('content-type')?.split(';')[0] !== 'application/json') return reply(403);
  // Bound the actual body as well as Content-Length (sendBeacon may omit the latter).
  const reader = request.body?.getReader();
  if (!reader) return reply(400);
  let bytes = 0;
  const chunks = [];
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > 8192) { await reader.cancel(); return reply(413); }
    chunks.push(value);
  }
  let input: unknown;
  try { input = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return reply(400); }
  const parsed = batch.safeParse(input);
  if (!parsed.success) return reply(400);
  if (!performanceEnabled('misure', parsed.data.org)) return reply(204);
  const { identity } = await session(parsed.data.org);
  if (identity?.org.id !== parsed.data.org) return reply(403);
  console.info(JSON.stringify({ event: 'imprelio.performance', samples: parsed.data.samples }));
  return reply(204);
}
