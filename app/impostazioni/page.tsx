import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { AccountSettings } from '@/components/account-settings';
import { FeedbackSettings } from '@/components/feedback-settings';
import { SettingsPage, type SettingsSection } from '@/components/settings-page';
import { Shell } from '@/components/shell';
import { pageSession } from '@/lib/backend';
import { hasPlatformAccess } from '@/lib/platform-overview-backend';
import styles from '@/components/settings-page.module.css';

export const metadata: Metadata = { title: 'Impostazioni' };

export default async function Impostazioni({ searchParams }: { searchParams: Promise<{ azienda?: string | string[]; sezione?: string }> }) {
  const { azienda, sezione } = await searchParams;
  const { identity, signedIn, db } = await pageSession(azienda);
  const platformAccess = signedIn && db && (sezione === 'segnalazioni' || (!identity && sezione === 'account'))
    ? await hasPlatformAccess(db) : false;
  const canReadFeedback = sezione === 'segnalazioni' && platformAccess;
  if (!identity && platformAccess) return <main className="content">
    <header className="page-header"><h1>Impostazioni</h1><Link className="button secondary" href="/accessi/aziende">Aziende e utenti</Link></header>
    <nav className={styles.sections} aria-label="Sezioni impostazioni">
      <Link href="/impostazioni?sezione=account" aria-current={sezione === 'account' ? 'page' : undefined}>Account</Link>
      <Link href="/impostazioni?sezione=segnalazioni" aria-current={canReadFeedback ? 'page' : undefined}>Segnalazioni</Link>
    </nav>
    {sezione === 'account' ? <AccountSettings/> : <FeedbackSettings identity={null} canReadInbox/>}
  </main>;
  if (!identity) redirect(signedIn ? '/login?errore=accesso' : '/login');

  let selected: SettingsSection = 'aspetto';
  if (sezione === 'account' || sezione === 'scorciatoie' || sezione === 'dispositivi' || sezione === 'segnalazioni' || sezione === 'crediti') selected = sezione;
  if (sezione === 'azienda' || sezione === 'prezzari' || sezione === 'backup' || sezione === 'indicizzazione-documenti') {
    if (identity.org.role !== 'admin' || (sezione === 'indicizzazione-documenti' && !db)) notFound();
    selected = sezione;
  }
  return <Shell identity={identity} section="impostazioni">
    <SettingsPage key={JSON.stringify([identity.accountId ?? identity.email, identity.org.id, identity.org.role, selected])} identity={identity} selected={selected} canReadFeedback={canReadFeedback}/>
  </Shell>;
}
