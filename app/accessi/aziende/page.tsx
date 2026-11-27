import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { LogOut } from 'lucide-react';
import { z } from 'zod';
import { signOut } from '@/app/login/actions';
import { PlatformOverview } from '@/components/platform-overview';
import { Shell } from '@/components/shell';
import { session } from '@/lib/backend';
import { hasPlatformAccess, readPlatformCompany, readPlatformDirectory } from '@/lib/platform-overview-backend';

export const metadata: Metadata = { title: 'Aziende e utenti' };

export default async function Aziende({ searchParams }: {
  searchParams: Promise<{ azienda?: string; azienda_riepilogo?: string; q?: string; pagina?: string }>;
}) {
  const params = await searchParams;
  const { db, identity, signedIn } = await session(typeof params.azienda === 'string' ? params.azienda : null);
  if (!signedIn) redirect('/login');
  if (!db || !await hasPlatformAccess(db)) notFound();

  const query = typeof params.q === 'string' ? params.q.trim().slice(0, 120) : '';
  const page = typeof params.pagina === 'string' && /^\d{1,9}$/.test(params.pagina) ? Math.max(1, Number(params.pagina)) : 1;
  const selected = z.uuid().safeParse(params.azienda_riepilogo);
  const data = await Promise.all([
    readPlatformDirectory(db, query, page),
    selected.success ? readPlatformCompany(db, selected.data) : Promise.resolve(null),
  ]).catch(error => {
    if ((error as { code?: string } | null)?.code === '42501') notFound();
    throw error;
  });
  const [directory, company] = data;
  const overview = <PlatformOverview directory={directory} company={company} query={query}
    workspaceId={identity?.org.id} canManageAccess={identity?.org.role === 'admin'}/>;

  return identity ? <Shell identity={identity} section="accessi">{overview}</Shell> :
    <main className="content">
      <header className="page-header"><strong>Imprelio</strong><form action={signOut} data-pwa-signout="">
        <button className="button secondary"><LogOut size={16} aria-hidden="true"/> Esci</button>
      </form></header>
      {overview}
    </main>;
}
