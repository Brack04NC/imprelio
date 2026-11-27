'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Download, Printer } from 'lucide-react';
import { useEffect, useState, useTransition, type FormEvent } from 'react';
import { attendanceKindLabels, type AttendancePerson } from '@/lib/attendance';
import { attendanceKey, localAttendanceRange, localAttendancePeople } from '@/lib/attendance-demo';
import { buildTimesheet, timesheetCsv, timesheetHref, timesheetPlaceName, timesheetRange, type Timesheet, type TimesheetFilters } from '@/lib/attendance-timesheet';
import { calendarLabel, type CalendarView } from '@/lib/calendar';
import { downloadCsv } from '@/lib/csv-download';
import { demoKey } from '@/lib/demo';
import { formatDate, type Identity } from '@/lib/domain';
import type { SiteOption } from '@/lib/operation-types';
import { demoSiteOptions, operationsKey } from '@/lib/operations-demo';
import { demoTrashKey } from '@/lib/trash-storage';
import { formatWorkDuration } from './attendance-report';
import { orgLink } from './shell';
import styles from './attendance-timesheet.module.css';

type SheetData = { report: Timesheet; people: AttendancePerson[]; sites: SiteOption[] };
const periodNames = { giorno: 'Giornaliero', settimana: 'Settimanale', mese: 'Mensile' } as const;

function Totals({ summary, placesFiltered }: { summary: Omit<Timesheet['summary'], 'incomplete'>; placesFiltered: boolean }) {
  return <dl className={styles.totals}>
    <div><dt>Ore lavorate</dt><dd>{formatWorkDuration(summary.workMinutes)}</dd></div>
    {!placesFiltered && <>
      <div><dt>Assenze a giornata intera</dt><dd>{summary.fullDayAbsences}</dd></div>
      <div><dt>Assenze a ore</dt><dd>{summary.timedAbsences}</dd></div>
      <div><dt>Ore di assenza</dt><dd>{formatWorkDuration(summary.absenceMinutes)}</dd></div>
    </>}
  </dl>;
}

