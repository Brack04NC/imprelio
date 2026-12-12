import Link from 'next/link';
import { organizationRoleLabels } from '@/lib/organization-roles';
import { ArrowLeft, Building2, Calculator, ChevronLeft, ChevronRight, ClipboardList, FileText, HardHat, Search, ShieldCheck, Trash2, Users, Wallet, Warehouse, type LucideIcon } from 'lucide-react';
import type { DemoPasswordTarget, PlatformAccountDirectory, PlatformCompany, PlatformDirectory, PlatformDirectoryView } from '@/lib/platform-overview';
import { DemoPasswordControl } from './demo-password-control';
import styles from './platform-overview.module.css';

const directoryPath = '/accessi/aziende';
const number = new Intl.NumberFormat('it-IT');
type CountKey = keyof PlatformCompany['counts'];
const directoryViews: Record<PlatformDirectoryView, string> = {
  aziende: 'Aziende', account: 'Account attivi', demo: 'Account demo',
};

const countGroups: { title: string; icon: LucideIcon; rows: [CountKey, string][] }[] = [
  { title: 'Cantieri e clienti', icon: HardHat, rows: [
    ['clients', 'Clienti'], ['sites', 'Cantieri'], ['interventions', 'Interventi'],
  ] },
  { title: 'Personale', icon: Users, rows: [
    ['employees', 'Dipendenti'], ['workers', 'Operai'], ['crews', 'Squadre'], ['site_staff_assignments', 'Assegnazioni ai cantieri'],
    ['attendance', 'Registrazioni presenze'], ['worker_deadlines', 'Scadenze operai'],
  ] },
  { title: 'Magazzino e veicoli', icon: Warehouse, rows: [
    ['articles', 'Articoli esclusi i veicoli'], ['movements', 'Movimenti di magazzino'], ['vehicles', 'Veicoli'],
    ['vehicle_assignments', 'Assegnazioni veicoli'], ['vehicle_logs', 'Voci del registro veicoli'], ['programme_equipment', 'Attrezzature pianificate'],
  ] },
  { title: 'Computi e preventivi', icon: Calculator, rows: [
    ['estimates', 'Computi metrici'], ['estimate_pdfs', 'PDF dei computi'], ['estimate_rates', 'Voci di listino'], ['estimate_quotes', 'Preventivi da computo'],
  ] },
  { title: 'Documenti', icon: FileText, rows: [
    ['documents', 'Documenti importati'], ['invoices', 'Fatture'], ['orders', 'Ordini'], ['ddts', 'DDT'],
  ] },
  { title: 'Contabilità', icon: Wallet, rows: [
    ['financial_accounts', 'Conti finanziari'], ['financial_entries', 'Movimenti contabili'],
  ] },
  { title: 'Ponteggi e noleggi', icon: ClipboardList, rows: [
    ['scaffold_records', 'Schede ponteggi'], ['scaffold_rentals', 'Noleggi'], ['scaffold_extensions', 'Proroghe'],
  ] },
];

function memberRole(role: string) {
  return Object.hasOwn(organizationRoleLabels, role) ? organizationRoleLabels[role as keyof typeof organizationRoleLabels] : role;
}

function directoryHref(view: PlatformDirectoryView, query: string, page: number, workspaceId?: string, companyId?: string) {
  const params = new URLSearchParams();
  if (workspaceId) params.set('azienda', workspaceId);
  if (view !== 'aziende') params.set('vista', view);
  if (query) params.set('q', query);
  if (page > 1) params.set('pagina', String(page));
  if (companyId) params.set('azienda_riepilogo', companyId);
  return directoryPath + (params.size ? '?' + params.toString() : '');
}

type OverviewProps = {
  directory: PlatformDirectory | null;
  accounts: PlatformAccountDirectory | null;
  company: PlatformCompany | null;
  demoPasswordTargets: DemoPasswordTarget[] | null;
  query: string;
  page: number;
  view: PlatformDirectoryView;
  accountsAvailable: boolean;
  workspaceId?: string;
  canManageAccess?: boolean;
};

