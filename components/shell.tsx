'use client';

import { PwaWorkspace } from './pwa-workspace';

import Image from 'next/image';
import dynamic from 'next/dynamic';
import Link, { useLinkStatus } from 'next/link';
import { ChevronDown, ChevronLeft, ChevronRight, Hourglass, Menu, Search, Settings, ShieldCheck, X, LogOut, BriefcaseBusiness,
  PanelLeftClose, PanelLeftOpen, ArrowUpRight } from 'lucide-react';
import { createPortal } from 'react-dom';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { signOut } from '@/app/login/actions';
import { demoKey, getDemoBacking } from '@/lib/demo';
import { romeDate, type Identity } from '@/lib/domain';
import { demoMemberProfileChange, memberProfileSchema, type MemberProfile } from '@/lib/member-profile';
import { canVisitSection, managementSections, operationSections, workspaceNavigation, type WorkspaceSection } from '@/lib/workspace-navigation';
import { sidebarPreferenceKey, workspacePreferencesKey } from '@/lib/workspace-preferences';
import { NotificationBell } from './notification-bell';
import { FeedbackHost } from './feedback-toast';
import { FunctionDock } from './function-dock';
import { useOrganizationBranding } from './use-organization-branding';
import { UserAvatar } from './user-avatar';
import { usePreferenceStore, WorkspacePreferencesProvider } from './workspace-preferences';

const WorkspacePerformance = dynamic(() => import('./workspace-performance'), { ssr: false });

// Each page renders a new Shell, so retain the menu offsets for this browser tab.
const sidebarScrollOffsets = new Map<string, number>();

function rememberSidebarScroll(key: string, menu: HTMLElement | null) {
  if (menu?.clientHeight) sidebarScrollOffsets.set(key, Math.max(0, menu.scrollTop));
}

function restoreSidebarScroll(key: string, menu: HTMLElement | null) {
  if (menu?.clientHeight) menu.scrollTop = sidebarScrollOffsets.get(key) ?? 0;
}

function NavigationHint({ label }: { label: string }) {
  const { pending } = useLinkStatus();
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!pending) { setVisible(false); return; }
    const timer = window.setTimeout(() => setVisible(true), 180);
    return () => window.clearTimeout(timer);
  }, [pending]);
  if (!pending || !visible) return null;
  const host = document.getElementById('navigation-status');
  return <>
    <Hourglass size={17} className="nav-pending-icon" aria-hidden="true"/>
    {host && createPortal(<span className="nav-progress"><Hourglass size={16} aria-hidden="true"/> Apertura {label}…</span>, host)}
  </>;
}

export function orgLink(path: string, identity: Identity) {
  if (identity.orgs.length < 2) return path;
  const hash = path.indexOf('#');
  const url = hash < 0 ? path : path.slice(0, hash);
  return url + (url.includes('?') ? '&' : '?') + 'azienda=' + identity.org.id + (hash < 0 ? '' : path.slice(hash));
}

