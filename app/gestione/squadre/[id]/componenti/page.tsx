import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { z } from 'zod';
import { CrewMemberships } from '@/components/crew-memberships';
import { orgLink, Shell } from '@/components/shell';
import { readAttendancePeople } from '@/lib/attendance-backend';
import { pageSession } from '@/lib/backend';
import { crewProfile } from '@/lib/crew-memberships';
import { isCrewMembershipsMigrationMissing, readCrewMemberships, readCrewProfile } from '@/lib/crew-memberships-backend';
import { romeDate } from '@/lib/domain';
import { operationSamples } from '@/lib/operations-demo';
import { canViewRoster } from '@/lib/organization-roles';

export const metadata: Metadata = { title: 'Componenti della squadra' };

export default async function ComponentiSquadra({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ azienda?: string | string[] }>;
}) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const parsed = z.uuid().toLowerCase().safeParse(id);
  if (!parsed.success) notFound();
  const crewId = parsed.data;
  const { db, identity, signedIn } = await pageSession(query.azienda);
  if (!identity) redirect(signedIn ? '/login?errore=accesso' : '/login');
  if (!canViewRoster(identity.org.role)) notFound();

  const today = romeDate();
  const samples = db ? [] : operationSamples(today);
  const sample = samples.find(record => record.id === crewId && record.kind === 'crew');
  const crew = db ? await readCrewProfile(db, identity.org.id, crewId) : sample ? crewProfile(sample) : null;
  if (db && !crew) notFound();
  const roster = db ? await Promise.all([
    readCrewMemberships(db, identity.org.id, crewId), readAttendancePeople(db, identity.org.id),
  ]).then(([entries, people]) => ({ entries, people })).catch((error: unknown) => {
    if (isCrewMembershipsMigrationMissing(error)) return null;
    throw error;
  }) : { entries: [], people: [] };

  return <Shell identity={identity} section="personale" detail="Componenti della squadra">
    {roster ? <CrewMemberships key={identity.org.id + crewId} identity={identity} today={today} crewId={crewId}
      initialCrew={crew} initialEntries={roster.entries} initialPeople={roster.people}/>
      : <>
        <header className="page-header"><div><h1>Componenti della squadra</h1><p>{crew?.name}</p></div></header>
        <section className="panel empty">
          <strong>Attiva lo storico dei componenti</strong>
          <p>Applica la migrazione 057 di Supabase per registrare i periodi in squadra.</p>
          <Link className="button secondary" href={orgLink('/gestione/personale?tipo=crew', identity)}>Torna alle squadre</Link>
        </section>
      </>}
  </Shell>;
}
