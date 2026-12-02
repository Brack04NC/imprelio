import { Archive, Bell, Building2, Calculator, CalendarCheck, CalendarDays, CalendarRange, ChartNoAxesCombined, FileText, FileUp,
  HardHat, LayoutDashboard, Settings, ShieldCheck, Trash2, Users, Wallet, Warehouse } from 'lucide-react';
import type { Identity } from './domain';
import { canAccessSection } from './organization-roles.ts';
import { areas } from './operation-types.ts';

export const workspaceNavigation = {
  dashboard: { label: 'Dashboard', href: '/', icon: LayoutDashboard },
  cantieri: { label: 'Cantieri', href: '/cantieri', icon: HardHat },
  agenda: { label: 'Agenda', href: '/agenda', icon: CalendarDays },
  programma: { label: 'Programma', href: '/programma', icon: CalendarRange },
  notifiche: { label: 'Notifiche', href: '/notifiche', icon: Bell },
  accessi: { label: 'Gestione accessi', href: '/accessi', icon: ShieldCheck },
  clienti: { label: 'Clienti', href: '/clienti', icon: Building2 },
  magazzino: { label: areas.magazzino.title, href: '/gestione/magazzino', icon: Warehouse },
  personale: { label: areas.personale.title, href: '/gestione/personale', icon: Users },
  presenze: { label: 'Presenze', href: '/gestione/presenze', icon: CalendarCheck },
  amministrazione: { label: areas.amministrazione.title, href: '/gestione/amministrazione', icon: FileText },
  'archivio-documenti': { label: 'Archivio documenti', href: '/gestione/archivio-documenti', icon: Archive },
  'computi-metrici': { label: areas['computi-metrici'].title, href: '/gestione/computi-metrici', icon: Calculator },
  'preventivi-computo': { label: 'Preventivi da PDF', href: '/gestione/preventivi-computo', icon: FileUp },
  statistiche: { label: 'Statistiche', href: '/gestione/statistiche', icon: ChartNoAxesCombined },
  bilanci: { label: 'Bilanci e conti', href: '/gestione/bilanci', icon: Wallet },
  cestino: { label: 'Cestino', href: '/gestione/cestino', icon: Trash2 },
  impostazioni: { label: 'Impostazioni', href: '/impostazioni', icon: Settings },
} as const;

export type WorkspaceSection = keyof typeof workspaceNavigation;
export const operationSections: readonly WorkspaceSection[] = ['dashboard', 'cantieri', 'agenda', 'programma', 'notifiche', 'accessi'];
export const managementSections: readonly WorkspaceSection[] = ['clienti', 'magazzino', 'personale', 'presenze', 'amministrazione',
  'archivio-documenti', 'computi-metrici', 'preventivi-computo', 'statistiche', 'bilanci', 'cestino', 'impostazioni'];
export const dockSections: readonly WorkspaceSection[] = ['dashboard', 'cantieri', 'agenda', 'programma', 'clienti', 'magazzino', 'personale',
  'presenze', 'computi-metrici', 'preventivi-computo', 'amministrazione', 'archivio-documenti', 'notifiche', 'statistiche', 'bilanci',
  'accessi', 'cestino', 'impostazioni'];

export function canVisitSection(section: WorkspaceSection, identity: Identity) {
  return canAccessSection(identity.org.role, section);
}
