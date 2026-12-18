'use client';

import Image from 'next/image';
import Link from 'next/link';
import { ArrowDown, ArrowUp, Building2, Calculator, CircleUserRound, Database, Globe, HardDriveDownload, Info, LayoutGrid, Mail, MessageSquarePlus, Palette, Phone, Plus, Smartphone, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Identity } from '@/lib/domain';
import { hasLegacyWorkspaceAccess } from '@/lib/organization-roles';
import { dashboardStorageKey, defaultDashboardWidgets, parseDashboardWidgets, type DashboardWidget } from '@/lib/home-dashboard';
import { canVisitSection, dockSections, workspaceNavigation, type WorkspaceSection } from '@/lib/workspace-navigation';
import { defaultAppearance, defaultWorkspacePreferences, sidebarPreferenceKey, workspaceFonts, workspaceSizes, workspaceThemes,
  type AppearancePreferences, type DockPreferences } from '@/lib/workspace-preferences';
import { AccountSettings } from './account-settings';
import { CompanySettings } from './company-settings';
import { OrganizationBrandingSettings } from './organization-branding-settings';
import { RegionalCatalogSettings } from './regional-catalog-settings';
import { BackupSettings } from './backup-settings';
import { FeedbackSettings } from './feedback-settings';
import { DocumentIndexSettings } from './document-index-settings';
import { orgLink } from './shell';
import { appearancePreviewStyle, useWorkspacePreferences } from './workspace-preferences';
import { PwaInstall } from './pwa-install';
import { PwaOfflineSettings } from './pwa-offline-settings';
import { PwaPushSettings } from './pwa-push-settings';
import styles from './settings-page.module.css';

