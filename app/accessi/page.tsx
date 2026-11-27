import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { AccessPage } from '@/components/access-page';
import { readAccess, session } from '@/lib/backend';
import { demoSeed } from '@/lib/demo';
import { romeDate } from '@/lib/domain';
import { hasPlatformAccess } from '@/lib/platform-overview-backend';

export const metadata: Metadata = { title: 'Gestione accessi' };

export default async function Accessi({ searchParams }: { searchParams: Promise<{ azienda?: string }> }) {
  const { azienda } = await searchParams;
  const organization = typeof azienda === 'string' ? azienda.toLowerCase() : null;
  const { identity, db, signedIn } = await session(organization);
  if (!identity) {
    if (signedIn && db && await hasPlatformAccess(db)) redirect('/accessi/aziende');
    redirect(signedIn ? '/login?errore=accesso' : '/login');
  }
  if (identity.org.role !== 'admin' || (db && organization && identity.org.id !== organization)) notFound();
  const today = romeDate();
  const [access, platformAccess] = db ? await Promise.all([readAccess(db, identity.org.id), hasPlatformAccess(db)])
    : [demoSeed(today).access, false];
  return <AccessPage key={identity.org.id} identity={identity} initial={access} today={today} platformAccess={platformAccess}/>;
}
