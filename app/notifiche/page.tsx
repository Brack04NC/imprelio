import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { NotificationsWorkspace } from '@/components/notifications-workspace';
import { pageSession } from '@/lib/backend';

export const metadata: Metadata = { title: 'Centro notifiche' };

export default async function Notifiche({ searchParams }: { searchParams: Promise<{ azienda?: string | string[]; vista?: string }> }) {
  const query = await searchParams;
  const { identity, signedIn } = await pageSession(query.azienda);
  if (!identity) redirect(signedIn ? '/login?errore=accesso' : '/login');
  const history = query.vista === 'cronologia';
  return <NotificationsWorkspace key={`${identity.org.id}:${history}`} identity={identity} history={history}/>;
}