const sections = [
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
export type SettingsSection = typeof sections[number]['id'];

export function SettingsPage({ identity, selected, canReadFeedback }: { identity: Identity; selected: SettingsSection; canReadFeedback: boolean }) {
  return <div className={styles.workspace} data-performance-ready={selected === 'aspetto' ? 'impostazioni' : undefined}>
    <header className="page-header"><div><h1>Impostazioni</h1><p>{identity.org.name}</p></div></header>
    <nav className={styles.sections} aria-label="Sezioni impostazioni">
      {sections.filter(item => (!('admin' in item) || identity.org.role === 'admin') && (!('onlineOnly' in item) || !identity.demo)).map(({ id, label, icon: Icon }) =>
        <Link key={id} href={orgLink(id === 'aspetto' ? '/impostazioni' : `/impostazioni?sezione=${id}`, identity)}
          aria-current={id === selected ? 'page' : undefined} prefetch={false}><Icon size={18} aria-hidden="true"/> {label}</Link>)}
    </nav>
    {selected === 'account' && <AccountSettings demo={identity.demo}/>}
    {selected === 'aspetto' && <AppearanceSettings/>}
    {selected === 'scorciatoie' && <DockSettings identity={identity}/>}
    {selected === 'dispositivi' && <>
      <section className={styles.panel} aria-labelledby="imprelio-install-title">
        <header className={styles.panelHead}><h2 id="imprelio-install-title">Installa Imprelio</h2></header>
        <div className={styles.editor}><PwaInstall/></div>
      </section>
      {hasLegacyWorkspaceAccess(identity.org.role) && <>
        <PwaOfflineSettings key={identity.email + ':' + identity.org.id} identity={identity}/>
        <PwaPushSettings key={'push:' + identity.email + ':' + identity.org.id} identity={identity}/>
      </>}
    </>}
    {selected === 'azienda' && <><CompanySettings identity={identity}/><OrganizationBrandingSettings identity={identity}/></>}
    {selected === 'prezzari' && <RegionalCatalogSettings identity={identity}/>}
    {selected === 'indicizzazione-documenti' && <DocumentIndexSettings organization={identity.org.id}/>}
    {selected === 'backup' && <WorkspaceBackup identity={identity}/>}
    {selected === 'segnalazioni' && <FeedbackSettings identity={identity} canReadInbox={canReadFeedback}/>}
    {selected === 'crediti' && <section className={`${styles.panel} ${styles.credits}`} aria-labelledby="credits-title">
      <header className={`${styles.panelHead} ${styles.creditsHead}`}>
        <Info size={20} aria-hidden="true"/><h2 id="credits-title">Crediti</h2>
      </header>
      <div className={`${styles.editor} ${styles.creditsBody}`}>
        <Image src="/brand/doublen-logo-dark.svg" alt="DoubleN Digital Solutions" width={390} height={96}
          className={styles.creditsLogo} unoptimized/>
        <p>Sviluppo della WebApp e della PWA a cura di DoubleN.</p>
        <ul className={styles.creditsContacts} aria-label="Contatti DoubleN" role="list">
          <li><a href="https://doublen.it/" target="_blank" rel="noopener noreferrer"><Globe size={18} aria-hidden="true"/>
            <span>doublen.it<span className="sr-only"> (si apre in una nuova scheda)</span></span>
          </a></li>
          <li><a href="mailto:info@doublen.it"><Mail size={18} aria-hidden="true"/><span>info@doublen.it</span></a></li>
          <li><a href="tel:+393382809016"><Phone size={18} aria-hidden="true"/><span>338 280 9016</span></a></li>
        </ul>
      </div>
    </section>}
  </div>;
}

function AppearanceSettings() {
  const { preferences, save } = useWorkspacePreferences();
  const [draft, setDraft] = useState(preferences.appearance);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  useEffect(() => setDraft(preferences.appearance), [preferences.appearance]);

  function change(update: Partial<AppearancePreferences>) {
    setFeedback('');
    setError('');
    setDraft(current => ({ ...current, ...update }));
  }

  return <section aria-labelledby="appearance-title" className={styles.panel}>
    <header className={styles.panelHead}><h2 id="appearance-title">Aspetto del gestionale</h2>
      <p>Le preferenze sono personali e vengono salvate in questo browser.</p></header>
    <form className={styles.editor} onSubmit={event => {
      event.preventDefault();
      const saved = save({ appearance: draft });
      setFeedback(saved ? 'Aspetto salvato.' : '');
      setError(saved ? '' : 'Il browser non ha salvato le preferenze. Verifica che la memoria locale sia disponibile.');
    }}>
      <div className={styles.appearanceGrid}>
        <div className={styles.fields}>
          <label>Tema<select value={draft.theme} onChange={event => {
            const theme = event.target.value as AppearancePreferences['theme'];
            change({ theme, accent: workspaceThemes[theme].accent, background: null });
          }}>
            {Object.entries(workspaceThemes).map(([id, theme]) => <option key={id} value={id}>{theme.label}</option>)}
          </select></label>
          <label>Colore principale<span className={styles.colorField}>
            <input type="color" value={draft.accent} onChange={event => change({ accent: event.target.value })}/><span>{draft.accent.toUpperCase()}</span>
          </span></label>
          <label>Tinta dello sfondo<span className={styles.colorField}>
            <input type="color" value={draft.background ?? workspaceThemes[draft.theme].background} onChange={event => change({ background: event.target.value })}/>
            <span>{(draft.background ?? workspaceThemes[draft.theme].background).toUpperCase()}</span>
          </span></label>
          <label>Carattere<select value={draft.font} onChange={event => change({ font: event.target.value as AppearancePreferences['font'] })}>
            {Object.entries(workspaceFonts).map(([id, font]) => <option key={id} value={id}>{font.label}</option>)}
          </select></label>
          <label>Dimensione del testo<select value={draft.size} onChange={event => change({ size: event.target.value as AppearancePreferences['size'] })}>
            {Object.entries(workspaceSizes).map(([id, size]) => <option key={id} value={id}>{size.label}</option>)}
          </select></label>
          <label className={styles.check}><input type="checkbox" checked={draft.bold} onChange={event => change({ bold: event.target.checked })}/> Testo in grassetto</label>
        </div>
        <div className={styles.preview} style={appearancePreviewStyle(draft)}>
          <div className={styles.previewNav} aria-hidden="true"/>
          <div className={styles.previewBody}>
            <p>Anteprima</p>
            <div className={styles.previewCard}><strong>Agenda del cantiere</strong><p>Sopralluogo programmato</p><span>Vedi attività</span></div>
          </div>
        </div>
      </div>
      <div className={styles.actions}>
        <button type="submit" className="button primary">Salva aspetto</button>
        <button type="button" className="button secondary" onClick={() => change(defaultAppearance)}>Ripristina predefiniti</button>
      </div>
      <p className={styles.status} role="status">{feedback}</p>
      {error && <p className="form-error" role="alert">{error}</p>}
    </form>
  </section>;
}

function DockSettings({ identity }: { identity: Identity }) {
  const { preferences, save } = useWorkspacePreferences();
  const [draft, setDraft] = useState(preferences.dock);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  useEffect(() => setDraft(preferences.dock), [preferences.dock]);
  const available = dockSections.filter(section => canVisitSection(section, identity) && !draft.sections.includes(section));

  function change(update: Partial<DockPreferences>) {
    setFeedback('');
    setError('');
    setDraft(dock => ({ ...dock, ...update }));
  }

  function move(section: WorkspaceSection, step: -1 | 1) {
    const index = draft.sections.indexOf(section);
    const next = [...draft.sections];
    const destination = index + step;
    if (destination < 0 || destination >= next.length) return;
    [next[index], next[destination]] = [next[destination], next[index]];
    change({ sections: next });
    setFeedback(`${workspaceNavigation[section].label} spostata in posizione ${destination + 1}.`);
    requestAnimationFrame(() => document.getElementById(`dock-edit-${section}`)?.focus());
  }

  function remove(section: WorkspaceSection) {
    change({ sections: draft.sections.filter(item => item !== section) });
    requestAnimationFrame(() => document.getElementById(`dock-add-${section}`)?.focus());
  }

  function add(section: WorkspaceSection) {
    change({ sections: [...draft.sections, section] });
    requestAnimationFrame(() => document.getElementById(`dock-edit-${section}`)?.focus());
  }

  return <section aria-labelledby="dock-title" className={styles.panel}>
    <header className={styles.panelHead}><h2 id="dock-title">Dock delle funzioni</h2>
      <p>Scegli quali scorciatoie mostrare e in quale ordine. Con il dock attivo, il menu laterale su desktop mostra solo le icone.</p></header>
    <form className={styles.editor} onSubmit={event => {
      event.preventDefault();
      if (draft.enabled && draft.sections.length === 0) {
        setError('Aggiungi almeno una scorciatoia oppure nascondi il dock.');
        return;
      }
      const saved = save({ dock: draft });
      setFeedback(saved ? 'Scorciatoie salvate.' : '');
      setError(saved ? '' : 'Il browser non ha salvato le scorciatoie. Verifica che la memoria locale sia disponibile.');
    }}>
      <label className={styles.check}><input type="checkbox" checked={draft.enabled} onChange={event => change({ enabled: event.target.checked })}/> Mostra il dock</label>
      <div className={styles.dockEditor}>
        <div><h3>Nel dock</h3>
          {draft.sections.length === 0 && <p className={styles.empty}>Nessuna scorciatoia selezionata.</p>}
          <ol className={styles.dockList}>
            {draft.sections.map((section, index) => {
              const { icon: Icon, label } = workspaceNavigation[section];
              return <li key={section} id={`dock-edit-${section}`} tabIndex={-1}>
                <span><Icon size={18} aria-hidden="true"/>{label}</span>
                <div className={styles.reorder}>
                  <button type="button" className="icon-button" onClick={() => move(section, -1)} disabled={index === 0} aria-label={`Sposta prima: ${label}`} title="Sposta prima"><ArrowUp size={18} aria-hidden="true"/></button>
                  <button type="button" className="icon-button" onClick={() => move(section, 1)} disabled={index === draft.sections.length - 1} aria-label={`Sposta dopo: ${label}`} title="Sposta dopo"><ArrowDown size={18} aria-hidden="true"/></button>
                  <button type="button" className="icon-button" onClick={() => remove(section)} aria-label={`Rimuovi ${label}`} title="Rimuovi dal dock"><X size={18} aria-hidden="true"/></button>
                </div>
              </li>;
            })}
          </ol>
        </div>
        <div><h3>Aggiungi scorciatoie</h3>
          {available.length ? <ul className={styles.available}>{available.map(section => <li key={section}>
            <button type="button" className="button secondary" id={`dock-add-${section}`} onClick={() => add(section)}>
              <Plus size={16} aria-hidden="true"/>{workspaceNavigation[section].label}
            </button>
          </li>)}</ul> : <p className={styles.empty}>Tutte le scorciatoie disponibili sono già nel dock.</p>}
        </div>
      </div>
      <div className={styles.actions}>
        <button type="submit" className="button primary">Salva scorciatoie</button>
        <button type="button" className="button secondary" onClick={() => change(defaultWorkspacePreferences(identity).dock)}>Ripristina predefiniti</button>
      </div>
      <p className={styles.status} role="status">{feedback}</p>
      {error && <p className="form-error" role="alert">{error}</p>}
    </form>
  </section>;
}

function WorkspaceBackup({ identity }: { identity: Identity }) {
  const { preferences } = useWorkspacePreferences();
  return <BackupSettings identity={identity} getPreferences={() => {
    let dashboard: readonly DashboardWidget[] = defaultDashboardWidgets;
    let sidebarCollapsed = false;
    try {
      sidebarCollapsed = window.localStorage.getItem(sidebarPreferenceKey) === 'true';
      dashboard = parseDashboardWidgets(JSON.parse(window.localStorage.getItem(dashboardStorageKey(identity)) ?? 'null')) ?? dashboard;
    } catch { /* Include the default layout if local browser data is unavailable. */ }
    return { ...preferences, dashboard, sidebarCollapsed };
  }}/>;
}
