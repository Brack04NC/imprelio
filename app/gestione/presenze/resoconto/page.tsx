import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { AttendanceTimesheet } from '@/components/attendance-timesheet';
import { Shell } from '@/components/shell';
import { isAttendanceMigrationMissing, readAttendance, readAttendancePeople } from '@/lib/attendance-backend';
import { buildTimesheet, timesheetFilters, timesheetRange } from '@/lib/attendance-timesheet';
import { pageSession } from '@/lib/backend';
import { romeDate } from '@/lib/domain';
import { performanceEnabled } from '@/lib/performance-rollout';
import { operationSites } from '@/lib/operations-backend';

export const metadata: Metadata = { title: 'Resoconto presenze' };

export default async function ResocontoPresenze({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const { identity, db, signedIn } = await pageSession(params.azienda, 'presenze');
  if (!identity) redirect(signedIn ? '/login?errore=accesso' : '/login');
  const today = romeDate();
  const filters = timesheetFilters(params, today);
  const { from, to } = timesheetRange(filters);
  const site = filters.place.startsWith('site:') ? filters.place.slice(5) : undefined;
  const place = site ? 'site' : filters.place;
  const scoped = performanceEnabled('presenze', identity.org.id);
  const data = db ? await Promise.all([
    readAttendance(db, identity.org.id, from, to, site, scoped ? filters.person : undefined,
      scoped ? place : undefined), readAttendancePeople(db, identity.org.id), operationSites(db, identity.org.id),
  ]).then(([entries, people, sites]) => ({ people, sites, report: buildTimesheet(entries, people, sites, filters) }))
    .catch((error: unknown) => { if (isAttendanceMigrationMissing(error)) return null; throw error; }) : null;
  const calendar = '/gestione/presenze?' + new URLSearchParams({ azienda: identity.org.id, mese: filters.date.slice(0, 7), giorno: filters.date,
    ...(filters.person ? { persona: filters.person } : {}) });
  return <Shell identity={identity} section="presenze" detail="Resoconto">
    {db && !data ? <><header className="page-header"><h1>Resoconto presenze</h1></header>
      <section className="panel empty"><strong>Attiva il calendario delle presenze</strong>
        <p>Applica la migrazione 010 in Supabase per consultare le registrazioni.</p>
        <Link className="button secondary" href={calendar}>Torna al calendario presenze</Link>
      </section></> :
      <AttendanceTimesheet key={JSON.stringify([identity.org.id, filters])} initial={data} filters={filters}
        identity={identity} today={today} calendarHref={calendar}/>}
  </Shell>;
}
