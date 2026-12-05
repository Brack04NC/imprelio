'use client';

import { StatusToast } from './feedback-toast';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, CalendarDays, ChevronLeft, ChevronRight, ClipboardCheck, Clock3, FileSpreadsheet, MapPin, Pencil, Plus, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, useTransition, type FormEvent, type KeyboardEvent } from 'react';
import { attendanceDayPageSize, attendanceKindLabels, attendancePersonAvailable, attendancePlaceLabels, maxAttendanceBatchEntries, validateAttendanceAction, validateAttendanceBatch,
  type AttendanceAction, type AttendanceDayCount, type AttendanceEntry, type AttendanceMutation, type AttendancePerson } from '@/lib/attendance';
import { attendanceKey, localAttendance, localAttendancePeople, writeLocalAttendance, writeLocalAttendanceBatch } from '@/lib/attendance-demo';
import { attendanceReturnDay, parseAttendanceReview } from '@/lib/attendance-navigation';
import type { AttendanceProposal } from '@/lib/attendance-proposals';
import { timesheetHref } from '@/lib/attendance-timesheet';
import { calendarDays, calendarLabel, shiftCalendar } from '@/lib/calendar';
import { demoKey } from '@/lib/demo';
import { demoTrashKey } from '@/lib/trash-storage';
import { formatDate, plusDays, type Identity } from '@/lib/domain';
import { demoSiteOptions, operationsKey } from '@/lib/operations-demo';
import type { SiteOption } from '@/lib/operation-types';
import { canAccessSection, canManageAttendance } from '@/lib/organization-roles';
import { AttendanceMonthReview, AttendanceProposalEditor, AttendanceProposalRow, ProposalStatus, useAttendanceProposals, type ReviewAction } from './attendance-review';
import { Drawer } from './editor';
import { orgLink } from './shell';
import { useRomeToday } from './use-rome-today';
import styles from './attendance-calendar.module.css';

const weekdays = [['Lun', 'Lunedì'], ['Mar', 'Martedì'], ['Mer', 'Mercoledì'], ['Gio', 'Giovedì'], ['Ven', 'Venerdì'], ['Sab', 'Sabato'], ['Dom', 'Domenica']];
const personKinds = { employee: 'Dipendenti', worker: 'Operai' } as const;
const dayOptions = { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' } as const;
const arrowOffsets: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };

type EditorSelection = { date: string; entry?: AttendanceEntry };
type AttendanceData = { month: string; person?: string; entries: AttendanceEntry[]; people: AttendancePerson[]; sites: SiteOption[] };
type CalendarProps = { identity: Identity; today: string; month: string; person: string; initialDay: string; requestedDay?: string; requestedAbsence?: string;
  counts: AttendanceDayCount[] | null; initial: AttendanceEntry[]; people: AttendancePerson[]; sites: SiteOption[] };

function monthLink(identity: Identity, month: string, person: string, day?: string) {
  const params = new URLSearchParams({ mese: month });
  if (person) params.set('persona', person);
  if (day?.startsWith(month)) params.set('giorno', day);
  return orgLink('/gestione/presenze?' + params, identity);
}

function siteLabel(site: SiteOption) {
  return [site.name, site.city, site.client].filter(Boolean).join(' · ');
}

function registrationCount(count: number) {
  return count === 1 ? '1 registrazione' : `${count} registrazioni`;
}

function AttendanceBadge({ kind }: { kind: AttendanceEntry['kind'] }) {
  return <span className={`badge ${kind === 'work' ? 'badge-active' : 'badge-paused'}`}>{kind === 'work' ? 'Presenza confermata' : attendanceKindLabels[kind]}</span>;
}

function readDemo(today: string, month: string): AttendanceData {
  return { month, entries: localAttendance(today, month), people: localAttendancePeople(today), sites: demoSiteOptions(today, true) };
}

async function saveCloud(identity: Identity, action: AttendanceMutation, people: Map<string, AttendancePerson>, medicalAcknowledged: boolean): Promise<AttendanceEntry[]> {
  const response = await fetch('/api/presenze?' + new URLSearchParams({ azienda: identity.org.id }), {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(medicalAcknowledged ? { ...action, acknowledged_medical_change: true } : action),
  });
  const result = await response.json().catch(() => null) as { entry?: AttendanceEntry | null; entries?: AttendanceEntry[]; error?: string; entry_id?: string } | null;
  if (!response.ok || !result || (action.action === 'save' && !result.entry)) {
    const row = action.action === 'create_batch' ? action.entries.find(entry => entry.id === result?.entry_id) : undefined;
    const name = row && people.get(row.person_id)?.name;
    throw new Error((name ? name + ' · ' : '') + (result?.error || 'Operazione non riuscita. Riprova.'));
  }
  if (action.action === 'create_batch') {
    const ids = new Set(result.entries?.map(entry => entry.id));
    if (!result.entries || result.entries.length !== action.entries.length || !action.entries.every(entry => ids.has(entry.id))) {
      throw new Error('Conferma del salvataggio incompleta. Riprova con gli stessi dati.');
    }
    return result.entries;
  }
  return result.entry ? [result.entry] : [];
}

function PersonOptions({ people }: { people: AttendancePerson[] }) {
  return Object.entries(personKinds).map(([kind, label]) => {
    const group = people.filter(person => person.kind === kind);
    return group.length ? <optgroup key={kind} label={label}>
      {group.map(person => <option key={person.id} value={person.id}>{person.name}{person.archived ? ' (archiviato)' : ''}</option>)}
    </optgroup> : null;
  });
}