export function AttendanceTimesheet({ initial, filters, identity, today, calendarHref }: {
  initial: SheetData | null; filters: TimesheetFilters; identity: Identity; today: string; calendarHref: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [draft, setDraft] = useState(filters);
  const [local, setLocal] = useState<SheetData | null>(null);
  const [error, setError] = useState('');
  const data = identity.demo ? local : initial;
  const { from, to } = timesheetRange(filters);
  useEffect(() => {
    if (!identity.demo) return;
    function load() {
      try {
        const people = localAttendancePeople(today);
        const sites = demoSiteOptions(today, true);
        setLocal({ people, sites, report: buildTimesheet(localAttendanceRange(today, from, to), people, sites, filters) });
        setError('');
      } catch {
        setLocal(null);
        setError('Impossibile leggere le presenze della demo. Ricarica la pagina per riprovare.');
      }
    }
    load();
    function sync(event: StorageEvent) {
      if ([attendanceKey, operationsKey, demoTrashKey, demoKey, null].includes(event.key)) load();
    }
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [identity.demo, today, filters, from, to]);
  const dirty = draft.date !== filters.date || draft.period !== filters.period || draft.person !== filters.person || draft.place !== filters.place;
  const report = data?.report;
  const person = data?.people.find(entry => entry.id === filters.person)?.name;
  const placesFiltered = Boolean(filters.place);
  const canExport = Boolean(report?.groups.length) && !dirty && !pending;
  function apply(event: FormEvent) {
    event.preventDefault();
    if (dirty) startTransition(() => router.push(orgLink(timesheetHref(draft), identity), { scroll: false }));
  }

  return <div className={styles.page}>
    <Link className={`button text-button back-link ${styles.screenOnly}`} href={calendarHref} prefetch={false}><ArrowLeft size={16} aria-hidden="true"/> Calendario presenze</Link>
    <header className={`page-header ${styles.heading}`}><div>
      <h1>Resoconto presenze</h1><p>{identity.org.name} · {calendarLabel({ view: filters.period, date: filters.date })}</p>
    </div></header>
    {error && <p role="alert" className="form-error">{error}</p>}
    {!data && !error && <p role="status">Caricamento delle presenze…</p>}
    {data && report && <>
      <form className={`panel ${styles.controls} ${styles.screenOnly}`} onSubmit={apply} aria-label="Filtri del resoconto">
        <label>Periodo<select value={draft.period} onChange={event => setDraft({ ...draft, period: event.target.value as CalendarView })}>
          {(Object.entries(periodNames) as [CalendarView, string][]).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select></label>
        <label>Data di riferimento<input required type="date" min="0001-01-01" max="9999-12-31" value={draft.date} onChange={event => setDraft({ ...draft, date: event.target.value })}/></label>
        <label>Persona<select value={draft.person} onChange={event => setDraft({ ...draft, person: event.target.value })}>
          <option value="">Tutte le persone</option>
          {filters.person && !person && <option value={filters.person}>Persona non disponibile</option>}
          {data.people.map(item => <option key={item.id} value={item.id}>{item.name}{item.archived ? ' (archiviato)' : ''}</option>)}
        </select></label>
        <label>Luogo di lavoro<select value={draft.place} onChange={event => setDraft({ ...draft, place: event.target.value })}>
          <option value="">Tutti i luoghi</option><option value="warehouse">Magazzino</option><option value="office">Ufficio</option><option value="site">Tutti i cantieri</option>
          {filters.place.startsWith('site:') && !data.sites.some(site => filters.place === 'site:' + site.id) && <option value={filters.place}>Cantiere non disponibile</option>}
          {data.sites.length > 0 && <optgroup label="Singolo cantiere">{data.sites.map(site =>
            <option key={site.id} value={'site:' + site.id}>{[site.name, site.city, site.client].filter(Boolean).join(' · ')}</option>)}</optgroup>}
        </select></label>
        <button className="button primary" type="submit" disabled={!dirty || pending}>{pending ? 'Aggiornamento…' : 'Applica filtri'}</button>
      </form>
      <section className={`panel ${styles.summary}`} aria-labelledby="totali-presenze" aria-busy={pending}>
        <header className={styles.summaryHeader}><div><h2 id="totali-presenze">Totali del periodo</h2>
          <p>{filters.person ? person || 'Persona non disponibile' : 'Tutte le persone'} · {timesheetPlaceName(filters.place, data.sites)}</p></div>
          <div className={`${styles.actions} ${styles.screenOnly}`}>
            <button className="button secondary" disabled={!canExport} onClick={() => downloadCsv(`imprelio-presenze-${report.from}_${report.to}.csv`, timesheetCsv(report))}><Download size={16} aria-hidden="true"/> Scarica CSV</button>
            <button className="button secondary" disabled={!canExport} onClick={() => window.print()}><Printer size={16} aria-hidden="true"/> Stampa o salva PDF</button>
          </div>
        </header>
        <Totals summary={report.summary} placesFiltered={placesFiltered}/>
        {placesFiltered && <p>Le assenze si consultano selezionando tutti i luoghi.</p>}
        {report.summary.incomplete > 0 && <p role="status">Registrazioni escluse per orario incompleto o non valido: {report.summary.incomplete}.</p>}
        {dirty && <p className={styles.screenOnly} role="status">Applica i filtri per aggiornare il resoconto e scaricarlo.</p>}
      </section>
      {report.groups.length === 0 && <p className="panel empty">Nessuna registrazione per il periodo e i filtri selezionati.</p>}
      {report.groups.map(group => <section key={group.id} className={`panel ${styles.group}`} aria-labelledby={'persona-' + group.id}>
        <header><h2 id={'persona-' + group.id}>{group.name}</h2>
          <p>{[group.kind === 'worker' ? 'Operaio' : group.kind === 'employee' ? 'Dipendente' : '', group.archived ? 'Profilo archiviato' : ''].filter(Boolean).join(' · ')}</p>
        </header>
        <div className={styles.tableScroll} tabIndex={0} role="region" aria-label={'Registrazioni di ' + group.name}>
          <table><thead><tr>{['Data', 'Causale', 'Fascia oraria', 'Luogo di lavoro', 'Durata'].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
            <tbody>{group.rows.map(row => <tr key={row.id}><td><time dateTime={row.date}>{formatDate(row.date, { dateStyle: 'short' })}</time></td>
              <td>{attendanceKindLabels[row.kind]}</td><td>{row.from && row.to ? `${row.from}–${row.to}` : 'Giornata intera'}</td>
              <td>{row.place || '—'}</td><td>{row.minutes === null ? '1 giornata' : formatWorkDuration(row.minutes)}</td>
            </tr>)}</tbody>
          </table>
        </div>
        <Totals summary={group} placesFiltered={placesFiltered}/>
      </section>)}
    </>}
  </div>;
}
