import { type NextRequest, NextResponse } from 'next/server';
import sharp from 'sharp';
import { z } from 'zod';
import { session } from '@/lib/backend';
import {
  brandingSummary, organizationBrandingConflictMessage, organizationBrandingLogoMaxLength, organizationBrandingLogoSize,
  organizationBrandingNameSchema, organizationBrandingSchema, organizationBrandingUploadMaxBytes,
} from '@/lib/organization-branding';

export const runtime = 'nodejs';

const organization = z.uuid().toLowerCase();
const input = z.object({
  sidebar_name: organizationBrandingNameSchema,
  logo_action: z.enum(['keep', 'replace', 'remove']),
  expected_updated_at: z.union([z.iso.datetime({ offset: true }), z.literal('').transform(() => null)]),
});
const headers = { 'Cache-Control': 'private, no-store' };
const maxFormBytes = organizationBrandingUploadMaxBytes + 16 * 1024;
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const accessDenied = 'Il marchio può essere modificato dagli amministratori dell’azienda.';
const invalidLogo = 'Usa un logo PNG, JPEG o WebP valido.';
const largeLogo = 'Il logo deve essere al massimo di 2 MB.';

class FormTooLarge extends Error {}

function failure(error: string, status: number) {
  return NextResponse.json({ error }, { status, headers });
}

function sameOrigin(request: NextRequest) {
  const fetchSite = request.headers.get('sec-fetch-site');
  const origin = request.headers.get('origin');
  if (!origin || (fetchSite && fetchSite !== 'same-origin')) return false;
  const url = URL.parse(origin);
  if (!url || url.origin !== origin || !['https:', 'http:'].includes(url.protocol)) return false;
  // Next can build nextUrl with the internal hostname of the listener.
  return origin === request.nextUrl.origin || (url.protocol === request.nextUrl.protocol
    && url.host === request.headers.get('host')?.toLowerCase());
}

async function readForm(request: NextRequest, contentType: string) {
  if (Number(request.headers.get('content-length') ?? 0) > maxFormBytes) throw new FormTooLarge();
  if (!request.body) throw new Error('FormData mancante');
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxFormBytes) {
        void reader.cancel().catch(() => {});
        throw new FormTooLarge();
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  return new Response(Buffer.concat(chunks, size), { headers: { 'Content-Type': contentType } }).formData();
}

function sourceFormat(bytes: Buffer) {
  if (bytes.subarray(0, pngSignature.length).equals(pngSignature)) return 'png';
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'jpeg';
  if (bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  return null;
}

async function encodeLogo(file: File) {
  const bytes = Buffer.from(await file.arrayBuffer());
  const format = sourceFormat(bytes);
  if (!format) return null;
  const image = sharp(bytes, { animated: false, limitInputPixels: 16_777_216, failOn: 'warning' });
  if ((await image.metadata()).format !== format) return null;
  const result = await image.autoOrient().resize({ width: organizationBrandingLogoSize, height: organizationBrandingLogoSize,
    fit: 'inside', withoutEnlargement: true }).webp({ quality: 85 }).toBuffer();
  const dataUrl = `data:image/webp;base64,${result.toString('base64')}`;
  return dataUrl.length <= organizationBrandingLogoMaxLength ? dataUrl : null;
}

export async function POST(request: NextRequest) {
  const contentType = request.headers.get('content-type');
  const org = organization.safeParse(request.nextUrl.searchParams.get('azienda'));
  if (!org.success || !contentType || contentType.split(';')[0].trim().toLowerCase() !== 'multipart/form-data' || !sameOrigin(request)) {
    return failure('Richiesta non valida.', 400);
  }

  try {
    const { db, identity, signedIn } = await session(org.data);
    if (!signedIn) return failure('Accesso richiesto.', 401);
    if (!db || identity?.org.id !== org.data || identity.org.role !== 'admin') return failure(accessDenied, 403);

    let form: FormData;
    try { form = await readForm(request, contentType); }
    catch (error) {
      if (error instanceof FormTooLarge) return failure(largeLogo, 413);
      return failure('Controlla il nome visualizzato e il logo.', 400);
    }
    const parsed = input.safeParse({
      sidebar_name: form.get('sidebar_name'), logo_action: form.get('logo_action'), expected_updated_at: form.get('expected_updated_at'),
    });
    if (!parsed.success) return failure('Controlla il nome visualizzato e il logo.', 400);
    const { sidebar_name, logo_action, expected_updated_at } = parsed.data;
    let sidebar_logo: string | null = null;
    if (logo_action === 'keep' && identity.org.branding?.sidebar_logo) {
      const { data, error } = await db.from('organization_branding').select('sidebar_logo')
        .eq('organization_id', org.data).maybeSingle();
      if (error) throw error;
      sidebar_logo = data?.sidebar_logo ?? null;
    }
    if (logo_action === 'replace') {
      const file = form.get('logo');
      if (!file || typeof file === 'string' || file.size === 0) return failure(invalidLogo, 400);
      if (file.size > organizationBrandingUploadMaxBytes) return failure(largeLogo, 413);
      sidebar_logo = await encodeLogo(file).catch(() => null);
      if (!sidebar_logo) return failure(invalidLogo, 422);
    }

    const { data, error } = await db.rpc('imprelio_save_organization_branding', {
      org: org.data, sidebar_name, sidebar_logo, expected_updated_at,
    });
    if (!error) {
      const saved = organizationBrandingSchema.parse(data);
      return NextResponse.json({ branding: request.nextUrl.searchParams.get('format') === 'summary'
        ? brandingSummary(org.data, saved) : saved }, { headers });
    }
    if (error.code === 'PT409') return failure(organizationBrandingConflictMessage, 409);
    if (error.code === '42501') return failure(accessDenied, 403);
    if (['22023', '23514'].includes(error.code)) return failure('Controlla il nome visualizzato e il logo.', 400);
    if (['42P01', '42883', 'PGRST202', 'PGRST205'].includes(error.code)) {
      return failure('Applica la migrazione 031 in Supabase per attivare il marchio aziendale.', 503);
    }
  } catch { /* Keep details of the file and organization out of error responses. */ }
  return failure('Impossibile salvare il marchio aziendale. Riprova.', 500);
}
