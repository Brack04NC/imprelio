import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { session } from '@/lib/backend';
import { romeDate } from '@/lib/domain';
import { scaffoldRecordColumns, scaffoldRecordSchema, validateScaffoldAction, type ScaffoldRecord } from '@/lib/site-scaffolds';

const headers = { 'Cache-Control': 'private, no-store' };
const id = z.uuid().toLowerCase();
const scope = z.object({ org: id, site: id });
const pageSize = 250;

function failure(error: string, status: number, code?: string) {
  return NextResponse.json({ error, code }, { status, headers });
}

async function access(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const parsed = scope.safeParse({ org: params.get('azienda'), site: params.get('cantiere') });
  if (!parsed.success) return { response: failure('Seleziona un’azienda e un cantiere validi.', 400) };
  const { org, site } = parsed.data;
  const { db, identity } = await session(org);
  if (!db || identity?.org.id !== org) return { response: failure('Azienda non accessibile.', 403) };
  return { db, org, site };
}

function databaseFailure(error: unknown, writing = false) {
  const detail = error as { code?: string; message?: string } | null;
  switch (detail?.code) {
    case 'PGRST202':
    case 'PGRST205':
    case '42883':
    case '42P01':
      return failure('Il registro ponteggi richiede la migrazione Supabase 052.', 503, 'migration_missing');
    case 'PT409':
      return failure(detail.message || 'Il registro è cambiato. Aggiorna i dati prima di riprovare.', 409, 'stale_record');
    case '23505':
      return failure('Questa registrazione esiste già. Aggiorna il registro prima di riprovare.', 409, 'stale_record');
    case 'P0002':
    case '23503':
      return failure('Cantiere o registrazione non disponibile.', 404);
    case '22023':
    case '23514':
      return failure(detail.code === '22023' && detail.message ? detail.message : 'Controlla date e dati della registrazione.', 400);
    case '42501':
      return failure('Azienda non accessibile.', 403);
    default:
      return failure(writing ? 'Impossibile salvare la registrazione. Riprova.' : 'Impossibile caricare il registro. Riprova.', 500);
  }
}

export async function GET(request: NextRequest) {
  try {
    const context = await access(request);
    if (context.response) return context.response;
    const { db, org, site } = context;
    const records: ScaffoldRecord[] = [];
    let after: string | undefined;
    for (;;) {
      const page = db.from('site_scaffold_records').select(scaffoldRecordColumns)
        .eq('organization_id', org).eq('site_id', site).order('id').limit(pageSize);
      if (after) page.gt('id', after);
      const { data, error } = await page.abortSignal(request.signal);
      if (error) return databaseFailure(error);
      const parsed = scaffoldRecordSchema.array().parse(data);
      records.push(...parsed);
      if (parsed.length < pageSize) break;
      after = parsed[parsed.length - 1].id;
    }
    if (!records.length) {
      const { data, error } = await db.from('sites').select('id').eq('organization_id', org)
        .eq('id', site).abortSignal(request.signal).maybeSingle();
      if (error) return databaseFailure(error);
      if (!data) return failure('Cantiere non disponibile.', 404);
    }
    return NextResponse.json({ records }, { headers });
  } catch (error) {
    return databaseFailure(error);
  }
}

export async function POST(request: NextRequest) {
  if (request.headers.get('sec-fetch-site') === 'cross-site' ||
    request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') {
    return failure('Richiesta non valida.', 400);
  }
  try {
    const context = await access(request);
    if (context.response) return context.response;
    let action;
    try { action = validateScaffoldAction(await request.json().catch(() => null), romeDate()); }
    catch (error) {
      return failure(error instanceof Error ? error.message : 'Controlla i dati della registrazione.', 400);
    }
    const { data, error } = await context.db.rpc('imprelio_scaffold_write', { org: context.org, site: context.site, payload: action });
    if (error) return databaseFailure(error, true);
    return NextResponse.json({ record: scaffoldRecordSchema.parse(data) }, { headers });
  } catch (error) {
    return databaseFailure(error, true);
  }
}
