import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { session } from '@/lib/backend';
import { crewOverlapMessage, crewStaleMessage, validateCrewMembershipAction } from '@/lib/crew-memberships';
import { isCrewMembershipsMigrationMissing, writeCrewMembership } from '@/lib/crew-memberships-backend';

const headers = { 'Cache-Control': 'no-store' };

function failure(error: string, status: number) {
  return NextResponse.json({ error }, { status, headers });
}

export async function POST(request: NextRequest) {
  if (request.headers.get('sec-fetch-site') === 'cross-site'
    || request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') {
    return failure('Richiesta non valida.', 400);
  }
  const organization = z.uuid().toLowerCase().safeParse(request.nextUrl.searchParams.get('azienda'));
  if (!organization.success) return failure('Azienda non valida.', 400);
  const { identity, db } = await session(organization.data);
  if (!identity || !db || identity.org.id !== organization.data) return failure('Azienda non accessibile.', 403);

  let action: ReturnType<typeof validateCrewMembershipAction>;
  try { action = validateCrewMembershipAction(await request.json().catch(() => null)); }
  catch (error) { return failure(error instanceof Error ? error.message : 'Richiesta non valida.', 400); }

  try {
    return NextResponse.json({ entry: await writeCrewMembership(db, identity.org.id, action) }, { headers });
  } catch (error) {
    if (isCrewMembershipsMigrationMissing(error)) return failure('Attiva i componenti delle squadre con la migrazione 057 di Supabase.', 503);
    const code = (error as { code?: string } | null)?.code;
    if (code === '23P01') return failure(crewOverlapMessage, 409);
    if (code === 'PT409') return failure(crewStaleMessage, 409);
    if (code === '22023' || code === '23514') return failure('Controlla persona e date di ingresso e uscita.', 400);
    if (code === 'P0002' || code === '23503') return failure('Squadra, persona o periodo non disponibile.', 404);
    if (code === '42501') return failure('Il tuo profilo può consultare i componenti della squadra.', 403);
    return failure('Impossibile salvare il periodo. Riprova.', 500);
  }
}
