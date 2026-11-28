import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { SettingsPage, type SettingsSection } from '@/components/settings-page';
import { Shell } from '@/components/shell';
import { pageSession } from '@/lib/backend';

export const metadata: Metadata = { title: 'Impostazioni' };

export default async function Impostazioni({ searchParams }: { searchParams: Promise<{ azienda?: string | string[]; sezione?: string }> }) {
  const { azienda, sezione } = await searchParams;
  const { identity, signedIn } = await pageSession(azienda);
  if (!identity) redirect(signedIn ? '/login?errore=accesso' : '/login');

  let selected: SettingsSection = 'aspetto';
  if (sezione === 'scorciatoie' || sezione === 'dispositivi') selected = sezione;
  if (sezione === 'azienda' || sezione === 'prezzari' || sezione === 'backup') {
    if (identity.org.role !== 'admin') notFound();
    selected = sezione;
  }
  return <Shell identity={identity} section="impostazioni">
    <SettingsPage key={`${identity.org.id}:${selected}`} identity={identity} selected={selected}/>
  </Shell>;
}