export function PlatformOverview({ directory, accounts, company, demoPasswordTargets, query, page, view, accountsAvailable, workspaceId, canManageAccess = true }: OverviewProps) {
  const isCompanies = view === 'aziende';
  const result = isCompanies ? directory : accounts;
  const currentPage = result?.page ?? page;
  const total = result?.total ?? 0;
  const pages = result ? Math.ceil(total / result.page_size) : 0;
  const listHeading = isCompanies ? 'elenco-aziende' : 'elenco-account';
  const listingHref = (targetPage: number) => directoryHref(view, query, targetPage, workspaceId);
  const companyHref = (companyId: string, userId?: string) =>
    directoryHref(view, query, currentPage, workspaceId, companyId) + (userId ? '#profilo-' + userId : '#dettaglio-azienda');
  const focusRow = isCompanies && company ? 'azienda-' + company.id : listHeading;
  const icon = isCompanies ? <Building2 size={19} aria-hidden="true"/> : <Users size={19} aria-hidden="true"/>;
  const backLabel = isCompanies ? 'Torna all’elenco aziende' : view === 'demo' ? 'Torna agli account demo' : 'Torna agli account attivi';
  const feedbackParams = new URLSearchParams({ sezione: 'segnalazioni' });
  if (workspaceId) feedbackParams.set('azienda', workspaceId);
  const feedbackHref = `/impostazioni?${feedbackParams}#feedback-inbox-heading`;
  return <>
    <header className="page-header">
      <div><h1>Aziende e utenti</h1><p>Consulta gli accessi e i dati registrati dalle aziende di Imprelio.</p></div>
      {workspaceId && canManageAccess && <Link className="button secondary" href={'/accessi?' + new URLSearchParams({ azienda: workspaceId })} prefetch={false}>
        <ShieldCheck size={16} aria-hidden="true"/> Gestione accessi</Link>}
    </header>
    {company ? <>
      <Link className={`button text-button ${styles.back}`} href={listingHref(currentPage) + '#' + focusRow} prefetch={false}>
        <ArrowLeft size={16} aria-hidden="true"/>{backLabel}</Link>
      <CompanyDetails company={company} targets={demoPasswordTargets}/>
    </> : <>
      <nav className={styles.views} aria-label="Viste di supervisione">
        {(Object.keys(directoryViews) as PlatformDirectoryView[]).map(option => <Link key={option}
          aria-current={option === view ? 'page' : undefined} prefetch={false} href={directoryHref(option, query, 1, workspaceId)}>
          {directoryViews[option]}
        </Link>)}
        <Link prefetch={false} href={feedbackHref}>Segnalazioni</Link>
      </nav>
      {!accountsAvailable && <p className={styles.schemaNotice}>Gli elenchi degli account attivi e demo richiedono la migrazione Supabase 055.</p>}
      {result && <section className={`panel ${styles.directory}`} aria-labelledby={listHeading}>
        <header className="panel-header">
          <div><h2 id={listHeading} tabIndex={-1}>{isCompanies ? 'Elenco aziende' : directoryViews[view]}</h2>
            <p>{number.format(total)} {isCompanies ? (total === 1 ? 'azienda' : 'aziende') : (total === 1 ? 'accesso' : 'accessi')}
              {isCompanies && query && (total === 1 ? ' trovata' : ' trovate')}</p></div>
          <span className="agenda-heading-icon">{icon}</span>
        </header>
        <form key={view + ':' + query} className={styles.searchForm} action={directoryPath} method="get" role="search" aria-label={isCompanies ? 'Cerca aziende' : 'Cerca account'}>
          {workspaceId && <input type="hidden" name="azienda" value={workspaceId}/>}
          {!isCompanies && <input type="hidden" name="vista" value={view}/>}
          <label className={styles.searchLabel}>{isCompanies ? 'Nome azienda' : 'Email o nome azienda'}
            <span className={styles.searchInput}><Search size={16} aria-hidden="true"/><input type="search" name="q" defaultValue={query} maxLength={120}/></span></label>
          <button type="submit" className="button primary">Cerca</button>
          {query && <Link className="button secondary" href={directoryHref(view, '', 1, workspaceId)} prefetch={false}>Azzera ricerca</Link>}
        </form>
        {isCompanies && directory && <CompanyList companies={directory.companies} query={query} href={companyHref}/>}
        {!isCompanies && accounts && <AccountList accounts={accounts.accounts} query={query} showDemo={view === 'account'} href={companyHref}/>}
        {pages > 1 && <nav aria-label={isCompanies ? 'Pagine aziende' : 'Pagine account'} className={styles.pagination}>
          {currentPage > 1 && <Link className="button secondary" href={listingHref(currentPage - 1)} prefetch={false}><ChevronLeft size={16} aria-hidden="true"/> Precedente</Link>}
          <span>Pagina {number.format(currentPage)} di {number.format(pages)}</span>
          {currentPage < pages && <Link className="button secondary" href={listingHref(currentPage + 1)} prefetch={false}>Successiva <ChevronRight size={16} aria-hidden="true"/></Link>}
        </nav>}
      </section>}
    </>}
  </>;
}

