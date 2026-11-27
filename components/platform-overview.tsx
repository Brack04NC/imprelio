import Link from 'next/link';
import { ArrowLeft, Building2, Calculator, ChevronLeft, ChevronRight, ClipboardList, FileText, HardHat, Search, ShieldCheck, Trash2, Users, Wallet, Warehouse, type LucideIcon } from 'lucide-react';
import type { PlatformCompany, PlatformDirectory } from '@/lib/platform-overview';
import styles from './platform-overview.module.css';

const directoryPath = '/accessi/aziende';
const number = new Intl.NumberFormat('it-IT');
type CountKey = keyof PlatformCompany['counts'];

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
    ['vehicle_assignments', 'Assegnazioni veicoli'], ['vehicle_logs', 'Voci del registro veicoli'],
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
];

function directoryHref(query: string, page: number, workspaceId?: string, companyId?: string) {
  const params = new URLSearchParams();
  if (workspaceId) params.set('azienda', workspaceId);
  if (query) params.set('q', query);
  if (page > 1) params.set('pagina', String(page));
  if (companyId) params.set('azienda_riepilogo', companyId);
  return directoryPath + (params.size ? '?' + params.toString() : '');
}

type OverviewProps = {
  directory: PlatformDirectory;
  company: PlatformCompany | null;
  query: string;
  workspaceId?: string;
  canManageAccess?: boolean;
};

export function PlatformOverview({ directory, company, query, workspaceId, canManageAccess = true }: OverviewProps) {
  const { total, page, page_size: pageSize, companies } = directory;
  const pages = Math.ceil(total / pageSize);
  const listHref = directoryHref(query, page, workspaceId);
  const focusRow = company && companies.some(item => item.id === company.id) ? 'azienda-' + company.id : 'elenco-aziende';
  return <>
    <header className="page-header">
      <div><h1>Aziende e utenti</h1><p>Consulta gli accessi e i dati registrati dalle aziende di Imprelio.</p></div>
      {workspaceId && canManageAccess && <Link className="button secondary" href={'/accessi?' + new URLSearchParams({ azienda: workspaceId })} prefetch={false}>
        <ShieldCheck size={16} aria-hidden="true"/> Gestione accessi</Link>}
    </header>
    {company ? <>
      <Link className={`button text-button ${styles.back}`} href={listHref + '#' + focusRow} prefetch={false}>
        <ArrowLeft size={16} aria-hidden="true"/> Torna all’elenco aziende</Link>
      <CompanyDetails company={company}/>
    </> : <section className={`panel ${styles.directory}`} aria-labelledby="elenco-aziende">
      <header className="panel-header">
        <div><h2 id="elenco-aziende" tabIndex={-1}>Elenco aziende</h2>
          <p>{number.format(total)} {total === 1 ? 'azienda' : 'aziende'}{query && (total === 1 ? ' trovata' : ' trovate')}</p></div>
        <span className="agenda-heading-icon"><Building2 size={19} aria-hidden="true"/></span>
      </header>
      <form key={query} className={styles.searchForm} action={directoryPath} method="get" role="search" aria-label="Cerca aziende">
        {workspaceId && <input type="hidden" name="azienda" value={workspaceId}/>}
        <label className={styles.searchLabel}>Nome azienda
          <span className={styles.searchInput}><Search size={16} aria-hidden="true"/><input type="search" name="q" defaultValue={query} maxLength={120}/></span></label>
        <button type="submit" className="button primary">Cerca</button>
        {query && <Link className="button secondary" href={directoryHref('', 1, workspaceId)} prefetch={false}>Azzera ricerca</Link>}
      </form>
      {companies.length ? <ul className={styles.companies} role="list">
        {companies.map(item => <li key={item.id}>
          <Link className={styles.companyLink} id={'azienda-' + item.id} prefetch={false}
            href={directoryHref(query, page, workspaceId, item.id) + '#dettaglio-azienda'}>
            <span className={styles.companyName}><Building2 aria-hidden="true" size={19}/><strong>{item.name}</strong></span>
            <span className={styles.figure}><strong>{number.format(item.active_users)} / {number.format(item.users)}</strong><small>Utenti attivi / totali</small></span>
            <span className={styles.figure}><strong>{number.format(item.clients)}</strong><small>Clienti</small></span>
            <span className={styles.figure}><strong>{number.format(item.sites)}</strong><small>Cantieri</small></span>
            <ChevronRight className={styles.rowArrow} size={17} aria-hidden="true"/>
          </Link>
        </li>)}
      </ul> : <p className="empty">{query ? 'Nessuna azienda corrisponde alla ricerca.' : 'Nessuna azienda registrata.'}</p>}
      {pages > 1 && <nav aria-label="Pagine aziende" className={styles.pagination}>
        {page > 1 && <Link className="button secondary" href={directoryHref(query, page - 1, workspaceId)} prefetch={false}><ChevronLeft size={16} aria-hidden="true"/> Precedente</Link>}
        <span>Pagina {number.format(page)} di {number.format(pages)}</span>
        {page < pages && <Link className="button secondary" href={directoryHref(query, page + 1, workspaceId)} prefetch={false}>Successiva <ChevronRight size={16} aria-hidden="true"/></Link>}
      </nav>}
    </section>}
  </>;
}

function CompanyDetails({ company }: { company: PlatformCompany }) {
  return <section className={styles.details} aria-labelledby="dettaglio-azienda">
    <header className={styles.companyHeader}><Building2 size={23} aria-hidden="true"/><h2 id="dettaglio-azienda" tabIndex={-1}>{company.name}</h2></header>
    <section className="panel" aria-labelledby="utenti-azienda">
      <header className="panel-header"><div><h3 id="utenti-azienda">Utenti</h3><p>
        {number.format(company.members.length)} {company.members.length === 1 ? 'utente' : 'utenti'} · {number.format(company.pending_invitations)} {company.pending_invitations === 1 ? 'invito in attesa' : 'inviti in attesa'}
      </p></div><Users size={20} aria-hidden="true"/></header>
      {company.members.length ? <ul className={styles.members} role="list">{company.members.map(member =>
        <li key={member.user_id}><span className={styles.identity}><strong>{member.email}</strong>
          <small>{member.role === 'admin' ? 'Amministratore' : 'Coordinatore'}</small></span>
          <span className={`badge ${member.active ? 'badge-active' : 'badge-paused'}`}>{member.active ? 'Attivo' : 'Disattivato'}</span>
        </li>)}</ul> : <p className="empty">Nessun utente associato a questa azienda.</p>}
    </section>
    <section aria-labelledby="conteggi-azienda">
      <h3 id="conteggi-azienda" className={styles.sectionTitle}><ClipboardList size={19} aria-hidden="true"/> Dati per area</h3>
      <div className={styles.countGrid}>{countGroups.map(({ title, icon: Icon, rows }) =>
        <section className={`panel ${styles.countCard}`} key={title}>
          <h4><Icon size={17} aria-hidden="true"/>{title}</h4>
          <dl>{rows.map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{number.format(company.counts[key])}</dd></div>)}</dl>
        </section>)}</div>
      <div className={styles.trash}><Trash2 size={16} aria-hidden="true"/><span>Elementi nel cestino</span><strong>{number.format(company.counts.trash)}</strong></div>
    </section>
  </section>;
}
