import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { session } from '@/lib/backend';
import { romeDate } from '@/lib/domain';
import { readNotificationFeed } from '@/lib/notifications-backend';
import { readUrgentNotificationCount } from '@/lib/urgent-notification-count';

const headers = { 'Cache-Control': 'no-store' };

async function notices(request: NextRequest) {
  const organization = z.uuid().safeParse(request.nextUrl.searchParams.get('azienda'));
  if (!organization.success || request.headers.get('sec-fetch-site') === 'cross-site'
    || (request.method === 'POST' && request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json')) {
    return NextResponse.json({ error: 'Richiesta non valida.' }, { status: 400, headers });
  }
  try {
    const { db, identity } = await session(organization.data);
    if (!db || identity?.org.id !== organization.data) {
      return NextResponse.json({ error: 'Azienda non accessibile.' }, { status: 403, headers });
    }
    if (request.method !== 'POST') {
      return NextResponse.json(await readUrgentNotificationCount(db, organization.data, romeDate()), { headers });
    }
    const history = request.nextUrl.searchParams.get('vista') === 'cronologia';
    return NextResponse.json(await readNotificationFeed(db, identity.org.id, romeDate(), history), { headers });
  } catch {
    return NextResponse.json({ error: 'Impossibile aggiornare le notifiche.' }, { status: 500, headers });
  }
}

export { notices as GET, notices as POST };