export function AttendanceCalendar({ identity, today: initialToday, month, person, initialDay, requestedDay = '', requestedAbsence, counts, initial, people, sites }: CalendarProps) {
  const today = useRomeToday(initialToday);
  const router = useRouter();
  const search = useSearchParams();
  const initialReview = parseAttendanceReview(search.get('vista'), search.get('cantiere'), search.get('stato'));
  const dayOnEntry = attendanceReturnDay(month, search.get('giorno')) ?? requestedDay;
  const [pending, startTransition] = useTransition();
  const fallback = useMemo<AttendanceData>(() => ({ month, person, entries: initial, people, sites }), [month, person, initial, people, sites]);
  const [snapshot, setData] = useState(fallback);
  const data = snapshot.month === month && (identity.demo || snapshot.person === person) ? snapshot : fallback;
  const defaultDay = today.startsWith(month) ? today : month + '-01';
  const [selected, setSelected] = useState(dayOnEntry);
  useEffect(() => { setSelected(dayOnEntry); }, [month, dayOnEntry]);
  const [editor, setEditor] = useState<EditorSelection | null>(null);
  const [reviewAction, setReviewAction] = useState<ReviewAction | null>(null);
  const [reviewMonth, setReviewMonth] = useState(!identity.demo && Boolean(initialReview));
  const [reviewSite, setReviewSite] = useState(initialReview?.site ?? '');
  const [proposalRevision, setProposalRevision] = useState(0);
  const [notice, setNotice] = useState('');
  const [syncError, setSyncError] = useState('');
  const detail = useRef<HTMLElement>(null);
  const monthReview = useRef<HTMLElement>(null);
  const openTrigger = useRef<HTMLElement | null>(null);
  const seenAbsence = useRef('');
  const monthGrid = useRef<HTMLTableElement>(null);

  useEffect(() => {
    if (!identity.demo) setData(fallback);
  }, [identity.demo, fallback]);

  useEffect(() => {
    if (!identity.demo) return;
    function sync() {
      try {
        setData(readDemo(today, month));
        setSyncError('');
      } catch {
        setSyncError('Impossibile leggere le registrazioni della demo.');
      }
    }
    sync();
    function onStorage(event: StorageEvent) {
      if ([attendanceKey, demoKey, demoTrashKey, operationsKey, null].includes(event.key)) sync();
    }
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [identity.demo, month, today]);

  const date = selected.startsWith(month) ? selected : defaultDay;
  const attendanceHere = monthLink(identity, month, person, date);
  const proposal = useAttendanceProposals({ identity, month, day: reviewMonth ? undefined : date, person,
    site: reviewMonth ? reviewSite : '', revision: proposalRevision });
  const [daily, setDaily] = useState<{ day: string; entries: AttendanceEntry[]; error?: boolean } | null>(null);
  const [dayRevision, setDayRevision] = useState(0);
  const totals = useMemo(() => counts && new Map(counts.map(count => [count.work_date, count])), [counts]);
  const hasInitialDay = date === initialDay;
  const initialComplete = hasInitialDay && initial.length < attendanceDayPageSize;
  const needsDetail = counts !== null && !initialComplete;
  useEffect(() => {
    if (!needsDetail) return;
    const controller = new AbortController();
    async function loadDay() {
      const rows = hasInitialDay ? [...initial] : [];
      let after = rows.at(-1)?.id;
      while (true) {
        const params = new URLSearchParams({ azienda: identity.org.id, giorno: date });
        if (after) params.set('dopo', after);
        const response = await fetch('/api/presenze?' + params, { cache: 'no-store', signal: controller.signal });
        if (!response.ok) throw new Error();
        const { entries } = await response.json() as { entries: AttendanceEntry[] };
        rows.push(...entries);
        if (entries.length < attendanceDayPageSize) break;
        after = entries.at(-1)!.id;
      }
      if (!controller.signal.aborted) setDaily({ day: date, entries: rows });
    }
    loadDay().catch(() => {
      if (!controller.signal.aborted) setDaily({ day: date, entries: [], error: true });
    });
    return () => controller.abort();
  }, [date, dayRevision, hasInitialDay, identity.org.id, initial, needsDetail]);
  const dayPending = needsDetail && daily?.day !== date;
  const dayError = needsDetail && daily?.day === date && daily.error;
  const displayedEntries = needsDetail && daily?.day === date ? daily.entries : data.entries;
  const selection = { view: 'mese', date: month + '-01' } as const;
  const days = calendarDays(selection);
  // December 9999 is truncated at the domain's final permitted date.
  const weeks = Array.from({ length: Math.ceil(days.length / 7) }, (_, index) => days.slice(index * 7, index * 7 + 7));
  const previous = shiftCalendar(selection, -1);
  const next = shiftCalendar(selection, 1);
  const orderedPeople = useMemo(() => [...data.people].sort((a, b) => a.name.localeCompare(b.name, 'it')), [data.people]);
  const peopleById = useMemo(() => new Map(orderedPeople.map(item => [item.id, item])), [orderedPeople]);
  const siteById = useMemo(() => new Map(data.sites.map(item => [item.id, item])), [data.sites]);
  const onlyPerson = peopleById.get(person);
  const canManage = identity.demo || canManageAttendance(identity.org.role);
  const canCreate = canManage && (person ? onlyPerson && attendancePersonAvailable(onlyPerson, date)
    : orderedPeople.some(item => attendancePersonAvailable(item, date)));
  const entriesByDay = useMemo(() => {
    const result = new Map<string, AttendanceEntry[]>();
    for (const entry of displayedEntries) {
      if (person && entry.person_id !== person) continue;
      const day = result.get(entry.work_date);
      if (day) day.push(entry);
      else result.set(entry.work_date, [entry]);
    }
    return result;
  }, [displayedEntries, person]);
  const selectedEntries = entriesByDay.get(date) ?? [];
  const proposalsByPerson = useMemo(() => {
    const groups = new Map<string, AttendanceProposal[]>();
    if (reviewMonth) return groups;
    for (const row of proposal.feed?.proposals ?? []) {
      if (row.work_date !== date) continue;
      const rows = groups.get(row.person_id) ?? [];
      rows.push(row);
      groups.set(row.person_id, rows);
    }
    return groups;
  }, [date, proposal.feed, reviewMonth]);
  const personGroups = useMemo(() => {
    const groups = new Map<string, AttendanceEntry[]>();
    for (const entry of entriesByDay.get(date) ?? []) {
      const entries = groups.get(entry.person_id);
      if (entries) entries.push(entry);
      else groups.set(entry.person_id, [entry]);
    }
    return Array.from(new Set([...groups.keys(), ...proposalsByPerson.keys()]), personId => {
      const participant = peopleById.get(personId);
      const entries = groups.get(personId) ?? [];
      return {
        personId, participant, name: participant?.name ?? (personId ? 'Persona non disponibile' : 'Personale da indicare'),
        entries: entries.sort((a, b) => (a.start_time ?? '').localeCompare(b.start_time ?? '') || a.id.localeCompare(b.id)),
      };
    }).sort((a, b) => a.name.localeCompare(b.name, 'it') || a.personId.localeCompare(b.personId));
  }, [date, entriesByDay, peopleById, proposalsByPerson]);

  useEffect(() => {
    if (!requestedAbsence) { seenAbsence.current = ''; return; }
    if (!canManage || date !== requestedDay || seenAbsence.current === requestedAbsence || dayPending || dayError) return;
    const entry = entriesByDay.get(date)?.find(row => row.id === requestedAbsence && row.kind !== 'work');
    if (!entry || peopleById.get(entry.person_id)?.archived) return;
    seenAbsence.current = requestedAbsence;
    setEditor({ date, entry });
  }, [canManage, date, dayError, dayPending, entriesByDay, peopleById, requestedAbsence, requestedDay]);

  function chooseDate(day: string, revealDetails: boolean) {
    if (day !== date) setDaily(null);
    setSelected(day);
    setNotice('');
    if (revealDetails && window.matchMedia('(max-width: 850px)').matches) detail.current?.scrollIntoView({ block: 'nearest' });
  }

  function moveDay(event: KeyboardEvent<HTMLButtonElement>, day: string) {
    const offset = arrowOffsets[event.key];
    if (offset === undefined) return;
    event.preventDefault();
    const target = plusDays(day, offset);
    if (!target.startsWith(month)) return;
    chooseDate(target, false);
    monthGrid.current?.querySelector<HTMLButtonElement>(`button[data-date='${target}']`)?.focus();
  }

  function goTo(period: string, personId: string, targetDay = date) {
    setNotice('');
    startTransition(() => router.push(monthLink(identity, period, personId, targetDay), { scroll: false }));
  }

  function openEditor(entry?: AttendanceEntry) {
    openTrigger.current = document.activeElement as HTMLElement;
    setNotice('');
    setEditor({ date, entry });
  }

  function closeEditor() {
    setEditor(null);
    setReviewAction(null);
    requestAnimationFrame(() => {
      if (openTrigger.current?.isConnected) openTrigger.current.focus();
      else (reviewMonth ? monthReview.current : detail.current)?.focus();
    });
  }

  function openReview(action: ReviewAction) {
    openTrigger.current = document.activeElement as HTMLElement;
    setNotice('');
    setReviewAction(action);
  }

  function reloadAfterWrite(saved: AttendanceEntry[], removed?: string) {
    const replaced = new Set(removed ? [removed] : saved.map(entry => entry.id));
    setData(current => ({ ...current, entries: [...current.entries.filter(item => !replaced.has(item.id)),
      ...saved.filter(entry => entry.work_date.startsWith(month))] }));
    if (!identity.demo) {
      setProposalRevision(value => value + 1);
      if (counts !== null) { setDaily(null); setDayRevision(value => value + 1); }
      router.refresh();
    }
  }

  async function save(action: AttendanceMutation, medicalAcknowledged = false) {
    let saved: AttendanceEntry[];
    if (!identity.demo) saved = await saveCloud(identity, action, peopleById, medicalAcknowledged);
    else if (action.action === 'create_batch') saved = writeLocalAttendanceBatch(today, action);
    else {
      const entry = writeLocalAttendance(today, action);
      saved = entry ? [entry] : [];
    }
    reloadAfterWrite(saved, action.action === 'remove' ? action.id : undefined);
    closeEditor();
    const date = saved[0]?.work_date;
    if (date && !date.startsWith(month)) goTo(date.slice(0, 7), person, date);
    if (date) setSelected(date);
    const visible = person ? saved.filter(entry => entry.person_id === person).length : saved.length;
    let message = action.action === 'remove' ? 'Registrazione rimossa.' : saved.length === 1 ? 'Registrazione salvata.' : `${saved.length} registrazioni salvate.`;
    if (visible < saved.length) message += ` Con il filtro attivo ne vedi ${visible} di ${saved.length}.`;
    setNotice(message);
  }

  return <>
    <Link href={orgLink(`/gestione/personale${onlyPerson ? `?tipo=${onlyPerson.kind}` : ''}`, identity)} className="button text-button back-link">
      <ArrowLeft size={17}/> Personale e squadre
    </Link>
    <div className="page-header"><div>
      <h1>Presenze</h1>
      <p>{onlyPerson ? <>{onlyPerson.name}{onlyPerson.archived && ' · Profilo archiviato'}</> : 'Registra presenze e assenze di dipendenti e operai.'}</p>
    </div><div className={styles.reviewActions}>
      {!identity.demo && <button className={`button ${reviewMonth ? 'primary' : 'secondary'}`} type="button" aria-controls="attendance-view"
        onClick={() => setReviewMonth(value => !value)}><ClipboardCheck size={17} aria-hidden="true"/>{reviewMonth ? 'Torna al calendario' : 'Verifica mese'}</button>}
      <Link className="button secondary" prefetch={false}
        href={orgLink(timesheetHref({ period: 'mese', date, person, place: '' }), identity)}>
        <FileSpreadsheet size={16} aria-hidden="true"/> Esporta o stampa presenze
      </Link></div>
    </div>
    {syncError && <p className="form-error" role="alert">{syncError}</p>}
    <StatusToast text={notice} onClose={() => setNotice('')}/>
    <div className={styles.workspace} data-review={reviewMonth || undefined} aria-busy={pending || undefined}
      data-performance-ready={!pending && !dayPending && !dayError && !syncError && (!identity.demo || data !== fallback) ? 'presenze' : undefined}>
      <section className={`panel ${styles.calendar}`} aria-labelledby="attendance-month-title">
        <header className={styles.calendarHeader}>
          <div className={styles.monthTitle}>
            <span className="agenda-heading-icon"><CalendarDays size={20}/></span>
            <h2 id="attendance-month-title">{calendarLabel(selection)}</h2>
          </div>
          <nav className={styles.monthNavigation} aria-label="Navigazione mese">
            <Link href={monthLink(identity, today.slice(0, 7), person)} className="button secondary" scroll={false} onClick={() => chooseDate(today, false)}>Oggi</Link>
            {previous && <Link href={monthLink(identity, previous.slice(0, 7), person)} className="icon-button" scroll={false} aria-label="Mese precedente"><ChevronLeft size={19}/></Link>}
            {next && <Link href={monthLink(identity, next.slice(0, 7), person)} className="icon-button" scroll={false} aria-label="Mese successivo"><ChevronRight size={19}/></Link>}
          </nav>
        </header>
        <div className={styles.reviewFilters}>
          <label className={styles.personFilter}>Persona
            <select aria-label="Persona" value={person} disabled={pending} onChange={event => goTo(month, event.target.value)}>
              <option value="">Tutte le persone</option>
              {person && !onlyPerson && <option value={person}>Persona non disponibile</option>}
              <PersonOptions people={orderedPeople}/>
            </select>
          </label>
          {reviewMonth && <label className={styles.personFilter}>Cantiere<select value={reviewSite} onChange={event => setReviewSite(event.target.value)}>
            <option value="">Tutti i cantieri</option>
            {data.sites.map(option => <option key={option.id} value={option.id}>{siteLabel(option)}</option>)}
          </select></label>}
        </div>
        {!reviewMonth && <><div className={styles.monthGrid}>
          <p id="attendance-calendar-tip" className="sr-only">Usa le frecce per spostarti fra i giorni del mese.</p>
          <table ref={monthGrid} aria-labelledby="attendance-month-title" aria-describedby="attendance-calendar-tip">
            <thead><tr>{weekdays.map(([short, full]) => <th key={short} scope="col"><abbr title={full}>{short}</abbr></th>)}</tr></thead>
            <tbody>{weeks.map(week => <tr key={week[0]}>{Array.from({ length: 7 }, (_, index) => {
              const day = week[index];
              if (!day) return <td key={index} className={styles.outsideDay}/>;
              const number = Number(day.slice(8));
              if (!day.startsWith(month)) return <td key={day} className={styles.outsideDay}><span aria-hidden="true">{number}</span></td>;
              const dayEntries = entriesByDay.get(day) ?? [];
              const work = totals ? totals.get(day)?.work ?? 0 : dayEntries.filter(item => item.kind === 'work').length;
              const absent = totals ? totals.get(day)?.absent ?? 0 : dayEntries.length - work;
              const proposalCounts = proposal.feed?.counts[day];
              const planned = proposalCounts?.planned ?? 0;
              const unconfirmed = (proposalCounts?.pending ?? 0) + (proposalCounts?.issue ?? 0);
              const daySummary = [registrationCount(work + absent), work && (work === 1 ? '1 presenza' : `${work} presenze`),
                absent && (absent === 1 ? '1 assenza' : `${absent} assenze`), planned && `${planned} fasce previste`,
                unconfirmed && `${unconfirmed} fasce da verificare`].filter(Boolean).join(', ');
              return <td key={day}><button type="button" data-date={day} data-selected={day === date}
                aria-current={day === today ? 'date' : undefined}
                aria-pressed={day === date} tabIndex={day === date ? 0 : -1} onKeyDown={event => moveDay(event, day)}
                onClick={event => chooseDate(day, event.detail > 0)} className={styles.day}>
                <time dateTime={day}>{number}<span className="sr-only"> {calendarLabel(selection)}</span></time>
                <span className="sr-only">, {daySummary}</span>
                {(work > 0 || absent > 0 || planned > 0 || unconfirmed > 0) && <span className={styles.dayCounts} aria-hidden="true">
                  {work > 0 && <span className={styles.workCount}>{work}<span> {work === 1 ? 'presenza' : 'presenze'}</span></span>}
                  {absent > 0 && <span className={styles.absenceCount}>{absent}<span> {absent === 1 ? 'assenza' : 'assenze'}</span></span>}
                  {planned > 0 && <span className={styles.plannedCount}>{planned}<span> previste</span></span>}
                  {unconfirmed > 0 && <span className={styles.pendingCount}>{unconfirmed}<span> da verificare</span></span>}
                </span>}
              </button></td>;
            })}</tr>)}</tbody>
          </table>
        </div>
        {((totals?.size ?? entriesByDay.size) > 0 || Object.keys(proposal.feed?.counts ?? {}).length > 0)
          && <p className={styles.mobileKey} aria-hidden="true"><span>P · Presenze</span><span>A · Assenze</span><span>Pr · Previste</span><span>V · Da verificare</span></p>}</>}
      </section>

      {reviewMonth ? <section id="attendance-view" ref={monthReview} tabIndex={-1} className={styles.detail} aria-label="Verifica del mese di presenze">
        <ProposalStatus loading={proposal.loading} failed={proposal.failed} disabled={proposal.feed?.reviewEnabled === false} retry={proposal.retry}/>
        {proposal.feed?.reviewEnabled && <AttendanceMonthReview key={`${month}:${person}:${reviewSite}`} identity={identity} feed={proposal.feed}
          people={peopleById} sites={data.sites} onAction={openReview} initialState={initialReview?.state}
          attendanceReturn={attendanceHere + '&' + new URLSearchParams({ vista: 'mese', ...(reviewSite ? { cantiere: reviewSite } : {}) })} onOpenDay={day => {
            chooseDate(day, false);
            setReviewMonth(false);
            requestAnimationFrame(() => detail.current?.focus());
          }}/>}
      </section> : <section id="attendance-view" ref={detail} tabIndex={-1} className={`panel ${styles.detail}`} aria-labelledby="attendance-day-title">
        <header className={styles.detailHeader}>
          <div><h2 id="attendance-day-title">{formatDate(date, dayOptions)}</h2>
            <p>{registrationCount(totals ? (totals.get(date)?.work ?? 0) + (totals.get(date)?.absent ?? 0) : selectedEntries.length)}</p></div>
          {canCreate && <button type="button" className="button primary" disabled={Boolean(syncError)} onClick={() => openEditor()}><Plus size={17}/> Nuova registrazione</button>}
        </header>
        <ProposalStatus loading={proposal.loading} failed={proposal.failed} retry={proposal.retry}/>
        {dayPending ? <p role="status">Caricamento presenze…</p> : dayError ? <div role="alert">
          Impossibile caricare le presenze del giorno. <button type="button" className="button secondary" onClick={() => {
            setDaily(null); setDayRevision(value => value + 1);
          }}>Riprova</button></div> : personGroups.length ? <ul className={styles.entries} role="list">{personGroups.map(({ personId, participant, name, entries }) => {
          const sharedKind = entries[0] && entries.every(entry => entry.kind === entries[0].kind) ? entries[0].kind : null;
          return <li className={styles.personGroup} key={personId}>
            <div className={styles.personHeading}>
              <h3>{name}</h3>
              {sharedKind && <AttendanceBadge kind={sharedKind}/>}
            </div>
            <ul className={styles.slots} role="list">{entries.map(entry => {
              const site = entry.site_id ? siteById.get(entry.site_id) : undefined;
              const place = entry.workplace === 'site' ? site?.name ?? 'Cantiere non disponibile' : entry.workplace ? attendancePlaceLabels[entry.workplace] : '';
              const start = entry.start_time?.slice(0, 5);
              const end = entry.end_time?.slice(0, 5);
              return <li className={styles.slot} key={entry.id}>
                <div className={styles.slotDetails}>
                  <span className={`${styles.slotMeta} ${styles.slotTime}`}><Clock3 size={15} aria-hidden="true"/>
                    {start && end ? <span><time dateTime={start}>{start}</time>–<time dateTime={end}>{end}</time></span> : 'Giornata intera'}
                  </span>
                  {place && <span className={styles.slotMeta}><MapPin size={15} aria-hidden="true"/>
                    {site && canAccessSection(identity.org.role, 'cantieri') ? <Link href={orgLink(`/cantieri/${site.id}`, identity)}>{place}</Link> : place}
                  </span>}
                  {!sharedKind && <AttendanceBadge kind={entry.kind}/>}
                </div>
                {canManage && participant && attendancePersonAvailable(participant, date) && <button className="icon-button" type="button" disabled={Boolean(syncError)}
                  onClick={() => openEditor(entry)} title="Modifica registrazione"
                  aria-label={`Modifica ${attendanceKindLabels[entry.kind].toLowerCase()} di ${name}${start ? ` alle ${start}` : ''}`}>
                  <Pencil size={17} aria-hidden="true"/>
                </button>}
              </li>;
            })}{(proposalsByPerson.get(personId) ?? []).map(row => <AttendanceProposalRow key={row.id} row={row} identity={identity} attendanceReturn={attendanceHere}
              site={row.site_id ? siteById.get(row.site_id) : undefined} name={name}
              owned={Boolean(proposal.feed?.canReview && participant)} onAction={openReview}/>)}</ul>
          </li>;
        })}</ul> : <div className={`empty ${styles.empty}`}><CalendarDays size={25}/><strong>Nessuna registrazione per questo giorno</strong></div>}
        {onlyPerson?.archived && <p className={styles.readOnly}>Il profilo è archiviato. Chi gestisce le presenze può registrare e correggere le fasce concluse prima dell’archiviazione.</p>}
        {!onlyPerson?.archived && !person && !orderedPeople.length && <p className={styles.readOnly}>Aggiungi un dipendente o un operaio in Personale e squadre per iniziare.</p>}
      </section>}
    </div>
    {canManage && editor && (editor.entry
      ? <AttendanceEditor entry={editor.entry} people={orderedPeople.filter(item => !item.archived)} sites={data.sites}
        filterPerson={onlyPerson ?? (peopleById.get(editor.entry.person_id)?.archived ? peopleById.get(editor.entry.person_id) : undefined)} onClose={closeEditor} onSave={save}/>
      : <AttendanceBatchEditor date={editor.date} people={onlyPerson ? [onlyPerson] : orderedPeople} sites={data.sites} onClose={closeEditor} onSave={save}/>)}
    {reviewAction && <AttendanceProposalEditor selection={reviewAction} identity={identity} people={peopleById} sites={data.sites}
      onClose={closeEditor} onSuccess={(entries, message) => {
        reloadAfterWrite(entries);
        closeEditor();
        setNotice(message);
      }}/>}
  </>;
}

type SlotFields = {
  startTime: string; endTime: string; workplace: NonNullable<AttendanceEntry['workplace']> | ''; siteId: string;
};
type AttendanceDraft = Pick<AttendanceEntry, 'person_id' | 'work_date' | 'kind'> & SlotFields & { allDay: boolean };

function TimePlaceFields({ slot, work, sites, onChange, startId }: {
  slot: SlotFields; work: boolean; sites: SiteOption[]; onChange: (patch: Partial<SlotFields>) => void; startId?: string;
}) {
  return <>
    <div className={`form-pair ${styles.times}`}>
      <label>Ora di inizio<input id={startId} type="time" required value={slot.startTime} onChange={event => onChange({ startTime: event.target.value })}/></label>
      <label>Ora di fine<input type="time" required value={slot.endTime} onChange={event => onChange({ endTime: event.target.value })}/></label>
    </div>
    {work && <label>Luogo di lavoro<select aria-label="Luogo di lavoro" required value={slot.workplace} onChange={event =>
      onChange({ workplace: event.target.value as SlotFields['workplace'] })}>
      <option value="">Seleziona un luogo</option>
      {Object.entries(attendancePlaceLabels).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
    </select></label>}
    {work && slot.workplace === 'site' && <label>Cantiere<select aria-label="Cantiere" required value={slot.siteId} onChange={event => onChange({ siteId: event.target.value })}>
      <option value="">{sites.length ? 'Seleziona un cantiere' : 'Nessun cantiere disponibile'}</option>
      {sites.map(site => <option value={site.id} key={site.id}>{siteLabel(site)}</option>)}
    </select></label>}
  </>;
}

function newSlot(previous?: SlotFields) {
  return { key: crypto.randomUUID(), startTime: '', endTime: '', workplace: previous?.workplace ?? '', siteId: previous?.siteId ?? '' };
}

function AttendanceBatchEditor({ date, people, sites, onClose, onSave }: {
  date: string; people: AttendancePerson[]; sites: SiteOption[];
  onClose: () => void; onSave: (action: AttendanceMutation) => Promise<void>;
}) {
  const [selected, setSelected] = useState<string[]>(() => {
    const available = people.filter(person => attendancePersonAvailable(person, date));
    return available.length === 1 ? [available[0].id] : [];
  });
  const [search, setSearch] = useState('');
  const [workDate, setWorkDate] = useState(date);
  const [kind, setKind] = useState<AttendanceEntry['kind']>('work');
  const [allDay, setAllDay] = useState(false);
  const [slots, setSlots] = useState(() => [newSlot()]);
  const [error, setError] = useState<{ text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const entryIds = useRef(new Map<string, string>());
  const focusSlot = useRef('');
  const errorRef = useRef<HTMLParagraphElement>(null);
  const work = kind === 'work';
  const timed = work || !allDay;
  const count = selected.length * (timed ? slots.length : 1);
  const needle = search.trim().toLocaleLowerCase('it');
  const available = people.filter(person => attendancePersonAvailable(person, workDate));
  const found = available.filter(person => person.name.toLocaleLowerCase('it').includes(needle));
  const activeIds = new Set(available.map(p => p.id));
  const missing = selected.some(id => !activeIds.has(id));
  useEffect(() => { if (error) errorRef.current?.focus(); }, [error]);
  useEffect(() => {
    if (focusSlot.current) document.getElementById(focusSlot.current)?.focus();
    focusSlot.current = '';
  }, [slots]);

  function entryId(person: string, slot: string) {
    const key = person + '/' + slot;
    const previous = entryIds.current.get(key);
    if (previous) return previous;
    const id = crypto.randomUUID();
    entryIds.current.set(key, id);
    return id;
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (locked.current) return;
    locked.current = true;
    setBusy(true); setError(null);
    try {
      if (!selected.length || missing) throw new Error('Seleziona almeno una persona disponibile.');
      if (count > maxAttendanceBatchEntries) throw new Error(`Puoi salvare al massimo ${maxAttendanceBatchEntries} registrazioni alla volta.`);
      const activeSlots = timed ? slots : [slots[0]];
      const entries = selected.flatMap(person => activeSlots.map(slot => ({
        action: 'save', id: entryId(person, timed ? slot.key : 'all-day'), person_id: person, work_date: workDate, kind,
        start_time: timed ? slot.startTime : null, end_time: timed ? slot.endTime : null,
        workplace: work ? slot.workplace : null, site_id: work && slot.workplace === 'site' ? slot.siteId : null,
      })));
      await onSave(validateAttendanceBatch({ action: 'create_batch', entries }));
    } catch (failure) {
      setError({ text: failure instanceof Error ? failure.message : 'Operazione non riuscita. Riprova.' });
    } finally { locked.current = false; setBusy(false); }
  }

  return <Drawer title="Nuova registrazione" busy={busy} onClose={onClose}>
    <form className="editor-form" onSubmit={submit}>
      <fieldset className="drawer-fields form-grid" disabled={busy}>
        <fieldset className={styles.batchGroup}>
          <legend>Persone</legend>
          <label><span className="sr-only">Cerca persone</span><input type="search" placeholder="Cerca persone" value={search}
            onChange={event => setSearch(event.target.value)}/></label>
          <div className={styles.peopleList}>
            {found.map(person => <label className={styles.personCheck} key={person.id}>
              <input type="checkbox" checked={selected.includes(person.id)} aria-labelledby={`presenza-nome-${person.id}`}
                aria-describedby={`presenza-ruolo-${person.id}`} onChange={event => {
                setSelected(event.target.checked ? [...selected, person.id] : selected.filter(id => id !== person.id)); setError(null);
              }}/>
              <span><span id={`presenza-nome-${person.id}`}>{person.name}</span>
                <small id={`presenza-ruolo-${person.id}`}>{person.kind === 'worker' ? 'Operaio' : 'Dipendente'}{person.archived && ' · Archiviato'}</small></span>
            </label>)}
            {!found.length && <p className={styles.hint}>Nessuna persona corrisponde alla ricerca.</p>}
          </div>
          <p className={styles.hint} role="status">{selected.length === 1 ? '1 persona selezionata' : `${selected.length} persone selezionate`}</p>
          {missing && <button type="button" className="button text-button" onClick={() => setSelected(ids => ids.filter(id => activeIds.has(id)))}>
            Deseleziona le persone non più disponibili
          </button>}
        </fieldset>
        <label>Data<input type="date" required min="0001-01-01" max="9999-12-31" value={workDate} onChange={event => setWorkDate(event.target.value)}/></label>
        <label>Tipo<select aria-label="Tipo" value={kind} onChange={event => {
          const next = event.target.value as AttendanceEntry['kind'];
          setKind(next); setAllDay(next !== 'work' && (work || allDay)); setError(null);
        }}>{Object.entries(attendanceKindLabels).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label>
        {!work && <label className={styles.allDay}><input type="checkbox" checked={allDay} onChange={event => { setAllDay(event.target.checked); setError(null); }}/>Giornata intera</label>}
        <p className={styles.hint}>{timed ? 'Ogni fascia' : 'La giornata intera'} si applica a tutte le persone selezionate.
          In caso di sovrapposizione nessuna registrazione del gruppo viene salvata.</p>
        {timed && <>
          {slots.map((slot, index) => <fieldset className={styles.batchGroup} key={slot.key}>
            <legend>Fascia {index + 1}</legend>
            <TimePlaceFields slot={slot} startId={slot.key} work={work} sites={sites}
              onChange={patch => { setSlots(rows => rows.map(row => row.key === slot.key ? { ...row, ...patch } : row)); setError(null); }}/>
            {slots.length > 1 && <button type="button" className="button text-button" aria-label={`Rimuovi fascia ${index + 1}`} onClick={() => {
              const next = slots.filter(row => row.key !== slot.key);
              focusSlot.current = next[Math.min(index, next.length - 1)].key;
              setSlots(next); setError(null);
            }}>Rimuovi fascia</button>}
          </fieldset>)}
          <button type="button" className={`button secondary ${styles.addSlot}`} disabled={(slots.length + 1) * Math.max(selected.length, 1) > maxAttendanceBatchEntries} onClick={() => {
            const slot = newSlot(slots.at(-1));
            focusSlot.current = slot.key;
            setSlots([...slots, slot]); setError(null);
          }}><Plus size={16} aria-hidden="true"/> Aggiungi fascia</button>
        </>}
        {count >= maxAttendanceBatchEntries && <p role="status" className={styles.hint}>Il limite per salvataggio è di {maxAttendanceBatchEntries} registrazioni.</p>}
        {error && <p ref={errorRef} tabIndex={-1} role="alert" className="form-error">{error.text}</p>}
      </fieldset>
      <footer className={`drawer-footer ${styles.drawerFooter}`}>
        <button type="button" className="button secondary" disabled={busy} onClick={onClose}>Annulla</button>
        <button type="submit" className="button primary" disabled={busy || !count || missing || count > maxAttendanceBatchEntries}>
          {busy ? 'Salvataggio…' : count > 1 ? `Salva ${count} registrazioni` : 'Salva registrazione'}
        </button>
      </footer>
    </form>
  </Drawer>;
}

function AttendanceEditor({ entry, people, sites, filterPerson, onClose, onSave }: {
  entry: AttendanceEntry; people: AttendancePerson[]; sites: SiteOption[]; filterPerson?: AttendancePerson;
  onClose: () => void; onSave: (action: AttendanceAction, medicalAcknowledged: boolean) => Promise<void>;
}) {
  const id = entry.id;
  const [draft, setDraft] = useState<AttendanceDraft>({
    person_id: entry.person_id, work_date: entry.work_date, kind: entry.kind, startTime: entry.start_time?.slice(0, 5) ?? '',
    endTime: entry.end_time?.slice(0, 5) ?? '', workplace: entry.workplace ?? '', siteId: entry.site_id ?? '', allDay: !entry.start_time,
  });
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [confirmMedical, setConfirmMedical] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const inFlight = useRef(false);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const work = draft.kind === 'work';
  const timed = work || !draft.allDay;
  const personName = filterPerson?.id === entry.person_id ? filterPerson.name : people.find(person => person.id === entry.person_id)?.name;
  const changesMedical = entry.kind === 'sick' || (!confirmRemove && draft.kind === 'sick');

  useEffect(() => { if (error) errorRef.current?.focus(); }, [error]);
  useEffect(() => { if (confirmRemove) back.current?.focus(); }, [confirmRemove]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current || (changesMedical && !confirmMedical)) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      const correction = { correction_reason: reason.trim(), expected_updated_at: entry.updated_at };
      const action = validateAttendanceAction(confirmRemove ? { action: 'remove', id, ...correction } : {
        action: 'save', id, person_id: draft.person_id, work_date: draft.work_date, kind: draft.kind,
        start_time: timed ? draft.startTime : null, end_time: timed ? draft.endTime : null,
        workplace: work ? draft.workplace : null, site_id: work && draft.workplace === 'site' ? draft.siteId : null, ...correction,
      });
      await onSave(action, changesMedical && confirmMedical);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Operazione non riuscita. Riprova.');
    } finally { inFlight.current = false; setBusy(false); }
  }

  function updateDraft(patch: Partial<AttendanceDraft>) {
    setConfirmMedical(false);
    setDraft(current => ({ ...current, ...patch }));
  }

  return <Drawer title={confirmRemove ? 'Rimuovi registrazione' : 'Modifica registrazione'} onClose={onClose} busy={busy}>
    <form className="editor-form" onSubmit={submit}>
      <fieldset className="drawer-fields form-grid" disabled={busy}>
        {confirmRemove ? <div className={styles.hint}>
          <p>Vuoi rimuovere la registrazione di {personName ?? 'questa persona'} del {formatDate(entry.work_date, dayOptions)}?</p>
          {entry.kind === 'work' && <p>Le eventuali fasce del Programma o del Calendario torneranno da verificare.</p>}
        </div> : <>
          {filterPerson ? <p className="editor-context">{filterPerson.name}</p> : <label>Persona<select autoFocus aria-label="Persona" required value={draft.person_id}
            onChange={event => updateDraft({ person_id: event.target.value })}>
            <option value="">Seleziona una persona</option><PersonOptions people={people}/>
          </select></label>}
          <label>Data<input autoFocus={Boolean(filterPerson)} type="date" required value={draft.work_date} min="0001-01-01" max="9999-12-31"
            onChange={event => updateDraft({ work_date: event.target.value })}/></label>
          <label>Tipo<select aria-label="Tipo" value={draft.kind} onChange={event => {
            const kind = event.target.value as AttendanceEntry['kind'];
            updateDraft({ kind, allDay: kind !== 'work' && (work || draft.allDay) });
          }}>{Object.entries(attendanceKindLabels).map(([kind, label]) => <option value={kind} key={kind}>{label}</option>)}</select></label>
          {!work && <label className={styles.allDay}><input type="checkbox" checked={draft.allDay}
            onChange={event => updateDraft({ allDay: event.target.checked })}/>Giornata intera</label>}
          {timed && <TimePlaceFields slot={draft} work={work} sites={sites} onChange={updateDraft}/>}
        </>}
        <label>{confirmRemove ? 'Motivo della rimozione' : 'Motivo della rettifica'}
          <input required minLength={3} maxLength={300} value={reason} onChange={event => setReason(event.target.value)}/>
        </label>
        {changesMedical && <div className={styles.medicalWarning}>
          <strong>Modifica di una registrazione di malattia</strong>
          <p>Verifica la data e le ore interessate. Questa operazione può cambiare la disponibilità nel Programma e il resoconto delle presenze.</p>
          <label className={styles.allDay}><input type="checkbox" required checked={confirmMedical}
            onChange={event => setConfirmMedical(event.target.checked)}/>{confirmRemove ? 'Confermo di voler rimuovere la malattia' : 'Confermo i dati della rettifica'}</label>
        </div>}
        {error && <p ref={errorRef} tabIndex={-1} role="alert" className="form-error">{error}</p>}
      </fieldset>
      <footer className={`drawer-footer ${styles.drawerFooter}`}>
        {!confirmRemove && <button type="button" className="button secondary drawer-delete" disabled={busy} onClick={() => {
          setError(''); setConfirmMedical(false); setConfirmRemove(true);
        }}><Trash2 size={16}/> Rimuovi</button>}
        <button ref={back} type="button" className="button secondary" disabled={busy} onClick={confirmRemove ? () => {
          setError(''); setConfirmMedical(false); setConfirmRemove(false);
        } : onClose}>{confirmRemove ? 'Indietro' : 'Annulla'}</button>
        <button type="submit" className={`button ${confirmRemove ? styles.danger : 'primary'}`} disabled={busy || reason.trim().length < 3 || (changesMedical && !confirmMedical)}>
          {busy ? 'Attendi…' : confirmRemove ? 'Conferma rimozione' : 'Salva registrazione'}</button>
      </footer>
    </form>
  </Drawer>;
}
