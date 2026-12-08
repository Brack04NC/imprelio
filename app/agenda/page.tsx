import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { AgendaPage } from '@/components/agenda-page';
import { attendanceReturnPath } from '@/lib/attendance-navigation';
import { agendaRange, agendaView, incompleteIntervention } from '@/lib/agenda';
import { readAgenda } from '@/lib/agenda-backend';
import { pageSession } from '@/lib/backend';
import { calendarRange, calendarSelection, calendarViews } from '@/lib/calendar';
import { demoAgenda, demoSeed } from '@/lib/demo';
import { plusDays, romeDate } from '@/lib/domain';
import { incompleteInterventionHistoryDays } from '@/lib/notifications';
import { operationSites } from '@/lib/operations-backend';
import { agendaReminderReturnPath } from '@/lib/pwa-push';

type AgendaProps = {
  searchParams: Promise<{ azienda?: string | string[]; periodo?: string; data?: string; calendario?: string;
    intervento?: string; ritorno?: string; cantiere?: string; incompleti?: string }>;
};

export async function generateMetadata({ searchParams }: AgendaProps): Promise<Metadata> {
  const { calendario } = await searchParams;
  return { title: calendarViews.some(view => view.id === calendario) ? 'Calendario' : 'Agenda' };
}

export default async function Agenda({ searchParams }: AgendaProps) {
  const query = await searchParams;
  const { identity, db, signedIn } = await pageSession(query.azienda, 'agenda');
  if (!identity) {
    const reminder = agendaReminderReturnPath('/agenda?' + new URLSearchParams({
      periodo: query.periodo ?? '', data: query.data ?? '', intervento: query.intervento ?? '',
      azienda: typeof query.azienda === 'string' ? query.azienda : '',
    }));
    if (signedIn) redirect('/login?errore=accesso');
    redirect(reminder ? '/login?' + new URLSearchParams({ promemoria: reminder }) : '/login');
  }
  const today = romeDate();
  const site = z.uuid().safeParse(query.cantiere);
  const incompleteSite = query.incompleti === '1' && site.success ? site.data.toLowerCase() : undefined;
  const focus = z.uuid().safeParse(query.intervento);
  const focusJob = focus.success ? focus.data.toLowerCase() : undefined;
  const attendanceReturn = focusJob ? attendanceReturnPath(query.ritorno) : undefined;
  const view = agendaView(query.periodo, query.data);
  const calendar = incompleteSite ? null : calendarSelection(query.calendario, query.data, today);
  const incompleteThrough = incompleteSite ? plusDays(today, -incompleteInterventionHistoryDays - 1) : undefined;
  const range = incompleteThrough ? { to: incompleteThrough, openOnly: false }
    : calendar ? calendarRange(calendar) : agendaRange(view, today);
  if (db) {
    const [items, sites] = await Promise.all([
      readAgenda(db, identity.org.id, range, { incompleteSite }),
      operationSites(db, identity.org.id),
    ]);
    const linkedJob = focusJob && !items.some(item => item.id === focusJob)
      ? (await readAgenda(db, identity.org.id, { to: '9999-12-31', openOnly: false }, { intervention: focusJob }))[0]
      : undefined;
    return <AgendaPage key={identity.org.id} identity={identity} today={today} view={view} calendar={calendar}
      items={items} sites={sites} focusJob={focusJob} attendanceReturn={attendanceReturn} linkedJob={linkedJob} incompleteSite={incompleteSite} incompleteThrough={incompleteThrough}/>;
  }
  const demo = demoAgenda(demoSeed(today), range);
  return <AgendaPage identity={identity} today={today} view={view} calendar={calendar} focusJob={focusJob} attendanceReturn={attendanceReturn}
    incompleteSite={incompleteSite} incompleteThrough={incompleteThrough} sites={demo.sites}
    items={incompleteSite ? demo.items.filter(job => job.site_id === incompleteSite && incompleteIntervention(job)) : demo.items}/>;
}
