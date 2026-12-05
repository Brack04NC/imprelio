import { createServerClient, type SetAllCookies } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { measuredRequestRoute } from './lib/performance-metrics';
import { sessionRequestHeaders } from './lib/session-memberships';

export async function proxy(request: NextRequest) {
  const forwarded = new Headers(request.headers);
  forwarded.delete('x-imprelio-performance-route');
  forwarded.delete('x-imprelio-performance-api');
  const route = measuredRequestRoute(request.nextUrl.pathname);
  if (route && request.nextUrl.pathname.startsWith('/api/')) forwarded.set('x-imprelio-performance-api', '1');
  if (route) forwarded.set('x-imprelio-performance-route', route);
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return NextResponse.next({ request: { headers: sessionRequestHeaders(forwarded) } });
  const cookiesToSet: Parameters<SetAllCookies>[0] = [];
  const responseHeaders = new Headers();
  const db = createServerClient(url, key, {
    cookieOptions: { httpOnly: true, secure: process.env.NODE_ENV === 'production' },
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (entries, headers) => {
        for (const { name, value } of entries) request.cookies.set(name, value);
        cookiesToSet.push(...entries);
        for (const [name, value] of Object.entries(headers ?? {})) responseHeaders.set(name, value);
      },
    },
  });
  const { data } = await db.auth.getClaims();
  const response = NextResponse.next({ request: { headers: sessionRequestHeaders(forwarded, data?.claims.sub) } });
  for (const { name, value, options } of cookiesToSet) response.cookies.set(name, value, options);
  responseHeaders.forEach((value, name) => response.headers.set(name, value));
  return response;
}

export const config = { matcher: ['/', '/cantieri/:path*', '/agenda', '/programma', '/notifiche', '/clienti', '/gestione/:path*', '/accessi/:path*', '/impostazioni', '/auth/imposta-password', '/documenti-interni/:path*', '/api/:path*'] };
