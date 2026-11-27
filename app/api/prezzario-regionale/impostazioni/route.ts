import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { session } from '@/lib/backend';
import { italianRegions } from '@/lib/italian-regions';
import { catalogSha256, marcheCatalogSha256, parseMarcheCatalogWorkbook, parseRegionalCatalogCsv,
  regionalCatalogFileMaxBytes } from '@/lib/regional-catalog-import';
import { marcheCatalogEditionInput, regionalCatalogSettingsAction, regionalCsvEditionInput,
  regionalReuseReferenceSchema, unavailableRegionalCatalogSettings } from '@/lib/regional-catalog-settings';
import { CatalogDownloadError, downloadMarcheCatalogWorkbook, importRegionalCatalog, readRegionalCatalogSettings,
  recordMarcheCatalogCheck, setRegionalCatalogSource } from '@/lib/regional-catalog-settings-backend';
import { marcheRegionCode, regionalRegionCodeSchema } from '@/lib/regional-pricing';

export const runtime = 'nodejs';
export const maxDuration = 45;

const headers = { 'Cache-Control': 'no-store' };

function fail(error: string, status: number) {
  return NextResponse.json({ error }, { status, headers });
}

function fromFailure(error: unknown) {
  if (error instanceof CatalogDownloadError) return fail(error.message, 502);
  const code = (error as { code?: string } | null)?.code;
  if (code === '42501') return fail('Gli amministratori dell’azienda gestiscono i prezzari.', 403);
  if (code === 'P0002') return fail('Aggiungi una fonte HTTPS per la regione prima di importare il CSV.', 409);
  if (code === '22023') return fail('Controlla i dati del catalogo e il formato del file.', 400);
  if (code === 'PGRST202' || code === '42883') return fail('La gestione dei prezzari richiede la migrazione 028.', 503);
  return fail('La gestione dei prezzari è temporaneamente non disponibile. Riprova.', 500);
}

async function catalogAdmin(org: string) {
  const { db, identity } = await session(org);
  return identity?.org.id === org && identity.org.role === 'admin' ? { db } : null;
}

export async function GET(request: NextRequest) {
  const org = z.uuid().safeParse(request.nextUrl.searchParams.get('azienda'));
  if (!org.success) return fail('Azienda non valida.', 400);
  try {
    const admin = await catalogAdmin(org.data);
    if (!admin) return fail('Gli amministratori dell’azienda gestiscono i prezzari.', 403);
    const result = admin.db ? await readRegionalCatalogSettings(admin.db, org.data) : unavailableRegionalCatalogSettings;
    return NextResponse.json(result, { headers });
  } catch (error) { return fromFailure(error); }
}

export async function POST(request: NextRequest) {
  const org = z.uuid().safeParse(request.nextUrl.searchParams.get('azienda'));
  if (!org.success) return fail('Azienda non valida.', 400);
  const contentType = request.headers.get('content-type')?.split(';')[0].trim();
  if (request.headers.get('sec-fetch-site') === 'cross-site'
    || (contentType !== 'application/json' && contentType !== 'multipart/form-data')) return fail('Richiesta non valida.', 400);
  const requestLimit = contentType === 'multipart/form-data' ? regionalCatalogFileMaxBytes + 32_000 : 12_000;
  if (Number(request.headers.get('content-length') ?? 0) > requestLimit) return fail('Il file supera il limite di 3,5 MB.', 413);

  try {
    const admin = await catalogAdmin(org.data);
    if (!admin?.db) return fail('Gli amministratori dell’azienda gestiscono i prezzari.', 403);
    const db = admin.db;
    const company = org.data;
    async function finish(message: string) {
      return NextResponse.json({ message, state: await readRegionalCatalogSettings(db, company) }, { headers });
    }

    if (contentType === 'application/json') {
      const action = regionalCatalogSettingsAction.safeParse(await request.json().catch(() => null));
      if (!action.success) return fail('Controlla regione, fonte HTTPS e riferimento di riutilizzo.', 400);
      if (action.data.action === 'source') {
        await setRegionalCatalogSource(db, company, action.data.region_code, action.data.source_url);
        return await finish('Fonte regionale salvata.');
      }
      const file = await downloadMarcheCatalogWorkbook();
      const sha = catalogSha256(file);
      const verified = await recordMarcheCatalogCheck(db, company, sha);
      if (!verified) return await finish('Il file sul portale ha un’impronta diversa. Le edizioni già importate restano disponibili.');
      if (action.data.action === 'verify') return await finish('L’impronta del file Marche coincide con l’edizione di riferimento.');
      return await importFile('marche_xlsx', file, marcheRegionCode, marcheCatalogEditionInput, action.data.reuse_reference);
    }

    const form = await request.formData().catch(() => null);
    const file = form?.get('file');
    const region = regionalRegionCodeSchema.safeParse(form?.get('region_code'));
    const reuse = regionalReuseReferenceSchema.safeParse(form?.get('reuse_reference'));
    if (!file || typeof file === 'string' || !region.success || !reuse.success) return fail('Indica regione, file e riferimento di riutilizzo.', 400);
    if (file.size > regionalCatalogFileMaxBytes) return fail('Il file supera il limite di 3,5 MB.', 413);
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (/\.xlsx$/i.test(file.name) && region.data === marcheRegionCode) {
      return await importFile('marche_xlsx', bytes, marcheRegionCode, marcheCatalogEditionInput, reuse.data);
    }
    if (!/\.csv$/i.test(file.name)) return fail('Carica un CSV UTF-8 o il file Excel ufficiale Marche 2026.', 400);
    const edition = regionalCsvEditionInput.safeParse({ edition: form?.get('edition'), valid_from: form?.get('valid_from'), valid_to: form?.get('valid_to') });
    if (!edition.success) return fail('Indica l’edizione e un periodo di validità coerente.', 400);
    return await importFile('csv', bytes, region.data, edition.data, reuse.data);

    async function importFile(format: 'csv' | 'marche_xlsx', bytes: Uint8Array, region: keyof typeof italianRegions,
      edition: z.infer<typeof regionalCsvEditionInput>, reuse: string) {
      const sha256 = catalogSha256(bytes);
      if (format === 'marche_xlsx' && sha256 !== marcheCatalogSha256) return fail('Il file non corrisponde all’XLSX ufficiale Marche 2026.', 400);
      let entries;
      try { entries = format === 'marche_xlsx' ? parseMarcheCatalogWorkbook(bytes) : parseRegionalCatalogCsv(bytes); }
      catch (error) { return fail(error instanceof Error ? error.message : 'File del catalogo non valido.', 400); }
      const result = await importRegionalCatalog(db, company, {
        region_code: region, ...edition, title: `Prezzario ${italianRegions[region]} ${edition.edition}`,
        reuse_reference: reuse, format, sha256, entries,
      });
      return finish(result.imported ? 'Edizione importata e disponibile per l’azienda.' : 'Questo file è già presente tra le edizioni aziendali.');
    }
  } catch (error) { return fromFailure(error); }
}
