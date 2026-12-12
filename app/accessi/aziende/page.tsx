import type { Metadata } from 'next';
import Link from 'next/link';
import styles from '@/components/settings-page.module.css';
import { notFound, redirect } from 'next/navigation';
import { LogOut } from 'lucide-react';
import { z } from 'zod';
import { signOut } from '@/app/login/actions';
import { PlatformOverview } from '@/components/platform-overview';
import { Shell } from '@/components/shell';
import { pageSession } from '@/lib/backend';
import { hasPlatformAccess, readPlatformAccounts, readPlatformCompanyOverview, readPlatformDemoPasswordTargets, readPlatformDirectory } from '@/lib/platform-overview-backend';
import type { PlatformDirectoryView } from '@/lib/platform-overview';

export const metadata: Metadata = { title: 'Aziende e utenti' };

export default async function Aziende({ searchParams }: {
  searchParams: Promise<{ azienda?: string | string[]; azienda_riepilogo?: string; q?: string; pagina?: string; vista?: string }>;
}) {
  const params = await searchParams;
  const { db, identity, signedIn } = await pageSession(params.azienda);
  if (!signedIn) redirect('/login');
  if (!db) notFound();

  const query = typeof params.q === 'string' ? params.q.trim().slice(0, 120) : '';
  const page = typeof params.pagina === 'string' && /^\d{1,9}$/.test(params.pagina) ? Math.max(1, Number(params.pagina)) : 1;
  const view: PlatformDirectoryView = params.vista === 'account' || params.vista === 'demo' ? params.vista : 'aziende';
  const selected = z.uuid().safeParse(params.azienda_riepilogo);
  let overview;
  try {
    if (!await hasPlatformAccess(db)) notFound();
    const [company, demoPasswordTargets] = selected.success ? await Promise.all([
      readPlatformCompanyOverview(db, selected.data), readPlatformDemoPasswordTargets(db, selected.data),
    ]) : [null, null];
    const directory = !company && view === 'aziende' ? await readPlatformDirectory(db, query, page) : null;
    const accounts = !company && view !== 'aziende' ? await readPlatformAccounts(db, query, page, view === 'demo') : null;
    const accountsAvailable = Boolean(company || view === 'aziende' || accounts);
    overview = <PlatformOverview directory={directory} accounts={accounts} company={company} demoPasswordTargets={demoPasswordTargets} query={query} view={view}
      page={page} accountsAvailable={accountsAvailable} workspaceId={identity?.org.id} canManageAccess={identity?.org.role === 'admin'}/>;
  } catch (error) {
    if ((error as { code?: string } | null)?.code === '42501') notFound();
    throw error;
  }

  return identity ? <Shell identity={identity} section="accessi">{overview}</Shell> :
    <main className="content">
      <header className="page-header"><strong>Imprelio</strong><div className={styles.actions}>
        <Link className="button secondary" href="/impostazioni?sezione=account">Account</Link>
        <form action={signOut} data-pwa-signout="">
          <button className="button secondary"><LogOut size={16} aria-hidden="true"/> Esci</button>
        </form>
      </div></header>
      {overview}
    </main>;
}
