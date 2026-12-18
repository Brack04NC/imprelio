import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { DocumentIntake } from '@/components/document-intake';
import { DocumentRegister } from '@/components/document-register';
import { pageSession } from '@/lib/backend';
import { documentKindSchema } from '@/lib/document-intake';
import { romeDate } from '@/lib/domain';
import { demoSiteOptions } from '@/lib/operations-demo';

export const metadata: Metadata = { title: 'Documenti' };

export default async function DocumentArchivePage({ searchParams }: {
  searchParams: Promise<{ azienda?: string | string[]; cantiere?: string; tipo?: string; importa?: string; vista?: string }>;
}) {
  const query = await searchParams;
  const { identity, db, signedIn } = await pageSession(query.azienda, 'archivio-documenti');
  if (!identity) redirect(signedIn ? '/login?errore=accesso' : '/login');
  const scope = JSON.stringify([identity.accountId ?? identity.email, identity.org.id, identity.org.role]);
  if (db && query.vista !== 'caricati' && query.importa !== '1' && !query.cantiere && !query.tipo) {
    return <DocumentRegister key={scope} identity={identity}/>;
  }
  const sites = db ? [] : demoSiteOptions(romeDate());
  const site = z.uuid().safeParse(query.cantiere);
  const kind = documentKindSchema.safeParse(query.tipo);
  const initialSite = site.success ? site.data : undefined;
  const initialKind = kind.success ? kind.data : undefined;
  return <DocumentIntake key={JSON.stringify([scope, initialSite, initialKind, query.importa])}
    identity={identity} sites={sites} initialSite={initialSite} initialKind={initialKind} initialImport={query.importa === '1'}/>;
}
