import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { attendanceMonthRange, attendanceOverlapError, type AttendanceEntry } from '@/lib/attendance';
import { isAttendanceMigrationMissing } from '@/lib/attendance-backend';
import { attendanceReviewStates } from '@/lib/attendance-navigation';
import { attendanceReview, type AttendanceProposalPage } from '@/lib/attendance-proposals';
import { session } from '@/lib/backend';
import { canManageAttendance } from '@/lib/organization-roles';

const headers = { 'Cache-Control': 'no-store' };
const emptyPage: AttendanceProposalPage = { proposals: [], counts: {}, confirmedMinutes: null, next: null };

function fail(error: string, status: number) {
  return NextResponse.json({ error }, { status, headers });
}

const query = z.object({
  azienda: z.uuid().toLowerCase(),
  mese: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).refine(month => !month.startsWith('0000-')),
  persona: z.uuid().toLowerCase().optional(),
  cantiere: z.uuid().toLowerCase().optional(),
  giorno: z.iso.date().optional(),
  dopo: z.string().regex(/^(?:\d{4}-\d{2}-\d{2}~)?[0-9a-f]{32}$/).optional(),
  riepilogo: z.literal('0').optional(),
  pagina: z.string().regex(/^[1-9]\d{0,9}$/).transform(Number).pipe(z.number().int().max(2147483647)).optional(),
  stato: z.enum(attendanceReviewStates).optional(),
});

export async function GET(request: NextRequest) {
  const params = query.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!params.success) return fail('Controlla azienda, mese e filtri.', 400);
  const { azienda, mese, persona, cantiere, giorno, dopo, riepilogo, pagina, stato } = params.data;
  if (giorno && !giorno.startsWith(mese + '-')) return fail('Scegli un giorno del mese selezionato.', 400);
  if ((pagina || stato) && (giorno || dopo || riepilogo)) return fail('Controlla i filtri della verifica mensile.', 400);
  const { identity, db } = await session(azienda);
  if (!identity || identity.org.id !== azienda) return fail('Azienda non accessibile.', 403);
  const { from, to } = attendanceMonthRange(mese);
  if (!db) return NextResponse.json({ ...emptyPage, reviewEnabled: false, canReview: false }, { headers });
  const args = {
    org: azienda, date_from: from, date_to: to, person: persona ?? null, site: cantiere ?? null,
    chosen_day: giorno ?? null, after_id: dopo ?? null,
  };
  let result;
  if (pagina || stato) {
    result = await db.rpc('imprelio_attendance_month_review', {
      org: azienda, date_from: from, date_to: to, person: persona ?? null, site: cantiere ?? null,
      review_state: stato ?? 'all', requested_page: pagina ?? 1,
    }).abortSignal(request.signal);
  } else if (giorno && riepilogo === '0') {
    result = await db.rpc('imprelio_attendance_proposal_page', { ...args, include_summary: false }).abortSignal(request.signal);
  }
  if (!result || isAttendanceMigrationMissing(result.error)) {
    result = await db.rpc('imprelio_attendance_proposals', args).abortSignal(request.signal);
  }
  const { data, error } = result;
  if (isAttendanceMigrationMissing(error)) {
    return NextResponse.json({ ...emptyPage, reviewEnabled: false, canReview: false }, { headers });
  }
  if (error?.code === '42501') return fail('Presenze non accessibili.', 403);
  if (error?.code === '22023') return fail('La pagina richiesta non appartiene al periodo selezionato.', 400);
  if (error) return fail('Impossibile caricare le ore proposte.', 500);
  return NextResponse.json({ ...data as AttendanceProposalPage, reviewEnabled: true,
    canReview: canManageAttendance(identity.org.role) }, { headers });
}

export async function POST(request: NextRequest) {
  if (request.headers.get('sec-fetch-site') === 'cross-site'
    || request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') {
    return fail('Richiesta non valida.', 400);
  }
  const org = z.uuid().toLowerCase().safeParse(request.nextUrl.searchParams.get('azienda'));
  if (!org.success) return fail('Azienda non valida.', 400);
  const { identity, db } = await session(org.data);
  if (!identity || identity.org.id !== org.data || !canManageAttendance(identity.org.role)) {
    return fail('Conferma riservata alla gestione del personale.', 403);
  }
  if (!db) return fail('Collega il database per verificare le proposte.', 503);
  const review = attendanceReview.safeParse(await request.json().catch(() => null));
  if (!review.success) return fail('Controlla le fasce selezionate e gli orari.', 400);
  const { data, error } = await db.rpc('imprelio_review_attendance_proposals', {
    org: org.data, decision: review.data.action, items: review.data.items,
  });
  if (isAttendanceMigrationMissing(error)) return fail('Aggiorna lo schema per attivare la verifica delle ore.', 503);
  if (error?.code === '42501') return fail('Conferma riservata alla gestione del personale.', 403);
  if (error?.code === '23P01') return fail(attendanceOverlapError, 409);
  if (error?.code === 'PT409') return fail(error.message, 409);
  if (error?.code === 'P0002' || error?.code === '23503') return fail('Persona o cantiere non disponibile.', 409);
  if (error?.code === '22023') return fail('Controlla le fasce selezionate e gli orari.', 400);
  if (error) return fail('Impossibile verificare le fasce. Riprova.', 500);
  const entries = (data as AttendanceEntry[]).map(entry => ({
    ...entry, start_time: entry.start_time?.slice(0, 5) ?? null, end_time: entry.end_time?.slice(0, 5) ?? null,
  }));
  return NextResponse.json({ entries }, { headers });
}
