import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { HomeDashboard } from '@/components/home-dashboard';
import { firstRolePage } from '@/lib/organization-roles';
import { pageSession } from '@/lib/backend';
import { romeDate } from '@/lib/domain';
import { emptyDashboardData } from '@/lib/home-dashboard-data';
import { performanceEnabled } from '@/lib/performance-rollout';
import { readDashboard } from '@/lib/home-dashboard-backend';
import { readDemoDashboard } from '@/lib/home-dashboard-demo';
import { hasPlatformAccess } from '@/lib/platform-overview-backend';
import { romeTime } from '@/lib/vehicle-periods';

export const metadata: Metadata = { title: 'Dashboard' };

export default async function Home({ searchParams }: { searchParams: Promise<{ azienda?: string | string[] }> }) {
  const { azienda } = await searchParams;
  const { identity, db, signedIn } = await pageSession(azienda);
  if (!identity) {
    if (signedIn && db && await hasPlatformAccess(db)) redirect('/accessi/aziende');
    redirect(signedIn ? '/login?errore=accesso' : '/login');
  }
  const now = new Date();
  const rolePage = firstRolePage(identity.org.role);
  if (rolePage !== '/') {
    const query = identity.orgs.length > 1 ? '?azienda=' + identity.org.id : '';
    redirect(rolePage + query);
  }
  const today = romeDate(now);
  const previews = !!db && performanceEnabled('dashboard', identity.org.id, identity.demo);
  const initial = db ? (previews ? emptyDashboardData : await readDashboard(db, identity.org.id, today)) : readDemoDashboard(today, false);
  return <HomeDashboard key={JSON.stringify([identity.org.id, identity.accountId, identity.email, identity.org.role])}
    previews={previews} identity={identity} today={today} initialTime={romeTime(now)} initial={initial}/>;
}
