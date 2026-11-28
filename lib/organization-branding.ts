import { z } from 'zod';

export const organizationBrandingNameMaxLength = 80;
export const organizationBrandingLogoMaxLength = 65_536;
export const organizationBrandingUploadMaxBytes = 2 * 1024 * 1024;
export const organizationBrandingLogoSize = 128;
export const organizationBrandingLogoMimeTypes = ['image/png', 'image/jpeg', 'image/webp'] as const;
export const organizationBrandingConflictMessage = 'Un altro amministratore ha modificato il menu laterale. Ricarica i dati prima di salvare.';
export const organizationBrandingImageError = 'Scegli un’immagine valida in formato PNG, JPG o WebP, fino a 2 MB.';

export const organizationBrandingNameSchema = z.string().trim().max(organizationBrandingNameMaxLength)
  .regex(/^[^\p{Cc}]*$/u).transform(name => name || null);
const logoSchema = z.string().max(organizationBrandingLogoMaxLength).refine(value => {
  const prefix = value.startsWith('data:image/webp;base64,UklGR') ? 'data:image/webp;base64,'
    : value.startsWith('data:image/png;base64,iVBORw0KGgo') ? 'data:image/png;base64,' : '';
  const encoded = value.slice(prefix.length);
  return prefix !== '' && encoded.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(encoded);
});
export const organizationBrandingSchema = z.strictObject({
  sidebar_name: organizationBrandingNameSchema.nullable(),
  sidebar_logo: logoSchema.nullable(),
  updated_at: z.iso.datetime({ offset: true }).nullable(),
});
const logoPath = z.string().regex(/^\/api\/organization-branding\/logo\?azienda=[0-9a-f-]{36}&v=[0-9A-FTZ:+.%-]+$/i);
export const brandingDisplaySchema = organizationBrandingSchema.extend({ sidebar_logo: z.union([logoSchema, logoPath]).nullable() });
const summarySchema = organizationBrandingSchema.omit({ sidebar_logo: true }).extend({ has_logo: z.boolean() });

export function brandingSummary(org: string, input: unknown): OrganizationBranding | undefined {
  const compact = summarySchema.safeParse(input);
  const stored = compact.success ? null : organizationBrandingSchema.safeParse(input);
  const summary = compact.success ? compact.data : stored?.success
    ? { ...stored.data, has_logo: Boolean(stored.data.sidebar_logo) } : undefined;
  if (!summary) return;
  const { sidebar_name, updated_at, has_logo } = summary;
  const sidebar_logo = has_logo && updated_at
    ? '/api/organization-branding/logo?' + new URLSearchParams({ azienda: org, v: updated_at }) : null;
  return { sidebar_name, updated_at, sidebar_logo };
}

export type OrganizationBranding = z.infer<typeof organizationBrandingSchema>;
export const emptyOrganizationBranding: OrganizationBranding = { sidebar_name: null, sidebar_logo: null, updated_at: null };

export const organizationBrandingDemoKey = (org: string) => 'imprelio-organization-branding-v1:' + org;
export const organizationBrandingDemoChange = 'imprelio:organization-branding-change';

export function readDemoOrganizationBranding(org: string): OrganizationBranding {
  try {
    const stored = JSON.parse(localStorage.getItem(organizationBrandingDemoKey(org)) ?? 'null');
    const result = organizationBrandingSchema.safeParse(stored);
    if (result.success) return result.data;
  } catch { /* Defaults also cover browsers with unavailable storage. */ }
  return emptyOrganizationBranding;
}

async function encodeDemoLogo(file: File | null) {
  if (!file || !file.size || file.size > organizationBrandingUploadMaxBytes
    || !organizationBrandingLogoMimeTypes.some(mime => mime === file.type)) throw new Error(organizationBrandingImageError);
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const { naturalWidth: width, naturalHeight: height } = image;
    if (!width || !height || width * height > 16_777_216) throw new Error(organizationBrandingImageError);
    const scale = Math.min(1, organizationBrandingLogoSize / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error(organizationBrandingImageError);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const result = logoSchema.safeParse(canvas.toDataURL('image/webp', .8));
    if (!result.success) throw new Error(organizationBrandingImageError);
    return result.data;
  } catch {
    throw new Error(organizationBrandingImageError);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function saveDemoOrganizationBranding(org: string, input: {
  sidebar_name: string | null;
  logo_action: 'keep' | 'replace' | 'remove';
  logo: File | null;
  expected_updated_at: string | null;
}): Promise<OrganizationBranding> {
  const logo = input.logo_action === 'replace' ? await encodeDemoLogo(input.logo) : null;
  function write() {
    const previous = readDemoOrganizationBranding(org);
    const sidebar_logo = input.logo_action === 'keep' ? previous.sidebar_logo : logo;
    if (previous.sidebar_name === input.sidebar_name && previous.sidebar_logo === sidebar_logo) return previous;
    if (previous.updated_at !== input.expected_updated_at) throw new Error(organizationBrandingConflictMessage);
    const time = Math.max(Date.now(), previous.updated_at ? Date.parse(previous.updated_at) + 1 : 0);
    const saved = organizationBrandingSchema.parse({
      sidebar_name: input.sidebar_name, sidebar_logo, updated_at: new Date(time).toISOString(),
    });
    try { localStorage.setItem(organizationBrandingDemoKey(org), JSON.stringify(saved)); }
    catch { throw new Error('Il browser non ha salvato il logo e il nome. Verifica che lo spazio di archiviazione sia disponibile.'); }
    window.dispatchEvent(new CustomEvent(organizationBrandingDemoChange, { detail: org }));
    return saved;
  }
  return navigator.locks ? navigator.locks.request(organizationBrandingDemoKey(org), write) : write();
}
