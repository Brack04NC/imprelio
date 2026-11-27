import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { session } from '@/lib/backend';
import { disabledRegionalCatalog, lookupRegionalCatalog, searchRegionalCatalog } from '@/lib/regional-pricing-backend';
import { marcheRegionCode, regionalCatalogLookupInput } from '@/lib/regional-pricing';

const headers = { 'Cache-Control': 'no-store' };
const searchInput = z.object({
  region: z.string().regex(/^(0[1-9]|1[0-9]|20)$/),
  edition: z.uuid().nullable(),
  query: z.string().trim().max(140),
});

function fail(error: string, status: number) {
  return NextResponse.json({ error }, { status, headers });
}

function fromFailure(failure: unknown) {
  const code = (failure as { code?: string } | null)?.code;
  if (code === '42501') return fail('Accesso al prezzario regionale non disponibile.', 403);
  if (code === '22023') return fail('Parametri del prezzario non validi.', 400);
  if (code === 'P0002' || code === '42883' || code === 'PGRST202') return fail('Edizione del prezzario non disponibile.', 404);
  return fail('Il prezzario regionale non è disponibile. Riprova.', 500);
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const org = z.uuid().safeParse(params.get('azienda'));
  const input = searchInput.safeParse({ region: params.get('regione') ?? marcheRegionCode,
    edition: params.get('edizione'), query: params.get('q') ?? '' });
  if (!org.success || !input.success) return fail('Parametri del prezzario non validi.', 400);

  try {
    const { db, identity } = await session(org.data);
    if (!identity || identity.org.id !== org.data) return fail('Azienda non accessibile.', 403);
    if (!db) return NextResponse.json(disabledRegionalCatalog, { headers });
    const { region, edition, query } = input.data;
    return NextResponse.json(await searchRegionalCatalog(db, identity.org.id, region, edition, query), { headers });
  } catch (failure) { return fromFailure(failure); }
}

export async function POST(request: NextRequest) {
  if (request.headers.get('sec-fetch-site') === 'cross-site' ||
    request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') return fail('Richiesta non valida.', 400);
  const org = z.uuid().safeParse(request.nextUrl.searchParams.get('azienda'));
  const input = regionalCatalogLookupInput.safeParse(await request.json().catch(() => null));
  if (!org.success || !input.success) return fail('Parametri del prezzario non validi.', 400);

  try {
    const { db, identity } = await session(org.data);
    if (!db || !identity || identity.org.id !== org.data) return fail('Azienda non accessibile.', 403);
    return NextResponse.json(await lookupRegionalCatalog(db, identity.org.id, input.data.catalog_id, input.data.codes), { headers });
  } catch (failure) { return fromFailure(failure); }
}
