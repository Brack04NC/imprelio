import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { session } from '@/lib/backend';
import { calendarRange } from '@/lib/calendar';
import { validateWeeklyProgramAction, weeklyProgramData } from '@/lib/weekly-program';

const headers = { 'Cache-Control': 'private, no-store' };
const id = z.uuid().toLowerCase();
const day = z.iso.date().refine(value => !value.startsWith('0000-'));

function failure(error: string, status: number, code?: string) {
  return NextResponse.json({ error, code }, { status, headers });
}

async function access(request: NextRequest) {
  const parsed = id.safeParse(request.nextUrl.searchParams.get('azienda'));
  if (!parsed.success) return { response: failure('Azienda non valida.', 400) };
  const org = parsed.data;
  const { identity, db } = await session(org);
  if (!db || identity?.org.id !== org) return { response: failure('Azienda non accessibile.', 403) };
  return { db, org };
}

function databaseFailure(error: unknown, writing = false, addingResources = false) {
  const detail = error as { code?: string; message?: string } | null;
  switch (detail?.code) {
    case 'PGRST202':
    case 'PGRST205':
    case '42883':
    case '42P01':
      return failure(addingResources
        ? 'Per salvare personale e risorse insieme applica le migrazioni Supabase fino alla 054.'
        : 'Per usare le fasce multiple del Programma applica le migrazioni Supabase fino alla 053.', 503, 'migration_missing');
    case 'PT409':
      return failure(detail.message || 'L’assegnazione è cambiata. Aggiorna la settimana prima di riprovare.', 409, 'stale_assignment');
    case '23P01':
      return failure(detail.message || 'La fascia coincide con un’assegnazione esistente.', 409, 'schedule_conflict');
    case '23505':
      return failure('Questa assegnazione esiste già. Aggiorna la settimana e modifica la riga esistente.', 409, 'duplicate_assignment');
    case '22023':
    case '23514':
      return failure(detail.message || 'Controlla i dati dell’assegnazione.', 400);
    case '23503':
    case 'P0002':
      return failure(detail.message || 'Cantiere, risorsa o assegnazione non disponibile.', 404);
    case '42501':
      return failure('Azienda non accessibile.', 403);
    default:
      return failure(writing ? 'Impossibile salvare il Programma. Riprova.' : 'Impossibile caricare il Programma. Riprova.', 500);
  }
}

export async function GET(request: NextRequest) {
  const data = day.safeParse(request.nextUrl.searchParams.get('data'));
  const site = id.nullable().safeParse(request.nextUrl.searchParams.get('cantiere'));
  if (!data.success || !site.success) return failure('Data o cantiere non valido.', 400);
  const { from } = calendarRange({ view: 'settimana', date: data.data });
  try {
    const context = await access(request);
    if (context.response) return context.response;
    const result = await context.db.rpc('imprelio_programme_week_v3', {
      org: context.org, week_start: from, site_filter: site.data,
    }).abortSignal(request.signal);
    if (result.error) return databaseFailure(result.error);
    return NextResponse.json(weeklyProgramData(result.data, from), { headers });
  } catch (error) {
    return databaseFailure(error);
  }
}

export async function POST(request: NextRequest) {
  if (request.headers.get('sec-fetch-site') === 'cross-site' ||
    request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') {
    return failure('Richiesta non valida.', 400);
  }
  let action;
  try {
    action = validateWeeklyProgramAction(await request.json());
  } catch (error) {
    return failure(error instanceof Error && !(error instanceof SyntaxError) ? error.message : 'Controlla i dati dell’assegnazione.', 400);
  }
  const addingResources = action.action === 'staff_with_resources';
  try {
    const context = await access(request);
    if (context.response) return context.response;
    const write = addingResources ? 'imprelio_programme_write_v4' : 'imprelio_programme_write_v3';
    const { error } = await context.db.rpc(write, { org: context.org, payload: action });
    if (error) return databaseFailure(error, true, addingResources);
    return NextResponse.json({ ok: true }, { headers });
  } catch (error) {
    return databaseFailure(error, true, addingResources);
  }
}
