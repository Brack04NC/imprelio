import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { canAccessSection } from '@/lib/organization-roles';
import { session } from '@/lib/backend';
import { validateSiteStaffAssignment } from '@/lib/site-staff-assignments';
import { readSiteStaffAssignments, writeSiteStaffAssignment } from '@/lib/site-staff-assignments-backend';
import { staffAvailabilityFailure, staffAvailabilityMessage } from '@/lib/staff-availability';

const id = z.uuid().toLowerCase();
const scope = z.object({ org: id, site: id });
const headers = { 'Cache-Control': 'no-store' };

function failure(error: string, status: number, code?: string) {
  return NextResponse.json({ error, code }, { status, headers });
}

async function access(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const parsed = scope.safeParse({ org: params.get('azienda'), site: params.get('cantiere') });
  if (!parsed.success) return { response: failure('Seleziona un’azienda e un cantiere validi.', 400) };
  const { org, site } = parsed.data;
  const { db, identity } = await session(org);
  if (!db || identity?.org.id !== org || !canAccessSection(identity.org.role, 'cantieri')) return { response: failure('Azienda non accessibile.', 403) };
  return { db, org, site };
}

function assignmentFailure(error: unknown) {
  const availability = staffAvailabilityFailure(error);
  if (availability) return NextResponse.json({ error: staffAvailabilityMessage, code: 'staff_unavailable', ...availability }, { status: 409, headers });
  const code = (error as { code?: string } | null)?.code;
  switch (code) {
    case 'staff_slots_migration_missing':
      return failure('Per salvare più fasce nello stesso giorno serve la migrazione 053.', 503, 'migration_missing');
    case 'staff_hours_migration_missing':
      return failure('Per questo piano del personale serve la migrazione 050.', 503, 'migration_missing');
    case '42P01':
    case '42883':
    case 'PGRST202':
    case 'PGRST205':
      return failure('Attiva le assegnazioni al cantiere con la migrazione 021 in Supabase.', 503, 'migration_missing');
    case '23505':
      return failure('La risorsa è già assegnata a questo cantiere. Modifica i periodi dell’assegnazione esistente.', 409);
    case 'PT409':
      return failure('L’assegnazione è cambiata nel frattempo. Ricarica la scheda per vedere i periodi aggiornati.', 409, 'stale_assignment');
    case '23P01':
      return failure('Le date o le fasce orarie inserite si sovrappongono.', 409);
    case 'P0002':
    case '23503':
      return failure('Il cantiere, la risorsa o l’assegnazione non è più disponibile.', 404);
    case '22023':
    case '23514':
      return failure('Controlla la risorsa, le date e gli orari dell’assegnazione.', 400);
    case '42501':
      return failure('Azienda non accessibile.', 403);
    default:
      return failure('Assegnazioni temporaneamente non disponibili. Riprova.', 500);
  }
}

export async function GET(request: NextRequest) {
  try {
    const context = await access(request);
    if (context.response) return context.response;
    return NextResponse.json(await readSiteStaffAssignments(context.db, context.org, context.site), { headers });
  } catch (error) { return assignmentFailure(error); }
}

export async function POST(request: NextRequest) {
  if (request.headers.get('sec-fetch-site') === 'cross-site' ||
    request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') return failure('Richiesta non valida.', 400);
  try {
    const context = await access(request);
    if (context.response) return context.response;
    let action;
    try { action = validateSiteStaffAssignment(await request.json().catch(() => null)); }
    catch (error) { return failure(error instanceof Error ? error.message : 'Richiesta non valida.', 400); }
    if (action.site_id !== context.site) return failure('Il cantiere indicato non corrisponde all’assegnazione.', 400);
    const assignment = await writeSiteStaffAssignment(context.db, context.org, action);
    return NextResponse.json({ assignment }, { headers });
  } catch (error) { return assignmentFailure(error); }
}
