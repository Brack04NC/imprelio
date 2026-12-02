import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { session } from '@/lib/backend';

const headers = { 'Cache-Control': 'private, no-store' };
const id = z.uuid().toLowerCase();
const pageSize = 500;
type StaffOption = { id: string; title: string; kind: 'employee' | 'worker' | 'crew' };

export async function GET(request: NextRequest) {
  const organization = id.safeParse(request.nextUrl.searchParams.get('azienda'));
  const site = id.safeParse(request.nextUrl.searchParams.get('cantiere'));
  if (!organization.success || !site.success || request.headers.get('sec-fetch-site') === 'cross-site') {
    return NextResponse.json({ error: 'Richiesta non valida.' }, { status: 400, headers });
  }
  try {
    const org = organization.data;
    const { db, identity } = await session(org);
    if (!db || identity?.org.id !== org) {
      return NextResponse.json({ error: 'Azienda non accessibile.' }, { status: 403, headers });
    }
    const options: StaffOption[] = [];
    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await db.rpc('imprelio_intervention_staff', { org, site: site.data })
        .order('title').order('id').range(offset, offset + pageSize - 1).abortSignal(request.signal);
      if (['PGRST202', '42883'].includes(error?.code ?? '')) {
        return NextResponse.json({ error: 'Per selezionare persone o squadre applica la migrazione 056 in Supabase.' }, { status: 503, headers });
      }
      if (error?.code === '42501') return NextResponse.json({ error: 'Cantiere non accessibile.' }, { status: 403, headers });
      if (error) throw error;
      options.push(...data as StaffOption[]);
      if (data.length < pageSize) return NextResponse.json(options, { headers });
    }
  } catch {
    return NextResponse.json({ error: 'Impossibile caricare le persone e le squadre. Riprova.' }, { status: 500, headers });
  }
}
