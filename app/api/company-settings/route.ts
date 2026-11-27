import { type NextRequest, NextResponse } from 'next/server';
import { session } from '@/lib/backend';
import { companySettingsConflictMessage, companySettingsSaveSchema, emptyCompanySettings } from '@/lib/company-settings';

const columns = 'legal_name,vat_number,tax_code,address,email,pec,phone,sdi_code,updated_at';
function json(value: unknown, status = 200) {
  return NextResponse.json(value, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

async function handle(request: NextRequest, save: boolean) {
  try {
    const org = request.nextUrl.searchParams.get('azienda');
    const { identity, db } = await session(org);
    if (!identity || !db) return json({ error: 'Accesso richiesto.' }, 401);
    if (identity.org.id !== org || identity.org.role !== 'admin') return json({ error: 'Accesso riservato agli amministratori dell’azienda.' }, 403);
    let result;
    if (save) {
      const parsed = companySettingsSaveSchema.safeParse(await request.json().catch(() => null));
      if (!parsed.success) return json({ error: 'Controlla i dati aziendali inseriti.' }, 400);
      result = await db.rpc('imprelio_save_company_settings', {
        org, payload: parsed.data.profile, expected_updated_at: parsed.data.expected_updated_at,
      });
    } else {
      result = await db.from('company_settings').select(columns).eq('organization_id', org).maybeSingle();
    }
    if (!result.error) return json({ profile: result.data ?? emptyCompanySettings(identity.org.name) });
    const { code } = result.error;
    if (code === 'PT409') return json({ error: companySettingsConflictMessage }, 409);
    if (code === '42501') return json({ error: 'Accesso riservato agli amministratori dell’azienda.' }, 403);
    if (code === '22023' || code === '23514') return json({ error: 'Controlla i dati aziendali inseriti.' }, 400);
    if (['42P01', '42883', 'PGRST202', 'PGRST205'].includes(code)) return json({ error: 'Applica la migrazione 027 in Supabase per attivare i dati aziendali.' }, 503);
    return json({ error: 'Dati aziendali temporaneamente non disponibili.' }, 500);
  } catch {
    return json({ error: 'Impossibile accedere ai dati aziendali. Riprova.' }, 500);
  }
}

export async function GET(request: NextRequest) { return handle(request, false); }
export async function POST(request: NextRequest) {
  if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json' || request.headers.get('sec-fetch-site') === 'cross-site') {
    return json({ error: 'Richiesta non valida.' }, 400);
  }
  return handle(request, true);
}
