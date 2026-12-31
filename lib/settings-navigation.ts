import { Building2, Calculator, CircleUserRound, Database, HardDriveDownload, Info, LayoutGrid, MessageSquarePlus, Palette, Smartphone } from 'lucide-react';
import type { Identity } from './domain';

export const settingsNavigation = [
  { id: 'account', label: 'Account', icon: CircleUserRound },
  { id: 'aspetto', label: 'Aspetto', icon: Palette },
  { id: 'scorciatoie', label: 'Scorciatoie', icon: LayoutGrid },
  { id: 'dispositivi', label: 'App e dispositivi', icon: Smartphone },
  { id: 'azienda', label: 'Azienda', icon: Building2, admin: true },
  { id: 'prezzari', label: 'Prezzari regionali', icon: Calculator, admin: true },
  { id: 'indicizzazione-documenti', label: 'Indicizzazione documenti', icon: Database, admin: true, onlineOnly: true },
  { id: 'backup', label: 'Backup', icon: HardDriveDownload, admin: true },
  { id: 'segnalazioni', label: 'Segnalazioni', icon: MessageSquarePlus },
  { id: 'crediti', label: 'Crediti', icon: Info },
] as const;

export type SettingsSection = typeof settingsNavigation[number]['id'];

export function visibleSettingsSections(identity: Pick<Identity, 'org' | 'demo'>) {
  return settingsNavigation.filter(item => (!('admin' in item) || identity.org.role === 'admin')
    && (!('onlineOnly' in item) || !identity.demo));
}

export function settingsPath(section: SettingsSection) {
  return section === 'aspetto' ? '/impostazioni' : `/impostazioni?sezione=${section}`;
}
