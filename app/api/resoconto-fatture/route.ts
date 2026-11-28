import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { session } from '@/lib/backend';
import { readInvoicePage } from '@/lib/business-reports-backend';

const query = z.object({
  azienda: z.uuid(), dal: z.iso.date(), al: z.iso.date(), cantiere: z.uuid().optional(),
  elenco: z.enum(['issued','settled']), offset: z.coerce.number().int().min(0).max(2_147_483_647),
  riferimento: z.iso.date().refine(value => !value.startsWith('0000-')), revisione: z.string().regex(/^(0|[1-9][0-9]{0,18})$/),
  limite: z.coerce.number().int().min(1).max(500),
}).refine(value => value.dal <= value.al && !value.dal.startsWith('0000-'));

const headers = { 'Cache-Control': 'private, no-store' };

export async function GET(request: NextRequest) {
  const parsed = query.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!parsed.success) return NextResponse.json({ error: 'Filtri non validi.' }, { status: 400, headers });
  const { azienda, dal, al, cantiere, elenco, offset, limite, riferimento, revisione } = parsed.data;
  const { db, identity } = await session(azienda);
  if (!db || identity?.org.id !== azienda) return NextResponse.json({ error: 'Azienda non accessibile.' }, { status: 403, headers });
  try {
    const invoices = await readInvoicePage(db, azienda, { from: dal, to: al, site: cantiere ?? '' }, riferimento, elenco, offset, limite, revisione);
    return NextResponse.json({ invoices }, { headers });
  } catch (error) {
    const code = (error as { code?: string } | null)?.code;
    if (code === 'PT409') return NextResponse.json({ error: 'Il resoconto fatture è cambiato.' }, { status: 409, headers });
    if (code === '42501') return NextResponse.json({ error: 'Azienda non accessibile.' }, { status: 403, headers });
    return NextResponse.json({ error: 'Impossibile caricare le fatture. Riprova.' }, { status: 500, headers });
  }
}