export function Shell({ identity, section, detail, onSearch, children }: {
  identity: Identity; section: WorkspaceSection; detail?: string;
  onSearch?: () => void; children: ReactNode;
}) {
  const preferenceStore = usePreferenceStore(identity);
  const { dock } = preferenceStore.preferences;
  const branding = useOrganizationBranding(identity);
  const mobile = useRef<HTMLDialogElement>(null);
  const mobileNav = useRef<HTMLDivElement>(null);
  const desktopNav = useRef<HTMLElement>(null);
  const sidebarToggle = useRef<HTMLButtonElement>(null);
  const searchLink = useRef<HTMLAnchorElement>(null);
  const profile = useRef<HTMLDetailsElement>(null);
  const [shortcutLabel, setShortcutLabel] = useState('Ctrl K');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [unavailableLogo, setUnavailableLogo] = useState<string>();
  const [demoProfile, setDemoProfile] = useState<MemberProfile>();
  const workspaceKey = workspacePreferencesKey(identity);
  const desktopScrollKey = workspaceKey + ':desktop-menu';
  const mobileScrollKey = workspaceKey + ':mobile-menu';
  const { demo, email } = identity;
  useLayoutEffect(() => {
    restoreSidebarScroll(desktopScrollKey, desktopNav.current);
  }, [desktopScrollKey, dock.enabled, sidebarCollapsed]);
  useLayoutEffect(() => {
    if (!demo) return;
    function load() {
      const member = getDemoBacking(romeDate()).access.members.find(person => person.email === email);
      const result = memberProfileSchema.safeParse(member);
      setDemoProfile(result.success ? result.data : undefined);
    }
    function onStorage(event: StorageEvent) {
      if (event.key === null || event.key === demoKey) load();
    }
    load();
    window.addEventListener(demoMemberProfileChange, load);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(demoMemberProfileChange, load);
      window.removeEventListener('storage', onStorage);
    };
  }, [demo, email]);
  useLayoutEffect(() => {
    try {
      setSidebarCollapsed(window.localStorage.getItem(sidebarPreferenceKey) === 'true');
    } catch { /* The menu can still be toggled when storage is unavailable. */ }
  }, []);
  useEffect(() => {
    if (/Mac|iPhone|iPad/i.test(navigator.platform)) setShortcutLabel('⌘ K');
    function shortcut(event: KeyboardEvent) {
      if ((!event.ctrlKey && !event.metaKey) || event.key.toLowerCase() !== 'k' || event.shiftKey || event.altKey
        || event.defaultPrevented || event.isComposing || document.querySelector('dialog[open]')) return;
      event.preventDefault();
      searchLink.current?.click();
    }
    const desktop = window.matchMedia('(min-width: 1061px)');
    function onDesktopChange() {
      if (!desktop.matches) return;
      restoreSidebarScroll(desktopScrollKey, desktopNav.current);
      if (mobile.current?.open) {
        mobile.current.close();
        const currentLink = desktopNav.current?.querySelector<HTMLElement>('[aria-current="page"]');
        currentLink?.focus();
        if (!currentLink || document.activeElement !== currentLink) sidebarToggle.current?.focus();
      }
    }
    function dismissProfile(event: PointerEvent) {
      if (profile.current?.open && event.target instanceof Node && !profile.current.contains(event.target)) profile.current.open = false;
    }
    window.addEventListener('keydown', shortcut);
    desktop.addEventListener('change', onDesktopChange);
    document.addEventListener('pointerdown', dismissProfile);
    return () => {
      window.removeEventListener('keydown', shortcut);
      desktop.removeEventListener('change', onDesktopChange);
      document.removeEventListener('pointerdown', dismissProfile);
    };
  }, [desktopScrollKey]);
  function openMobileMenu() {
    mobile.current?.showModal();
    restoreSidebarScroll(mobileScrollKey, mobileNav.current);
  }
  function closeMobileMenu() {
    rememberSidebarScroll(mobileScrollKey, mobileNav.current);
    mobile.current?.close();
  }
  function navigateFromSidebar() {
    if (mobile.current?.open) closeMobileMenu();
  }
  function toggleSidebar() {
    const collapsed = !sidebarCollapsed;
    setSidebarCollapsed(collapsed);
    try {
      window.localStorage.setItem(sidebarPreferenceKey, String(collapsed));
    } catch { /* Keep the current page usable when storage is unavailable. */ }
  }
  const sidebarToggleLabel = sidebarCollapsed ? 'Mostra menu laterale' : 'Nascondi menu laterale';
  const activeProfile = demo ? demoProfile : identity.profile;
  const displayName = activeProfile?.profile_alias ?? identity.name;
  const home = orgLink(workspaceNavigation.dashboard.href, identity);
  const access = orgLink(workspaceNavigation.accessi.href, identity);
  const { label: sectionLabel, href: sectionPath } = workspaceNavigation[section];
  const parentHref = section === 'cantieri' || section === 'agenda' || managementSections.includes(section) ? orgLink(sectionPath, identity) : undefined;
  function navLink(page: WorkspaceSection, compact: boolean) {
    const { label, href, icon: Icon } = workspaceNavigation[page];
    return <Link key={page} href={orgLink(href, identity)} prefetch={false} onNavigate={navigateFromSidebar}
      title={compact ? label : undefined} aria-current={section === page ? 'page' : undefined}
      className={'nav-link ' + (section === page ? 'nav-active' : '')}>
      <Icon size={18} aria-hidden="true"/> <span className="sidebar-label">{label}</span><NavigationHint label={label}/>
    </Link>;
  }
  function sidebar(compact = false) {
    const organizationName = branding.sidebar_name ?? identity.org.name;
    return <>
      <Link href={home} prefetch={false} className="brand" title={compact ? 'Imprelio' : undefined} onNavigate={navigateFromSidebar}>
        <Image src="/brand/imprelio-simbolo-originale.png" alt="" width={44} height={44} className="brand-icon" unoptimized/>
        <span className="sidebar-label">Imprelio<small>Gestione cantieri</small></span>
      </Link>
      <nav className="nav-main" aria-label="Menu principale">
        <p className="nav-label">OPERATIVITÀ</p>
        {operationSections.filter(page => canVisitSection(page, identity)).map(page => navLink(page, compact))}
        <p className="nav-label roadmap-label">GESTIONE</p>
        {managementSections.filter(page => canVisitSection(page, identity)).map(page => navLink(page, compact))}
      </nav>
      <div className="sidebar-footer" title={compact ? organizationName : undefined}>
        {branding.sidebar_logo && branding.sidebar_logo !== unavailableLogo
          ? <Image src={branding.sidebar_logo} alt="" width={36} height={36} className="org-icon org-logo" unoptimized
            onError={event => setUnavailableLogo(event.currentTarget.getAttribute('src') ?? undefined)}/>
          : <div className="org-icon"><BriefcaseBusiness size={17} aria-hidden="true"/></div>}
        <div className="sidebar-label"><strong translate="no">{organizationName}</strong>
          <small>{identity.demo ? 'Spazio dimostrativo' : 'Spazio di lavoro'}</small></div>
      </div>
    </>;
  }
  return <WorkspacePreferencesProvider store={preferenceStore}><PwaWorkspace identity={identity}><div className="app-shell" data-sidebar-collapsed={sidebarCollapsed || undefined}>
    <div id="navigation-status" role="status" aria-atomic="true"/>
    <a className="skip" href="#contenuto">Vai al contenuto</a>
    <aside id="desktop-sidebar" ref={desktopNav} className="sidebar"
      onScroll={event => rememberSidebarScroll(desktopScrollKey, event.currentTarget)}>{sidebar(dock.enabled)}</aside>
    <dialog ref={mobile} className="mobile-nav" aria-label="Navigazione"
      onCancel={() => rememberSidebarScroll(mobileScrollKey, mobileNav.current)} onClick={event => {
      if (event.target === event.currentTarget) closeMobileMenu();
    }}>
      <button className="icon-button nav-close" onClick={closeMobileMenu} aria-label="Chiudi menu"><X size={20}/></button>
      <div ref={mobileNav} className="mobile-nav-content" onScroll={event => rememberSidebarScroll(mobileScrollKey, event.currentTarget)}>
        {sidebar()}
      </div>
    </dialog>
    <div className="app-body">
      <header className="topbar">
        <div className="breadcrumbs">
          <button className="icon-button menu-trigger" onClick={openMobileMenu} aria-haspopup="dialog" aria-label="Apri menu"><Menu size={21}/></button>
          <button ref={sidebarToggle} type="button" className="icon-button sidebar-toggle" onClick={toggleSidebar}
            aria-controls="desktop-sidebar" aria-expanded={!sidebarCollapsed} aria-label={sidebarToggleLabel} title={sidebarToggleLabel}>
            {sidebarCollapsed ? <PanelLeftOpen size={21} aria-hidden="true"/> : <PanelLeftClose size={21} aria-hidden="true"/>}
          </button>
          <span className="breadcrumb-root">Area di lavoro</span><ChevronRight size={14} className="breadcrumb-root" />
          {detail && parentHref ? <Link href={parentHref} prefetch={false} className="breadcrumb-parent">
            <ChevronLeft size={14} className="breadcrumb-back" aria-hidden="true"/><span>{sectionLabel}</span>
          </Link> : <strong>{sectionLabel}</strong>}
          {detail && <><ChevronRight size={14} className="breadcrumb-separator" aria-hidden="true"/><strong className="breadcrumb-detail">{detail}</strong></>}
        </div>
        <div className="top-actions">
          <Link ref={searchLink} prefetch={false} className="global-search" aria-keyshortcuts="Control+K Meta+K" href={orgLink('/cantieri?cerca=1', identity)} onClick={event => {
            if (onSearch && !event.metaKey && !event.ctrlKey && !event.shiftKey) { event.preventDefault(); onSearch(); }
          }}><Search size={17} aria-hidden="true"/><span className="search-caption">Cerca cantieri</span><kbd aria-hidden="true">{shortcutLabel}</kbd></Link>
          <NotificationBell key={identity.org.id} identity={identity}/>
          <details ref={profile} className="profile" onBlur={event => {
            if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
          }} onKeyDown={event => {
            if (event.key === 'Escape' && event.currentTarget.open) {
              event.currentTarget.open = false;
              event.currentTarget.querySelector('summary')?.focus();
            }
          }}>
            <summary><UserAvatar name={displayName} icon={activeProfile?.profile_icon}/><span className="profile-name" translate="no">{displayName}</span><span className="sr-only"> · Profilo e azienda</span><ChevronDown size={13} className="profile-chevron" aria-hidden="true"/></summary>
            <div className="profile-menu">
              <strong translate="no">{displayName}</strong>
              <small>{identity.demo ? 'Profilo dimostrativo' : identity.email}</small>
              {identity.orgs.length > 1 && identity.orgs.map(org => <Link key={org.id} prefetch={false} href={'/?azienda=' + org.id}><ArrowUpRight size={16}/> {org.name}</Link>)}
              <Link href={orgLink(workspaceNavigation.impostazioni.href, identity)} prefetch={false}><Settings size={16} aria-hidden="true"/> Impostazioni</Link>
              {identity.org.role === 'admin' && <Link href={access} prefetch={false}><ShieldCheck size={16} /> Gestione accessi</Link>}
              {!identity.demo && <form action={signOut} data-pwa-signout=""><button><LogOut size={16} /> Esci</button></form>}
            </div>
          </details>
        </div>
      </header>
      <main id="contenuto" tabIndex={-1} className="content">{children}</main>
      {dock.enabled && <FunctionDock current={section} items={dock.sections.map(id => ({
        ...workspaceNavigation[id], id, href: orgLink(workspaceNavigation[id].href, identity),
      }))}/>}
      <FeedbackHost/>
      {identity.performancePilot && <WorkspacePerformance identity={identity} section={section}/>}
    </div>
  </div></PwaWorkspace></WorkspacePreferencesProvider>;
}
