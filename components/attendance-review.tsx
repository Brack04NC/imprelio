'use client';

import type { AttendanceReviewState } from '@/lib/attendance-navigation';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Clock3, MapPin, Pencil } from 'lucide-react';
import { attendanceMinutes, maxAttendanceBatchEntries, type AttendanceEntry, type AttendancePerson } from '@/lib/attendance';
import { attendanceProposalReasons, type AttendanceProposal, type AttendanceProposalPage } from '@/lib/attendance-proposals';
import { formatDate, romeDate, type Identity } from '@/lib/domain';
import type { SiteOption } from '@/lib/operation-types';
import { canAccessSection } from '@/lib/organization-roles';
import { Drawer, focusOnDialogOpen } from './editor';
import { orgLink } from './shell';
import styles from './attendance-calendar.module.css';

const statusLabels = {
  planned: 'Prevista · non confermata', pending: 'Da confermare', incomplete: 'Da completare', conflict: 'Da verificare',
} satisfies Record<AttendanceProposal['status'], string>;
const siteLabel = (site: SiteOption) => [site.name, site.city, site.client].filter(Boolean).join(' · ');
const dateOptions = { weekday: 'short', day: 'numeric', month: 'long' } as const;
const reviewPageSize = 50;

type ProposalFeed = AttendanceProposalPage & { reviewEnabled: boolean; canReview: boolean };

type ReviewAction = { rows: AttendanceProposal[]; action: 'confirm' | 'dismiss'; edit?: boolean };

type Replacement = { start_time: string; end_time: string; site_id: string };

function isActionable(row: AttendanceProposal) {
  return row.status === 'pending' || row.status === 'conflict';
}

