import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { session } from '@/lib/backend';

const headers = { 'Cache-Control': 'private, no-store' };
const id = z.uuid().toLowerCase();
const pageSize = 500;
type ResourceOption = { id: string; title: string; kind: 'equipment' | 'vehicle' };

function failure(error: string, status: number) {
  return NextResponse.json({ error }, { status, headers });
}

export async function GET(request: NextRequest) {
  const organization = id.safeParse(request.nextUrl.searchParams.get('azienda'));
  const site = id.safeParse(request.nextUrl.searchParams.get('cantiere'));
  if (!organization.success || !site.success || request.headers.get('sec-fetch-site') === 'cross-site') {
    return failure('Richiesta non valida.', 400);
  }
  try {
    const org = organization.data;
    const { db, identity } = await session(org);
    if (!db || identity?.org.id !== org) return failure('Azienda non accessibile.', 403);
    const options: ResourceOption[] = [];
    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await db.rpc('imprelio_intervention_resources', { org, site: site.data })
        .order('title').order('id').range(offset, offset + pageSize - 1).abortSignal(request.signal);
      if (error?.code === 'PGRST202' || error?.code === '42883') {
        return failure('Aggiorna lo schema Supabase alla migrazione 065 per assegnare dotazioni.', 503);
      }
      if (error?.code === '42501') return failure('Cantiere non accessibile.', 403);
      if (error) throw error;
      options.push(...data as ResourceOption[]);
      if (data.length < pageSize) return NextResponse.json(options, { headers });
    }
  } catch {
    return failure('Impossibile caricare le attrezzature e i veicoli. Riprova.', 500);
  }
}
