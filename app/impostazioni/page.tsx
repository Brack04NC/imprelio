import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { FeedbackSettings } from '@/components/feedback-settings';
import { SettingsPage, type SettingsSection } from '@/components/settings-page';
import { Shell } from '@/components/shell';
import { pageSession } from '@/lib/backend';
import { hasPlatformAccess } from '@/lib/platform-overview-backend';

export const metadata: Metadata = { title: 'Impostazioni' };

export default async function Impostazioni({ searchParams }: { searchParams: Promise<{ azienda?: string | string[]; sezione?: string }> }) {
  const { azienda, sezione } = await searchParams;
  const { identity, signedIn, db } = await pageSession(azienda);
  const canReadFeedback = sezione === 'segnalazioni' && signedIn && db ? await hasPlatformAccess(db) : false;
  if (!identity && canReadFeedback) return <main className="content">
    <header className="page-header"><h1>Impostazioni</h1><Link className="button secondary" href="/accessi/aziende">Aziende e utenti</Link></header>
    <FeedbackSettings identity={null} canReadInbox/>
  </main>;
  if (!identity) redirect(signedIn ? '/login?errore=accesso' : '/login');

  let selected: SettingsSection = 'aspetto';
  if (sezione === 'scorciatoie' || sezione === 'dispositivi' || sezione === 'segnalazioni' || sezione === 'crediti') selected = sezione;
  if (sezione === 'azienda' || sezione === 'prezzari' || sezione === 'backup') {
    if (identity.org.role !== 'admin') notFound();
    selected = sezione;
  }
  return <Shell identity={identity} section="impostazioni">
    <SettingsPage key={`${identity.org.id}:${selected}`} identity={identity} selected={selected} canReadFeedback={canReadFeedback}/>
  </Shell>;
}