function minutesLabel(minutes: number) {
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min`;
}

function detailedPeriods(row: AttendanceProposal, replacement?: Replacement) {
  const periods = row.periods ?? [];
  if (!replacement) return periods;
  const { start_time, end_time } = replacement;
  if (!row.start_time || !row.end_time || !start_time || !end_time || start_time >= end_time
    || start_time < row.start_time || end_time > row.end_time) return [];
  return periods.filter(period => period.start_time < end_time && start_time < period.end_time).map(period => ({
    start_time: period.start_time > start_time ? period.start_time : start_time,
    end_time: period.end_time < end_time ? period.end_time : end_time,
  }));
}

function ProposalPeriods({ row, replacement }: { row: AttendanceProposal; replacement?: Replacement }) {
  const periods = detailedPeriods(row, replacement);
  return periods.length > 1 ? <div className={styles.proposalPeriodDetail}>
    <span aria-hidden="true">Dettaglio fasce</span>
    <ul className={styles.proposalPeriods} aria-label="Dettaglio fasce" role="list">{periods.map(period =>
      <li key={`${period.start_time}-${period.end_time}`}><time dateTime={period.start_time}>{period.start_time}</time>–<time dateTime={period.end_time}>{period.end_time}</time></li>)}</ul>
  </div> : null;
}

export function useAttendanceProposals({ identity, month, day, person, site, revision, review, enabled = true }: {
  identity: Identity; month: string; day?: string; person: string; site: string; revision: number;
  review?: { state: AttendanceReviewState; page: number }; enabled?: boolean;
}) {
  const query = new URLSearchParams({ azienda: identity.org.id, mese: month });
  if (day) query.set('giorno', day);
  if (person) query.set('persona', person);
  if (site) query.set('cantiere', site);
  if (review) {
    query.set('stato', review.state);
    query.set('pagina', String(review.page));
  }
  const queryString = query.toString();
  const endpoint = '/api/presenze/proposte?' + queryString;
  const account = identity.accountId ?? identity.email;
  const key = JSON.stringify([account, identity.org.role, endpoint, revision]);
  const [snapshot, setSnapshot] = useState<{ key: string; feed?: ProposalFeed; failed?: boolean } | null>(null);
  const [refresh, setRefresh] = useState(0);
  const summary = useRef<{ key: string; readAt: number; totals: Pick<ProposalFeed, 'counts' | 'confirmedMinutes'> } | null>(null);
  const summaryKey = JSON.stringify([identity.org.id, account, identity.org.role, month, person, site, revision, refresh]);
  const current = snapshot?.key === key ? snapshot : null;
  const hasTodayPlans = current?.feed?.monthReview?.hasTodayPlans
    ?? current?.feed?.proposals.some(row => row.status === 'planned' && row.work_date === romeDate()) ?? false;

  useEffect(() => {
    if (identity.demo || !enabled) return;
    const controller = new AbortController();
    async function read() {
      async function readPage(url: string) {
        const response = await fetch(url, { cache: 'no-store', signal: controller.signal });
        if (!response.ok) throw new Error();
        return await response.json() as ProposalFeed;
      }
      const previous = summary.current;
      const cached = day && previous?.key === summaryKey && Date.now() - previous.readAt < 30_000 ? previous.totals : null;
      let feed = await readPage(cached ? `${endpoint}&riepilogo=0` : endpoint);
      if (controller.signal.aborted) return;
      if (feed.reviewEnabled) {
        if (cached && feed.confirmedMinutes === null) feed = { ...feed, ...cached };
        else if (feed.confirmedMinutes !== null) {
          summary.current = { key: summaryKey, readAt: Date.now(), totals: { counts: feed.counts, confirmedMinutes: feed.confirmedMinutes } };
        }
      }
      setSnapshot({ key, feed });
      // The daily calendar and older schemas still use the legacy cursor.
      while (!feed.monthReview && feed.next && !controller.signal.aborted) {
        const nextPage = new URLSearchParams(queryString);
        nextPage.delete('pagina');
        nextPage.delete('stato');
        nextPage.set('dopo', feed.next);
        const page = await readPage('/api/presenze/proposte?' + nextPage);
        if (page.next === feed.next) throw new Error();
        const rows = new Map(feed.proposals.map(row => [row.id, row]));
        for (const row of page.proposals) rows.set(row.id, row);
        feed = { ...feed, proposals: [...rows.values()], next: page.next };
        if (!controller.signal.aborted) setSnapshot({ key, feed });
      }
    }
    void read().catch(() => {
      if (!controller.signal.aborted) setSnapshot(previous => ({
        key, feed: previous?.key === key ? previous.feed : undefined, failed: true,
      }));
    });
    return () => controller.abort();
  }, [identity.demo, day, enabled, endpoint, key, queryString, summaryKey]);

  useEffect(() => {
    if (identity.demo || !enabled) return;
    function reload() {
      if (!document.hidden) setRefresh(value => value + 1);
    }
    const timer = hasTodayPlans ? window.setInterval(reload, 60_000) : undefined;
    window.addEventListener('online', reload);
    document.addEventListener('visibilitychange', reload);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', reload);
      document.removeEventListener('visibilitychange', reload);
    };
  }, [identity.demo, enabled, hasTodayPlans]);

  return {
    feed: current?.feed,
    loading: !identity.demo && !current,
    failed: current?.failed,
    retry: () => { setSnapshot(null); setRefresh(value => value + 1); },
  };
}

export function ProposalStatus({ loading, failed, disabled, retry }: {
  loading: boolean; failed?: boolean; disabled?: boolean; retry: () => void;
}) {
  if (loading) return <p className={styles.reviewStatus} role="status">Caricamento delle fasce pianificate…</p>;
  if (failed) return <p className={styles.reviewStatus} role="status">Proposte temporaneamente non disponibili. <button className="button secondary" type="button" onClick={retry}>Riprova</button></p>;
  if (disabled) return <p className={styles.reviewStatus}>La verifica automatica delle presenze non è ancora attiva per questa azienda.</p>;
  return null;
}

export function AttendanceProposalRow({ row, identity, site, owned, name, onAction, selected, onSelect, attendanceReturn }: {
  row: AttendanceProposal; identity: Identity; site?: SiteOption; owned: boolean; name: string; attendanceReturn: string;
  onAction: (action: ReviewAction) => void; selected?: boolean; onSelect?: (checked: boolean) => void;
}) {
  const originLinks = [...new Map(row.sources.map(source => [`${source.kind}:${source.id}`, source])).values()];
  return <li className={styles.proposal}>
    <div className={styles.proposalHeading}>
      {onSelect && row.status === 'pending' && owned && <label className={styles.reviewCheck}>
        <input type="checkbox" checked={selected} onChange={event => onSelect(event.target.checked)}/>
        <span className="sr-only">Seleziona {name}, {row.work_date}, {row.start_time}–{row.end_time}</span>
      </label>}
      <span className={styles.proposalBadge} data-state={row.status}>{row.reason === 'source_changed' ? 'Da confrontare' : statusLabels[row.status]}</span>
      {row.start_time && row.end_time ? <span className={`${styles.slotMeta} ${styles.slotTime}`}>
        <Clock3 size={15} aria-hidden="true"/>
        <span><time dateTime={row.start_time}>{row.start_time}</time>–<time dateTime={row.end_time}>{row.end_time}</time></span>
      </span> : <span className={styles.slotMeta}>Orari da completare</span>}
      {site && <span className={styles.slotMeta}><MapPin size={15} aria-hidden="true"/>
        {canAccessSection(identity.org.role, 'cantieri') ? <Link href={orgLink(`/cantieri/${site.id}`, identity)}>{site.name}</Link> : site.name}
      </span>}
    </div>
    <ProposalPeriods row={row}/>
    {row.reason && <p className={styles.hint}>{attendanceProposalReasons[row.reason]}</p>}
    <div className={styles.proposalFooter}>
      <div className={styles.proposalOrigins}>
        {originLinks.map((source, index) => {
          const programme = source.kind === 'programme';
          const params = new URLSearchParams({ data: row.work_date, [programme ? 'cantiere' : 'intervento']: programme ? source.site_id : source.id });
          if (!programme) params.set('ritorno', attendanceReturn);
          const label = programme ? 'Programma' : 'Intervento';
          const sourceNumber = originLinks.slice(0, index + 1).filter(item => item.kind === source.kind).length;
          const text = sourceNumber > 1 ? `${label} ${sourceNumber}` : label;
          const key = `${source.kind}:${source.id}`;
          return canAccessSection(identity.org.role, programme ? 'programma' : 'agenda')
            ? <Link key={key} prefetch={false} onNavigate={programme ? undefined : () => {
                window.history.replaceState(null, '', attendanceReturn);
              }} href={orgLink(`${programme ? '/programma' : '/agenda'}?${params}`, identity)}>{text}</Link>
            : <span key={key} className={styles.slotMeta}>{text}</span>;
        })}
      </div>
      {owned && isActionable(row) && <div className={styles.proposalActions}>
        <button type="button" className="button secondary" aria-haspopup="dialog" onClick={() => onAction({ rows: [row], action: 'confirm', edit: true })}>
          <Pencil size={14} aria-hidden="true"/> {row.status === 'conflict' ? 'Risolvi' : 'Correggi'}
        </button>
        {!onSelect && row.status === 'pending' && <button type="button" className="button primary" aria-haspopup="dialog" onClick={() => onAction({ rows: [row], action: 'confirm' })}>Conferma</button>}
        <button type="button" className="button text-button" aria-haspopup="dialog" onClick={() => onAction({ rows: [row], action: 'dismiss' })}>Scarta</button>
      </div>}
    </div>
  </li>;
}

const stateFilters = [
  ['all', 'Tutti gli stati'], ['pending', 'Da confermare'], ['issues', 'Anomalie'], ['planned', 'Previste'],
] as const;

export function AttendanceMonthReview({ identity, month, person, site, revision, people, sites, onAction, onOpenDay,
  attendanceReturn, initialState = 'all' }: {
  identity: Identity; month: string; person: string; site: string; revision: number;
  people: Map<string, AttendancePerson>; sites: SiteOption[];
  attendanceReturn: string; initialState?: AttendanceReviewState;
  onAction: (action: ReviewAction) => void; onOpenDay: (day: string) => void;
}) {
  const [status, setStatus] = useState(initialState);
  const [selection, setSelection] = useState({ revision, rows: new Map<string, AttendanceProposal>() });
  const [request, setRequest] = useState({ state: initialState, page: 1 });
  const [page, setPage] = useState(1);
  const { feed, loading, failed, retry } = useAttendanceProposals({ identity, month, person, site, revision, review: request });
  const pagination = feed?.monthReview;
  const heading = useRef<HTMLHeadingElement>(null);
  const siteById = useMemo(() => new Map(sites.map(item => [item.id, item])), [sites]);
  const rows = useMemo(() => {
    if (!feed || feed.monthReview) return feed?.proposals ?? [];
    return feed.proposals.filter(row => status === 'all' || (status === 'issues'
      ? row.reason !== null || row.status === 'conflict' || row.status === 'incomplete' : row.status === status)).sort((first, second) =>
      first.work_date.localeCompare(second.work_date)
      || (people.get(first.person_id)?.name ?? '').localeCompare(people.get(second.person_id)?.name ?? '', 'it')
      || first.person_id.localeCompare(second.person_id) || (first.start_time ?? '').localeCompare(second.start_time ?? '')
      || first.id.localeCompare(second.id));
  }, [feed, people, status]);
  const lastPage = Math.max(1, Math.ceil((pagination?.total ?? rows.length) / reviewPageSize));
  const activePage = pagination?.page ?? Math.min(lastPage, page);
  const visible = pagination ? rows : rows.slice((activePage - 1) * reviewPageSize, activePage * reviewPageSize);
  const groupedDays = new Map<string, Map<string, AttendanceProposal[]>>();
  for (const row of visible) {
    const peopleOnDay = groupedDays.get(row.work_date) ?? new Map<string, AttendanceProposal[]>();
    const personRows = peopleOnDay.get(row.person_id) ?? [];
    personRows.push(row);
    peopleOnDay.set(row.person_id, personRows);
    groupedDays.set(row.work_date, peopleOnDay);
  }
  const pendingMinutes = pagination?.pendingMinutes ?? feed?.proposals.filter(row => row.status === 'pending')
    .reduce((total, row) => total + (attendanceMinutes(row) ?? 0), 0) ?? 0;
  const futureMinutes = pagination?.plannedMinutes ?? feed?.proposals.filter(row => row.status === 'planned' && !row.reason)
    .reduce((total, row) => total + (attendanceMinutes(row) ?? 0), 0) ?? 0;
  const canReviewPerson = (id: string) => Boolean(feed?.canReview && people.has(id));
  const selectedRows = selection.revision === revision
    ? [...selection.rows.values()].filter(row => canReviewPerson(row.person_id)) : [];
  const selectedPeriods = selectedRows.reduce((total, row) => total + Math.max(row.periods?.length ?? 0, 1), 0);
  const selectable = visible.filter(row => row.status === 'pending' && canReviewPerson(row.person_id));
  const isSelected = (id: string) => selection.revision === revision && selection.rows.has(id);
  const pageSelected = selectable.length > 0 && selectable.every(row => isSelected(row.id));

  function select(proposals: AttendanceProposal[], checked: boolean) {
    setSelection(current => {
      const next = current.revision === revision ? new Map(current.rows) : new Map<string, AttendanceProposal>();
      for (const row of proposals) {
        if (checked) next.set(row.id, row);
        else next.delete(row.id);
      }
      return { revision, rows: next };
    });
  }

  function goToPage(next: number) {
    if (pagination) setRequest({ state: status, page: next });
    else setPage(next);
    heading.current?.focus();
  }

  return <section className={`panel ${styles.monthReview}`} aria-labelledby="attendance-review-title">
    <div className={styles.reviewHeader}>
      <div>
        <h2 id="attendance-review-title" ref={heading} tabIndex={-1}>Verifica mese</h2>
        <p className={styles.hint}>Controlla le fasce di lavoro proposte prima di registrarle.</p>
      </div>
      {feed?.reviewEnabled && <dl className={styles.reviewMetrics}>
        {feed.confirmedMinutes !== null && <div><dt>Ore confermate</dt><dd>{minutesLabel(feed.confirmedMinutes)}</dd></div>}
        <div><dt>Ore da confermare</dt><dd>{feed.next ? '—' : minutesLabel(pendingMinutes)}</dd></div>
        <div><dt>Ore previste</dt><dd>{feed.next ? '—' : minutesLabel(futureMinutes)}</dd></div>
      </dl>}
      {feed?.reviewEnabled !== false && <div className={styles.reviewFilters}>
        <label className={styles.personFilter}>Stato<select value={status} onChange={event => {
          const state = event.target.value as AttendanceReviewState;
          setStatus(state);
          setSelection({ revision, rows: new Map() });
          setPage(1);
          if (pagination || !feed) setRequest({ state, page: 1 });
        }}>{stateFilters.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
      </div>}
      {feed?.canReview && (selectable.length > 0 || selectedRows.length > 0) && <div className={styles.monthActions}>
        {selectable.length > 0 && <label className={styles.reviewCheck}><input type="checkbox" checked={pageSelected}
          onChange={event => select(selectable, event.target.checked)}/>Seleziona le fasce verificabili in questa pagina</label>}
        <button type="button" className="button primary" aria-haspopup="dialog" disabled={!selectedRows.length || selectedRows.length > maxAttendanceBatchEntries}
          onClick={() => onAction({ rows: selectedRows, action: 'confirm' })}>
          {selectedPeriods ? `Rivedi ${selectedPeriods} ${selectedPeriods === 1 ? 'fascia' : 'fasce'}` : 'Rivedi selezione'}
        </button>
        {selectedRows.length > maxAttendanceBatchEntries && <p className={styles.hint} role="status">Seleziona al massimo {maxAttendanceBatchEntries} proposte per conferma.</p>}
      </div>}
    </div>
    <ProposalStatus loading={loading} failed={failed} disabled={feed?.reviewEnabled === false} retry={retry}/>
    {feed?.reviewEnabled && !rows.length && !feed.next && !failed
      && <div className={`empty ${styles.empty}`}><strong>Nessuna proposta con questi filtri</strong></div>}
    {Array.from(groupedDays, ([day, groups]) => <section key={day} className={styles.reviewDay}>
      <header className={styles.reviewDayHeader}>
        <h3>{formatDate(day, dateOptions)}</h3>
        <button type="button" className="button text-button" onClick={() => onOpenDay(day)}>
          Registrazioni del giorno<span className="sr-only"> · {formatDate(day, dateOptions)}</span>
        </button>
      </header>
      <ul className={styles.entries} role="list">{Array.from(groups, ([id, group]) => {
        const name = id ? people.get(id)?.name ?? 'Persona non disponibile' : 'Personale da indicare';
        return <li key={id} className={styles.personGroup}>
          <div className={styles.personHeading}><h4>{name}</h4></div>
          <ul className={styles.slots} role="list">{group.map(row => <AttendanceProposalRow key={row.id} row={row}
            identity={identity} attendanceReturn={status === 'all' ? attendanceReturn : attendanceReturn + '&stato=' + status}
            site={row.site_id ? siteById.get(row.site_id) : undefined} name={name} onAction={onAction}
            owned={canReviewPerson(id)} selected={isSelected(row.id)}
            onSelect={checked => select([row], checked)}/>)}</ul>
        </li>;
      })}</ul>
    </section>)}
    {lastPage > 1 && <nav aria-label="Pagine delle proposte" className={styles.reviewPagination}>
      <button type="button" className="button secondary" disabled={activePage <= 1} onClick={() => goToPage(activePage - 1)}>Precedente</button>
      <span>Pagina {activePage} di {lastPage}</span>
      <button type="button" className="button secondary" disabled={activePage >= lastPage} onClick={() => goToPage(activePage + 1)}>Successiva</button>
    </nav>}
  </section>;
}

export function AttendanceProposalEditor({ selection, identity, people, sites, onClose, onSuccess }: {
  selection: ReviewAction; identity: Identity; people: Map<string, AttendancePerson>; sites: SiteOption[];
  onClose: () => void; onSuccess: (entries: AttendanceEntry[], message: string) => void;
}) {
  const row = selection.rows[0];
  const [replacement, setReplacement] = useState<Replacement>({ start_time: row.start_time ?? '', end_time: row.end_time ?? '',
    site_id: row.status === 'conflict' ? '' : row.site_id ?? '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const locked = useRef(false);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const dismiss = selection.action === 'dismiss';
  const count = selection.rows.length;
  const periodCount = selection.rows.reduce((total, item) => total + Math.max(item.periods?.length ?? 0, 1), 0);
  const plannedMinutes = selection.rows.reduce((sum, item) => sum + (attendanceMinutes(item) ?? 0), 0);
  const personCount = new Set(selection.rows.map(item => item.person_id)).size;
  const dayCount = new Set(selection.rows.map(item => item.work_date)).size;
  const title = dismiss ? 'Scarta proposta' : selection.edit ? 'Verifica fascia oraria' : periodCount === 1 ? 'Conferma fascia' : 'Conferma fasce selezionate';
  const name = people.get(row.person_id)?.name ?? 'Persona non disponibile';

  useEffect(() => { if (error) errorRef.current?.focus(); }, [error]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked.current) return;
    if (selection.edit && replacement.start_time >= replacement.end_time) {
      setError('L’ora di fine deve essere successiva all’inizio.');
      return;
    }
    locked.current = true;
    setBusy(true);
    setError('');
    try {
      const items = selection.rows.map(item => ({ id: item.id, work_date: item.work_date, person_id: item.person_id,
        replacement: selection.edit ? replacement : undefined }));
      const response = await fetch('/api/presenze/proposte?' + new URLSearchParams({ azienda: identity.org.id }), {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: selection.action, items }),
      });
      const result = await response.json().catch(() => null) as { error?: string; entries?: AttendanceEntry[] } | null;
      if (!response.ok || !result?.entries) throw new Error(result?.error ?? 'Impossibile salvare la verifica. Riprova.');
      onSuccess(result.entries, dismiss ? 'Proposta scartata.' : result.entries.length === 1 ? 'Fascia confermata.' : `${result.entries.length} fasce confermate.`);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Impossibile salvare la verifica. Riprova.');
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  return <Drawer title={title} busy={busy} onClose={onClose} presentation="popup">
    <form className="editor-form" onSubmit={submit}>
      <div className="drawer-fields"><fieldset className={`form-grid ${styles.proposalEditorFields}`} disabled={busy}>
        {count === 1 ? <p className="editor-context">{name} · {formatDate(row.work_date, dateOptions)}
          {!selection.edit && row.start_time && row.end_time ? ` · ${row.start_time}–${row.end_time}` : ''}</p>
          : <p className="editor-context">{periodCount} fasce · {personCount} {personCount === 1 ? 'persona' : 'persone'} · {dayCount} {dayCount === 1 ? 'giorno' : 'giorni'} · {minutesLabel(plannedMinutes)}</p>}
        {row.reason && <p className={styles.hint}>{attendanceProposalReasons[row.reason]}</p>}
        {selection.edit && <>
          <div className={`form-pair ${styles.times}`}>
            <label>Ora di inizio<input ref={focusOnDialogOpen} type="time" required value={replacement.start_time} onChange={event => setReplacement({ ...replacement, start_time: event.target.value })}/></label>
            <label>Ora di fine<input type="time" required value={replacement.end_time} onChange={event => setReplacement({ ...replacement, end_time: event.target.value })}/></label>
          </div>
          <label>Cantiere<select required value={replacement.site_id} onChange={event => setReplacement({ ...replacement, site_id: event.target.value })}>
            <option value="">Scegli il cantiere effettivo</option>
            {sites.map(site => <option key={site.id} value={site.id}>{siteLabel(site)}</option>)}
          </select></label>
        </>}
        {count === 1 && <ProposalPeriods row={row} replacement={selection.edit ? replacement : undefined}/>}
        {!dismiss && !selection.edit && count > 1 && <ul className={styles.selectedReviewRows} aria-label="Fasce da confermare">{selection.rows.map(item => <li key={item.id}>
          {people.get(item.person_id)?.name ?? 'Persona non disponibile'} · {formatDate(item.work_date, dateOptions)} · {item.start_time}–{item.end_time}
          <ProposalPeriods row={item}/>
        </li>)}</ul>}
        {error && <p ref={errorRef} tabIndex={-1} role="alert" className="form-error">{error}</p>}
      </fieldset></div>
      <footer className="drawer-footer">
        <button type="button" className="button secondary" disabled={busy} onClick={onClose}>Annulla</button>
        <button type="submit" className={`button ${dismiss ? styles.danger : 'primary'}`} disabled={busy}>{busy ? 'Salvataggio…' : dismiss ? 'Scarta proposta' : 'Conferma presenza' + (count > 1 ? ' multipla' : '')}</button>
      </footer>
    </form>
  </Drawer>;
}

export type { ReviewAction };
