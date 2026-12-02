import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ClientDirectory } from '@/components/clients-page';
import { Shell } from '@/components/shell';
import { pageSession } from '@/lib/backend';
import { z } from 'zod';
import { readClientPage } from '@/lib/client-directory-backend';
import { demoClientDirectory, paginateClients } from '@/lib/client-directory';
import { demoSeed } from '@/lib/demo';
import { romeDate } from '@/lib/domain';

export const metadata: Metadata = { title: 'Clienti' };

export default async function Clienti({ searchParams }: { searchParams: Promise<{ azienda?: string | string[]; cliente?: string }> }) {
  const { azienda, cliente } = await searchParams;
  const target = cliente ? z.uuid().safeParse(cliente).data ?? '00000000-0000-0000-0000-000000000000' : null;
  const { identity, db, signedIn } = await pageSession(azienda, 'clienti');
  if (!identity) redirect(signedIn ? '/login?errore=accesso' : '/login');
  const today = romeDate();
  const initial = db ? await readClientPage(db, identity.org.id, '', 0, target).catch((error: { code?: string }) => {
    if (error.code === 'PGRST202' || error.code === '42883') return null;
    throw error;
  }) : paginateClients(demoClientDirectory(demoSeed(today)), '', 0, target);
  if (!initial) {
    const overview = identity.orgs.length > 1 ? `/cantieri?azienda=${identity.org.id}` : '/cantieri';
    return <Shell identity={identity} section="clienti">
      <div className="page-header"><div><h1>Clienti</h1></div></div>
      <section className="empty panel"><strong>Modulo in attesa dell’aggiornamento del database</strong>
        <p>Applica la migrazione Clienti in Supabase per utilizzare queste schede.</p>
        <Link href={overview} className="button secondary">Torna ai cantieri</Link>
      </section>
    </Shell>;
  }
  return <ClientDirectory key={identity.org.id} identity={identity} initial={initial} initialTarget={target} today={today} />;
}
