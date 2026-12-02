import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { Shell } from '@/components/shell';
import { WeeklyProgram } from '@/components/weekly-program';
import { pageSession } from '@/lib/backend';
import { calendarSelection } from '@/lib/calendar';
import { romeDate } from '@/lib/domain';

export const metadata: Metadata = { title: 'Programma' };

type Props = {
  searchParams: Promise<{ azienda?: string | string[]; data?: string; cantiere?: string }>;
};

export default async function Programma({ searchParams }: Props) {
  const query = await searchParams;
  const { identity, signedIn } = await pageSession(query.azienda, 'programma');
  if (!identity) redirect(signedIn ? '/login?errore=accesso' : '/login');
  const today = romeDate();
  const date = calendarSelection('settimana', query.data, today)?.date ?? today;
  const site = z.uuid().toLowerCase().safeParse(query.cantiere);
  return <Shell key={identity.org.id} identity={identity} section="programma">
    <WeeklyProgram identity={identity} today={today} date={date} siteId={site.success ? site.data : null}/>
  </Shell>;
}