function CompanyList({ companies, query, href }: { companies: PlatformDirectory['companies']; query: string; href: (id: string) => string }) {
  if (!companies.length) return <p className="empty">{query ? 'Nessuna azienda corrisponde alla ricerca.' : 'Nessuna azienda registrata.'}</p>;
  return <ul className={styles.companies} role="list">{companies.map(item => <li key={item.id}>
    <Link className={styles.companyLink} id={'azienda-' + item.id} prefetch={false} href={href(item.id)}>
      <span className={styles.companyName}><Building2 aria-hidden="true" size={19}/><strong>{item.name}</strong></span>
      <span className={styles.figure}><strong>{number.format(item.active_users)} / {number.format(item.users)}</strong><small>Utenti attivi / totali</small></span>
      <span className={styles.figure}><strong>{number.format(item.clients)}</strong><small>Clienti</small></span>
      <span className={styles.figure}><strong>{number.format(item.sites)}</strong><small>Cantieri</small></span>
      <ChevronRight className={styles.rowArrow} size={17} aria-hidden="true"/>
    </Link>
  </li>)}</ul>;
}

function AccountList({ accounts, query, showDemo, href }: {
  accounts: PlatformAccountDirectory['accounts']; query: string; showDemo: boolean; href: (id: string, userId?: string) => string;
}) {
  if (!accounts.length) return <p className="empty">{query ? 'Nessun account corrisponde alla ricerca.'
    : showDemo ? 'Nessun account attivo.' : 'Nessun account demo abilitato.'}</p>;
  return <ul className={styles.companies} role="list">{accounts.map(item => <li key={item.user_id + ':' + item.company_id}>
    <Link className={styles.accountLink} prefetch={false} href={href(item.company_id, item.user_id)}>
      <span className={styles.identity}><strong>{item.email}</strong><small>{memberRole(item.role)}</small></span>
      <span className={styles.companyName}><Building2 size={17} aria-hidden="true"/><strong>{item.company_name}</strong></span>
      {item.demo && showDemo && <span className={`badge ${styles.demoBadge}`}>Demo</span>}
      <span className={styles.openSummary}>{item.demo ? 'Riepilogo e accesso demo' : 'Apri riepilogo'} <ChevronRight size={17} aria-hidden="true"/></span>
    </Link>
  </li>)}</ul>;
}

function CompanyDetails({ company, targets }: { company: PlatformCompany; targets: DemoPasswordTarget[] | null }) {
  const byUser = new Map(targets?.map(target => [target.user_id, target]));
  return <section className={styles.details} aria-labelledby="dettaglio-azienda">
    <header className={styles.companyHeader}><Building2 size={23} aria-hidden="true"/><h2 id="dettaglio-azienda" tabIndex={-1}>{company.name}</h2></header>
    <section className="panel" aria-labelledby="utenti-azienda">
      <header className="panel-header"><div><h3 id="utenti-azienda">Utenti</h3><p>
        {number.format(company.members.length)} {company.members.length === 1 ? 'utente' : 'utenti'} · {number.format(company.pending_invitations)} {company.pending_invitations === 1 ? 'invito in attesa' : 'inviti in attesa'}
      </p></div><Users size={20} aria-hidden="true"/></header>
      {targets === null && <p className={styles.passwordNotice}>Per gestire le password demo applica la migrazione Supabase 085.</p>}
      {company.members.length ? <ul className={styles.members} role="list">{company.members.map(member => {
        const target = byUser.get(member.user_id);
        return <li key={member.user_id} id={'profilo-' + member.user_id} tabIndex={-1}><span className={styles.identity}><strong>{target?.email ?? member.email}</strong>
          <small>{memberRole(member.role)}</small></span>
          <div className={styles.memberActions}>
            <span className={`badge ${member.active ? 'badge-active' : 'badge-paused'}`}>{member.active ? 'Attivo' : 'Disattivato'}</span>
            {target && <DemoPasswordControl key={company.id + target.user_id} companyId={company.id} companyName={company.name} target={target}/>}
          </div>
        </li>;
      })}</ul> : <p className="empty">Nessun utente associato a questa azienda.</p>}
    </section>
    <section aria-labelledby="conteggi-azienda">
      <h3 id="conteggi-azienda" className={styles.sectionTitle}><ClipboardList size={19} aria-hidden="true"/> Dati per area</h3>
      <div className={styles.countGrid}>{countGroups.map(({ title, icon: Icon, rows }) => {
        const available = rows.flatMap(([key, label]) => {
          const value = company.counts[key];
          return value === undefined ? [] : [<div key={key}><dt>{label}</dt><dd>{number.format(value)}</dd></div>];
        });
        return available.length > 0 && <section className={`panel ${styles.countCard}`} key={title}>
          <h4><Icon size={17} aria-hidden="true"/>{title}</h4>
          <dl>{available}</dl>
        </section>;
      })}</div>
      <div className={styles.trash}><Trash2 size={16} aria-hidden="true"/><span>Elementi nel cestino</span><strong>{number.format(company.counts.trash)}</strong></div>
    </section>
  </section>;
}
