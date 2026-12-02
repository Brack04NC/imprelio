import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { AccessPage } from '@/components/access-page';
import { readAccess, pageSession } from '@/lib/backend';
import { demoSeed } from '@/lib/demo';
import { operationSites } from '@/lib/operations-backend';
import { demoSiteOptions } from '@/lib/operations-demo';
import { romeDate } from '@/lib/domain';
import { hasPlatformAccess } from '@/lib/platform-overview-backend';

export const metadata: Metadata = { title: 'Gestione accessi' };

export default async function Accessi({ searchParams }: { searchParams: Promise<{ azienda?: string | string[] }> }) {
  const { azienda } = await searchParams;
  const { identity, db, signedIn } = await pageSession(azienda);
  if (!identity) {
    if (signedIn && db && await hasPlatformAccess(db)) redirect('/accessi/aziende');
    redirect(signedIn ? '/login?errore=accesso' : '/login');
  }
  if (identity.org.role !== 'admin') notFound();
  const today = romeDate();
  const [access, platformAccess, sites] = db
    ? await Promise.all([readAccess(db, identity.org.id), hasPlatformAccess(db), operationSites(db, identity.org.id)])
    : [demoSeed(today).access, false, demoSiteOptions(today)] as const;
  return <AccessPage key={identity.org.id} identity={identity} initial={access} sites={sites} today={today} platformAccess={platformAccess}/>;
}
