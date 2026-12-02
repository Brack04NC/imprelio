import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { Shell } from '@/components/shell';
import { SiteBudgetForm, SiteHourlyCostForm } from '@/components/site-cost-forms';
import styles from '@/components/site-cost.module.css';
import { pageSession } from '@/lib/backend';
import { parseReportFilters } from '@/lib/business-reports';
import { formatDate, romeDate } from '@/lib/domain';
import { isFinanceMigrationMissing } from '@/lib/finance-backend';
import { formatEuro } from '@/lib/operation-documents';
import { operationSites } from '@/lib/operations-backend';
import { canManageSiteCosts, siteCostTotals, type SiteCostReport } from '@/lib/site-costs';

export const metadata: Metadata = { title: 'Consuntivo cantieri' };

const duration = (minutes: number) => `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min`;
const money = (cents: string) => formatEuro(BigInt(cents));

export default async function ConsuntivoCantieri({ searchParams }: {
  searchParams: Promise<{ azienda?: string | string[]; dal?: string; al?: string; cantiere?: string }>;
}) {
  const query = await searchParams;
  const { identity, db, signedIn } = await pageSession(query.azienda, 'bilanci');
  if (!identity) redirect(signedIn ? '/login?errore=accesso' : '/login');
  if (!canManageSiteCosts(identity.org.role)) notFound();
  const org = identity.org.id;
  const filters = parseReportFilters(query, romeDate());
  const sites = db ? await operationSites(db, org) : [];
  const selected = sites.find(site => site.id === filters.site);
  let report: SiteCostReport | null = null;
  let migrationNeeded = false;
  if (db && selected) {
    const { data, error } = await db.rpc('imprelio_site_cost_report', {
      org, target_site: selected.id, start_date: filters.from, end_date: filters.to,
    });
    if (error && !isFinanceMigrationMissing(error)) throw error;
    if (error) migrationNeeded = true;
    else report = data as SiteCostReport;
  }
  const totals = report ? siteCostTotals(report) : null;
  const back = '/gestione/bilanci?' + new URLSearchParams({ azienda: org });
  const day = (date: string) => formatDate(date, { dateStyle: 'short' });

  return <Shell identity={identity} section="bilanci">
    <header className="page-header">
      <div><h1>Consuntivo cantieri</h1><p>Confronta budget, fatture e costo del personale per cantiere.</p></div>
      <Link href={back} className="button secondary">Bilanci e conti</Link>
    </header>
    {db ? <form className={`panel ${styles.section} ${styles.form}`} method="get" aria-label="Filtri del consuntivo">
      <input type="hidden" name="azienda" value={org}/>
      <label>Cantiere<select name="cantiere" defaultValue={selected?.id ?? ''} required>
        <option value="">Seleziona un cantiere</option>
        {sites.map(site => <option value={site.id} key={site.id}>{site.name} · {site.city}</option>)}
      </select></label>
      <label>Dal<input name="dal" type="date" defaultValue={filters.from} required/></label>
      <label>Al<input name="al" type="date" defaultValue={filters.to} required/></label>
      <button className="button primary" type="submit">Mostra consuntivo</button>
    </form> : <section className="panel empty"><p>Collega il database per compilare il consuntivo di un cantiere.</p></section>}
    {migrationNeeded && <section className="panel empty"><p>Aggiorna Supabase alla migrazione 061 per attivare il consuntivo.</p></section>}
    {report && totals && selected && <>
      <section className={`panel ${styles.section}`} aria-labelledby="economics-heading">
        <h2 id="economics-heading">{selected.name}</h2>
        <p>Dal {day(filters.from)} al {day(filters.to)} · importi IVA esclusa</p>
        <dl className={styles.amounts}>
          <div><dt>Ricavi fatturati</dt><dd>{report.invoices.revenue_count
            ? <strong>{formatEuro(totals.revenue)}</strong> : 'Nessuna fattura attiva contabilizzata'}</dd></div>
          <div><dt>Costi fatturati</dt><dd>{report.invoices.expenses_count
            ? <strong>{formatEuro(totals.thirdPartyCost)}</strong> : 'Nessuna fattura passiva contabilizzata'}</dd></div>
          <div><dt>Costo del personale valorizzato</dt><dd>{totals.people.minutes > totals.people.unpricedMinutes
            ? <strong>{formatEuro(totals.people.cost)}</strong> : 'Nessuna ora con tariffa'}</dd></div>
          <div><dt>Margine sui valori registrati</dt><dd>{report.invoices.revenue_count
            ? <strong>{formatEuro(totals.recordedMargin)}</strong> : 'In attesa di ricavi fatturati'}</dd></div>
        </dl>
        {report.invoices.incomplete_count > 0 && <p>{report.invoices.incomplete_count} {report.invoices.incomplete_count === 1 ? 'fattura da completare' : 'fatture da completare'}.</p>}
        {totals.people.unpricedMinutes > 0 && <p>Restano da valorizzare {duration(totals.people.unpricedMinutes)} confermate.</p>}
        <p>Il margine include le fatture complete e le ore del personale valorizzate. Per i servizi esterni registra la fattura passiva. I movimenti di cassa sono negli Estratti conto.</p>
      </section>
      <section className={`panel ${styles.section}`} aria-labelledby="budget-heading">
        <h2 id="budget-heading">Budget del periodo</h2>
        {report.budget ? <dl className={styles.amounts}>
          <div><dt>Ricavi previsti</dt><dd>{money(report.budget.revenue_cents)}</dd></div>
          <div><dt>Costi previsti</dt><dd>{money(report.budget.cost_cents)}</dd></div>
          <div><dt>Margine previsto</dt><dd>{formatEuro(BigInt(report.budget.revenue_cents) - BigInt(report.budget.cost_cents))}</dd></div>
          <div><dt>Scostamento ricavi fatturati</dt><dd>{report.invoices.revenue_count
            ? formatEuro(totals.revenue - BigInt(report.budget.revenue_cents)) : 'In attesa di ricavi fatturati'}</dd></div>
          <div><dt>Scostamento costi registrati</dt><dd>{report.invoices.expenses_count || totals.people.minutes > totals.people.unpricedMinutes
            ? formatEuro(totals.knownCost - BigInt(report.budget.cost_cents)) : 'In attesa di costi valorizzati'}</dd></div>
        </dl> : <p>Inserisci il budget per questo cantiere e queste date.</p>}
        <SiteBudgetForm key={[selected.id, filters.from, filters.to].join('|')}
          org={org} site={selected.id} from={filters.from} to={filters.to} budget={report.budget}/>
      </section>
      <section className={`panel ${styles.section}`} aria-labelledby="personnel-heading">
        <h2 id="personnel-heading">Costo del personale</h2>
        {report.people.length ? <ul className={styles.people}>{report.people.map(person => <li key={person.person_id}>
          <p><strong>{person.name}</strong> · {duration(person.minutes)} confermate
            {person.minutes > person.unpriced_minutes ? ` · ${money(person.cost_cents)} valorizzati` : null}
            {person.unpriced_minutes ? ` · ${duration(person.unpriced_minutes)} senza tariffa` : null}</p>
          <SiteHourlyCostForm key={selected.id + filters.from + filters.to} org={org} start={filters.from} person={person}/>
        </li>)}</ul> : <p>Nessuna ora lavorata e confermata nel periodo.</p>}
      </section>
    </>}
  </Shell>;
}
