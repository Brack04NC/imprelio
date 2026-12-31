import type { LucideIcon } from 'lucide-react';
import type { Identity } from './domain';
import { settingsPath, visibleSettingsSections, type SettingsSection } from './settings-navigation.ts';
import { canVisitSection, workspaceNavigation, type WorkspaceSection } from './workspace-navigation.ts';

type SearchIdentity = Pick<Identity, 'demo' | 'org'>;
type SearchEntry = {
  label: string;
  href: string;
  icon: LucideIcon;
  sectionLabel?: string;
  keywords: readonly string[];
};

const sectionKeywords: Partial<Record<WorkspaceSection, string[]>> = {
  dashboard: ['home', 'inizio', 'panoramica'],
  cantieri: ['cantiere', 'lavori'],
  agenda: ['calendario', 'intervento', 'interventi', 'appuntamenti'],
  programma: ['programmazione', 'pianificazione', 'assegnazioni', 'turni'],
  notifiche: ['notifica', 'avvisi'],
  accessi: ['utenti', 'inviti', 'autorizzazioni', 'ruoli'],
  clienti: ['cliente', 'anagrafica clienti'],
  magazzino: ['scorte', 'materiali', 'movimenti'],
  personale: ['dipendente', 'dipendenti', 'operai', 'squadre'],
  presenze: ['presenza', 'ore', 'orari', 'assenze', 'ferie'],
  amministrazione: ['amministrativo'],
  'archivio-documenti': ['documento', 'archivio', 'OCR', 'PDF', 'scansione', 'ricerca documentale'],
  'computi-metrici': ['computo', 'misurazioni'],
  'preventivi-computo': ['preventivo', 'importa computo'],
  statistiche: ['report', 'statistica'],
  bilanci: ['bilancio', 'contabilità', 'conti'],
  cestino: ['eliminati', 'ripristino'],
  impostazioni: ['configurazione', 'preferenze', 'aspetto', 'tema', 'colori', 'caratteri'],
};

const settingsKeywords: Partial<Record<SettingsSection, string[]>> = {
  account: ['profilo'],
  scorciatoie: ['dock', 'barra mobile'],
  dispositivi: ['app', 'PWA', 'offline', 'push', 'notifiche', 'installa'],
  azienda: ['logo', 'dati aziendali'],
  prezzari: ['prezzario', 'listini'],
  'indicizzazione-documenti': ['OCR', 'indice', 'elaborazione documenti'],
  backup: ['esporta', 'esportazione', 'ripristino'],
};

const contextualEntries = [
  { section: 'cantieri', label: 'Cerca cantieri', query: '?cerca=1', keywords: ['ricerca cantiere', 'trova cantieri'] },
  { section: 'amministrazione', label: 'Fatture', query: '?tipo=invoice', keywords: ['fattura'] },
  { section: 'amministrazione', label: 'Ordini', query: '?tipo=order', keywords: ['ordine'] },
  { section: 'amministrazione', label: 'Documenti di trasporto', query: '?tipo=ddt', keywords: ['DDT', 'documento di trasporto'] },
  { section: 'archivio-documenti', label: 'Caricati', query: '?vista=caricati', keywords: ['originale', 'originali', 'file caricati'] },
] as const;

export function workspaceSearchCatalog(identity: SearchIdentity) {
  const entries: SearchEntry[] = [];
  for (const section of Object.keys(workspaceNavigation) as WorkspaceSection[]) {
    if (!canVisitSection(section, identity)) continue;
    const navigation = workspaceNavigation[section];
    if (section === 'archivio-documenti' && !identity.demo) {
      entries.push({ ...navigation, label: 'Tutti', sectionLabel: navigation.label,
        keywords: [...(sectionKeywords[section] ?? []), 'tutti i documenti'] });
    } else {
      entries.push({ ...navigation, keywords: sectionKeywords[section] ?? [] });
    }
  }
  for (const { section, label, query, keywords } of contextualEntries) {
    if (!canVisitSection(section, identity) || (section === 'archivio-documenti' && identity.demo)) continue;
    const navigation = workspaceNavigation[section];
    entries.push({ label, href: navigation.href + query, icon: navigation.icon, sectionLabel: navigation.label, keywords });
  }
  if (canVisitSection('impostazioni', identity)) {
    for (const { id, label, icon } of visibleSettingsSections(identity)) {
      if (id === 'aspetto') continue; // Same destination as the main settings entry.
      entries.push({ label, icon, href: settingsPath(id), sectionLabel: 'Impostazioni', keywords: settingsKeywords[id] ?? [] });
      if (id === 'account' && !identity.demo) {
        entries.push({ label: 'Cambio password', icon, href: settingsPath(id) + '#account-password-title',
          sectionLabel: 'Impostazioni', keywords: ['cambia password', 'nuova password'] });
      }
    }
  }
  return entries;
}

function normalizeSearch(value: string) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function oneTypo(query: string, word: string) {
  if (query.length < 5 || Math.abs(query.length - word.length) > 1) return false;
  const shorter = query.length <= word.length ? query : word;
  const longer = query.length <= word.length ? word : query;
  let index = 0;
  while (index < shorter.length && shorter[index] === longer[index]) index++;
  if (shorter.length !== longer.length) return shorter.slice(index) === longer.slice(index + 1);
  return shorter.slice(index + 1) === longer.slice(index + 1)
    || (shorter[index] === longer[index + 1] && shorter[index + 1] === longer[index]
      && shorter.slice(index + 2) === longer.slice(index + 2));
}

function scoreWord(query: string, words: string[], keywordWords: string[]): number {
  if (words.includes(query)) return 4;
  if (words.some(word => word.startsWith(query))) return 3;
  if (words.some(word => word.includes(query))) return 2;
  if (keywordWords.some(word => word.startsWith(query))) return 1;
  if ([...words, ...keywordWords].some(word => oneTypo(query, word))) return 0;
  return -1;
}

export function rankWorkspaceSearch(entries: SearchEntry[], input: string) {
  const query = normalizeSearch(input);
  if (!query) return entries;
  const tokens = [...new Set(query.split(' '))];
  return entries.flatMap(entry => {
    const label = normalizeSearch(entry.label);
    const title = normalizeSearch([entry.sectionLabel, entry.label].filter(Boolean).join(' '));
    const words = title.split(' ');
    const keywordWords = normalizeSearch(entry.keywords.join(' ')).split(' ');
    const matches = tokens.map(token => scoreWord(token, words, keywordWords));
    if (matches.includes(-1)) return [];
    const exact = label === query ? 2 : title === query ? 1 : 0;
    return [{ entry, exact, score: matches.reduce((sum, match) => sum + match, 0) }];
  }).sort((a, b) => b.exact - a.exact || b.score - a.score).map(({ entry }) => entry);
}
