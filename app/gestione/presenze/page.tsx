import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { AttendanceCalendar } from '@/components/attendance-calendar';
import { Shell } from '@/components/shell';
import { attendanceMonth, attendanceMonthRange } from '@/lib/attendance';
import { isAttendanceMigrationMissing, readAttendanceCalendar, readAttendancePeople } from '@/lib/attendance-backend';
import { attendancePeopleSamples, attendanceSamples } from '@/lib/attendance-demo';
import { pageSession } from '@/lib/backend';
import { romeDate } from '@/lib/domain';
import { operationSites } from '@/lib/operations-backend';
import { demoSiteOptions } from '@/lib/operations-demo';

export const metadata: Metadata = { title: 'Presenze' };

export default async function Presenze({ searchParams }: {
  searchParams: Promise<{ azienda?: string | string[]; mese?: string; giorno?: string; persona?: string; assenza?: string }>;
}) {
  const query = await searchParams;
  const { db, identity, signedIn } = await pageSession(query.azienda, 'presenze');
  if (!identity) redirect(signedIn ? '/login?errore=accesso' : '/login');
  const today = romeDate();
  const month = attendanceMonth(query.mese, today);
  const day = z.iso.date().safeParse(query.giorno);
  const { from, to } = attendanceMonthRange(month);
  const selected = z.uuid().safeParse(query.persona);
  const person = selected.success ? selected.data.toLowerCase() : '';
  const absence = z.uuid().safeParse(query.assenza);

  const currentDay = day.success && day.data.startsWith(month) ? day.data : today.startsWith(month) ? today : month + '-01';
  const data = db ? await Promise.all([
    readAttendanceCalendar(db, identity.org.id, from, to, currentDay, person), readAttendancePeople(db, identity.org.id), operationSites(db, identity.org.id),
  ]).then(([calendar, people, sites]) => ({ ...calendar, people, sites })).catch((error: unknown) => {
    if (isAttendanceMigrationMissing(error)) return null;
    throw error;
  }) : { counts: null, entries: attendanceSamples(today, month), people: attendancePeopleSamples(today), sites: demoSiteOptions(today) };
  const peoplePath = '/gestione/personale' + (identity.orgs.length > 1 ? '?azienda=' + identity.org.id : '');

  return <Shell identity={identity} section="presenze">
    {data ? <AttendanceCalendar key={identity.org.id} identity={identity} today={today} month={month} person={person}
      initialDay={currentDay} requestedDay={day.success && day.data.startsWith(month) ? day.data : undefined} counts={data.counts}
      requestedAbsence={absence.success ? absence.data.toLowerCase() : undefined}
      initial={data.entries} people={data.people} sites={data.sites}/> : <>
      <header className="page-header"><div><h1>Presenze</h1></div></header>
      <section className="panel empty">
        <strong>Attiva il calendario delle presenze</strong>
        <p>Applica la migrazione 010 in Supabase per registrare presenze, assenze e fasce di lavoro.</p>
        <Link href={peoplePath} className="button secondary">Torna a Personale e squadre</Link>
      </section>
    </>}
  </Shell>;
}
