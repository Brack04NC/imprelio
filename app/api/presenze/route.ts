import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { session } from '@/lib/backend';
import { attendanceOverlapError, validateAttendanceAction, validateAttendanceBatch, type AttendanceMutation, type AttendanceSave } from '@/lib/attendance';
import { createAttendanceBatch, isAttendanceMigrationMissing, readAttendanceDayPage, writeAttendance } from '@/lib/attendance-backend';
import { formatDate } from '@/lib/domain';

const headers = { 'Cache-Control': 'no-store' };

function failure(error: string, status: number, entry?: AttendanceSave) {
  if (!entry) return NextResponse.json({ error }, { status, headers });
  const date = formatDate(entry.work_date, { dateStyle: 'short' });
  const slot = entry.start_time ? `${entry.start_time}–${entry.end_time}` : 'giornata intera';
  return NextResponse.json({ error: `${error} (${date}, ${slot})`, entry_id: entry.id }, { status, headers });
}

export async function GET(request: NextRequest) {
  const org = z.uuid().safeParse(request.nextUrl.searchParams.get('azienda'));
  const day = z.iso.date().safeParse(request.nextUrl.searchParams.get('giorno'));
  const after = z.uuid().nullable().safeParse(request.nextUrl.searchParams.get('dopo'));
  if (!org.success || !after.success || !day.success || day.data.startsWith('0000-')) return failure('Azienda o giorno non valido.', 400);
  const { identity, db } = await session(org.data);
  if (!identity || !db || identity.org.id !== org.data) return failure('Azienda non accessibile.', 403);
  try {
    const entries = await readAttendanceDayPage(db, org.data, day.data, after.data ?? undefined);
    return NextResponse.json({ entries }, { headers });
  } catch {
    return failure('Impossibile caricare le presenze del giorno.', 500);
  }
}

export async function POST(request: NextRequest) {
  if (request.headers.get('sec-fetch-site') === 'cross-site'
    || request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') {
    return failure('Richiesta non valida.', 400);
  }
  const organization = z.uuid().safeParse(request.nextUrl.searchParams.get('azienda'));
  if (!organization.success) return failure('Azienda non valida.', 400);
  const { identity, db } = await session(organization.data);
  if (!identity || !db || identity.org.id !== organization.data) return failure('Azienda non accessibile.', 403);

  let action: AttendanceMutation;
  try {
    const raw: unknown = await request.json();
    action = raw && typeof raw === 'object' && 'action' in raw && raw.action === 'create_batch'
      ? validateAttendanceBatch(raw) : validateAttendanceAction(raw);
  }
  catch (error) {
    return failure(error instanceof Error && !(error instanceof SyntaxError) ? error.message : 'Controlla i dati della registrazione.', 400);
  }

  try {
    if (action.action === 'create_batch') {
      const entries = await createAttendanceBatch(db, identity.org.id, action);
      return NextResponse.json({ entries }, { headers });
    }
    return NextResponse.json({ entry: await writeAttendance(db, identity.org.id, action) }, { headers });
  } catch (error) {
    const batch = action.action === 'create_batch' ? action : null;
    if (isAttendanceMigrationMissing(error)) return failure(batch
      ? 'Attiva il salvataggio multiplo delle presenze con la migrazione 022 in Supabase.'
      : 'Attiva Presenze con la migrazione 010 in Supabase.', 503);
    const detail = error as { code?: string; details?: string } | null;
    const code = detail?.code;
    const entry = batch?.entries.find(item => item.id === detail?.details);
    if (code === '23P01') return failure(attendanceOverlapError, 409, entry);
    if (code === 'PT422') return failure('Conferma espressamente la rettifica della malattia.', 422);
    if (batch && (code === '23505' || code === 'PT409')) return failure('Una registrazione esiste già con dati diversi. Aggiorna il calendario.', 409, entry);
    if (code === 'PT409') return failure('La registrazione è cambiata. Aggiorna il calendario e verifica i dati.', 409);
    if (code === '22023') return failure('Controlla data, orari e luogo di lavoro.', 400);
    if (code === 'P0002' || code === '23503') return failure('Persona, cantiere o registrazione non disponibile.', 404, entry);
    if (code === '42501') return failure('Azienda non accessibile.', 403);
    return failure('Impossibile salvare la registrazione. Riprova.', 500);
  }
}
