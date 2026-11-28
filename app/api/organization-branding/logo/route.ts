import { type NextRequest } from 'next/server';
import { z } from 'zod';
import { session } from '@/lib/backend';

const privateHeaders = { 'Cache-Control': 'private, no-cache', Vary: 'Cookie', 'X-Content-Type-Options': 'nosniff' };
export async function GET(request: NextRequest) {
  const org = z.uuid().safeParse(request.nextUrl.searchParams.get('azienda'));
  const version = z.iso.datetime({ offset: true }).safeParse(request.nextUrl.searchParams.get('v'));
  if (!org.success || !version.success) return new Response(null, { status: 400, headers: privateHeaders });
  const { identity, db } = await session(org.data);
  if (!db || identity?.org.id !== org.data) return new Response(null, { status: 403, headers: privateHeaders });
  const etag = '"' + org.data + '.' + version.data + '"';
  // Verify current membership and logo revision even when the browser already has these bytes.
  if (identity.org.branding?.updated_at === version.data && identity.org.branding.sidebar_logo
      && request.headers.get('if-none-match') === etag) {
    return new Response(null, { status: 304, headers: { ...privateHeaders, ETag: etag } });
  }
  const { data, error } = await db.from('organization_branding').select('sidebar_logo')
    .eq('organization_id', org.data).eq('updated_at', version.data).maybeSingle();
  if (error) return new Response(null, { status: 503, headers: privateHeaders });
  if (!data?.sidebar_logo) return new Response(null, { status: 404, headers: privateHeaders });
  const bytes = Buffer.from(data.sidebar_logo.slice('data:image/webp;base64,'.length), 'base64');
  return new Response(bytes, { headers: { ...privateHeaders, ETag: etag, 'Content-Type': 'image/webp' } });
}
