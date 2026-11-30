'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CalendarDays, ChevronLeft, ChevronRight, Plus, RefreshCw, Truck, Users, Wrench } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { shiftCalendar } from '@/lib/calendar';
import { demoKey } from '@/lib/demo';
import { formatDate, type Identity } from '@/lib/domain';
import { formatStockQuantity, parseStockQuantity } from '@/lib/operation-resources';
import { operationsKey } from '@/lib/operations-demo';
import { siteStaffAssignmentsKey } from '@/lib/site-staff-assignments-demo';
import { demoTrashKey } from '@/lib/trash-storage';
import { assigneeGroups, describeVehiclePeriod, isSelectableVehicle, vehicleAssignmentsKey, type VehicleAssignment } from '@/lib/vehicle-assignments';
import { overlapsVehicleMaintenance } from '@/lib/vehicle-maintenance';
import {
  isWeeklyVehicleDay, maxWeeklyStaffEntries, validateWeeklyProgramAction, weeklyEquipmentAvailable, weeklyProgramSelection,
  weeklyStaffCovers, weeklyVehicleIncludes, type WeeklyProgramAction, type WeeklyProgramData,
} from '@/lib/weekly-program';
import { readLocalWeeklyProgram, weeklyEquipmentKey, writeLocalWeeklyProgram } from '@/lib/weekly-program-demo';
import { Drawer, focusOnDialogOpen } from './editor';
import { StatusToast } from './feedback-toast';
import { orgLink } from './shell';
import styles from './weekly-program.module.css';

type Staff = WeeklyProgramData['staff'][number];
type Equipment = WeeklyProgramData['equipment'][number];
type AssignmentType = 'staff' | 'equipment' | 'vehicle';
type EditorState = { day: string; siteId: string } & (
  { mode: 'add' } | { mode: 'staff'; row: Staff } | { mode: 'equipment'; row: Equipment } | { mode: 'vehicle'; row: VehicleAssignment }
);

const typeLabels: Record<AssignmentType, string> = { staff: 'Personale e squadre', equipment: 'Attrezzatura', vehicle: 'Veicolo' };
const demoKeys = [null, demoKey, operationsKey, siteStaffAssignmentsKey, weeklyEquipmentKey, demoTrashKey, vehicleAssignmentsKey];

class ProgramRequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: 'no-store', ...options });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    throw new ProgramRequestError(result?.error || 'Impossibile completare l’operazione. Riprova.', response.status);
  }
  return result;
}

function dayPeriod(day: string) {
  return { start_date: day, end_date: day };
}

function vehicleCovers(row: VehicleAssignment, day: string) {
  return row.periods.some(period => weeklyVehicleIncludes(period, day));
}

function otherSites(rows: Staff[], sites: WeeklyProgramData['sites'], person: string, site: string) {
  return sites.filter(item => item.id !== site && rows.some(row => row.site_id === item.id && row.assignee_id === person))
    .map(item => item.name).join(', ');
}

function shortDay(day: string) {
  return formatDate(day, { weekday: 'short' }).replace(/\.$/, '');
}

function fullDay(day: string) {
  return formatDate(day, { weekday: 'long', day: 'numeric', month: 'long' });
}

function roleLabel(assignee: WeeklyProgramData['assignees'][number] | undefined) {
  return assigneeGroups.find(group => group.value === assignee?.group)?.singular;
}

export function WeeklyProgram({ identity, today, date, siteId = null }: {
  identity: Identity;
  today: string;
  date: string;
  siteId?: string | null;
}) {
  const router = useRouter();
  const headingId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const { weekStart, days, label } = weeklyProgramSelection(date, today);
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [notice, setNotice] = useState('');
  const [revision, setRevision] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [data, setData] = useState<WeeklyProgramData | null>(null);
  const [failure, setFailure] = useState<{ weekStart: string; message: string }>();
  const orgId = identity.org.id;
  const endpoint = '/api/programma?' + new URLSearchParams({ azienda: orgId });
  const query = endpoint + '&' + new URLSearchParams({ data: weekStart });
  const current = data?.weekStart === weekStart ? data : null;
  const loadError = failure?.weekStart === weekStart ? failure.message : '';

  useEffect(() => {
    const controller = new AbortController();
    let activeRequest = 0;
    async function load() {
      const requestId = ++activeRequest;
      try {
        const next = identity.demo ? readLocalWeeklyProgram(today, weekStart)
          : await request<WeeklyProgramData>(query, { signal: controller.signal });
        if (!controller.signal.aborted && requestId === activeRequest) {
          setData(next);
          setFailure(undefined);
        }
      } catch (error) {
        if (!controller.signal.aborted && requestId === activeRequest) setFailure({
          weekStart,
          message: navigator.onLine ?
            (error instanceof Error && !(error instanceof TypeError) ? error.message : 'Impossibile caricare il programma.') :
            'Connettiti a Internet per consultare il programma.',
        });
      } finally {
        if (!controller.signal.aborted && requestId === activeRequest) setRefreshing(false);
      }
    }
    function onReturn() {
      if (document.visibilityState === 'visible') void load();
    }
    function onStorage(event: StorageEvent) {
      if (demoKeys.includes(event.key)) onReturn();
    }
    void load();
    window.addEventListener('online', onReturn);
    document.addEventListener('visibilitychange', onReturn);
    if (identity.demo) window.addEventListener('storage', onStorage);
    return () => {
      controller.abort();
      window.removeEventListener('online', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
      window.removeEventListener('storage', onStorage);
    };
  }, [identity.demo, today, query, weekStart, revision]);

  function href(day: string, site = siteId) {
    const search = new URLSearchParams({ data: day });
    if (site) search.set('cantiere', site);
    return orgLink('/programma?' + search, identity);
  }

  function show(value: EditorState, source: HTMLElement) {
    trigger.current = source;
    setNotice('');
    setEditor(value);
  }

  function close(removed = false) {
    const day = editor?.day;
    setEditor(null);
    requestAnimationFrame(() => {
      const previous = trigger.current;
      if (!removed && previous?.isConnected && !previous.hasAttribute('disabled')) previous.focus();
      else if (removed && day) (document.getElementById('program-day-heading-' + day) ?? heading.current)?.focus();
      else heading.current?.focus();
    });
  }

  function refresh() {
    setRefreshing(true);
    setRevision(value => value + 1);
  }

  async function save(action: WeeklyProgramAction) {
    if (identity.demo) await writeLocalWeeklyProgram(today, action);
    else await request<{ ok: boolean }>(endpoint, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(action),
    });
    const removed = action.action.endsWith('_remove');
    refresh();
    setNotice(removed ? 'Assegnazione rimossa.' : 'Assegnazione salvata.');
    close(removed);
  }

  const previous = shiftCalendar({ view: 'settimana', date }, -1);
  const next = shiftCalendar({ view: 'settimana', date }, 1);
  const unknownSite = current && siteId && !current.sites.some(item => item.id === siteId);
  const canAdd = current?.sites.some(site => !siteId || site.id === siteId);
  const canEdit = !loadError && !refreshing;

  return <div className={styles.program} data-performance-ready={current ? 'programma' : undefined}>
    <header className="page-header">
      <div><h1 ref={heading} tabIndex={-1}>Programma</h1><p>Pianifica personale, squadre, attrezzature e veicoli nei cantieri, giorno per giorno.</p></div>
      {canAdd && !unknownSite &&
        <button type="button" className="button primary" aria-haspopup="dialog"
          disabled={!canEdit}
          onClick={event => show({ mode: 'add', day: date, siteId: siteId ?? '' }, event.currentTarget)}>
          <Plus size={18} aria-hidden="true"/> Nuova assegnazione
        </button>}
    </header>

    <section className={`panel ${styles.toolbar}`} aria-labelledby={headingId}>
      <div className={styles.week}>
        <h2 id={headingId}><CalendarDays size={18} aria-hidden="true"/> {label}</h2>
        <div className={styles.controls} role="group" aria-label="Navigazione del programma">
          {previous && <Link href={href(previous)} scroll={false} prefetch={false} className="icon-button" aria-label="Settimana precedente"><ChevronLeft size={20} aria-hidden="true"/></Link>}
          <Link href={href(today)} scroll={false} prefetch={false} className="button secondary">Oggi</Link>
          {next && <Link href={href(next)} scroll={false} prefetch={false} className="icon-button" aria-label="Settimana successiva"><ChevronRight size={20} aria-hidden="true"/></Link>}
          {current && <button type="button" className="icon-button" onClick={refresh} disabled={refreshing} aria-label="Aggiorna programma" title="Aggiorna programma">
            <RefreshCw size={17} aria-hidden="true"/>
          </button>}
        </div>
      </div>
      {current && <div className={styles.filter}>
        <label htmlFor={headingId + '-site'}>Filtra per cantiere</label>
        <select id={headingId + '-site'} key={siteId ?? 'all'} defaultValue={siteId ?? ''}
          onChange={event => router.push(href(date, event.target.value || null), { scroll: false })}>
          <option value="">Tutti i cantieri</option>
          {unknownSite && <option value={siteId}>Cantiere non disponibile</option>}
          {current.sites.map(item => <option key={item.id} value={item.id}>{item.name}{item.city ? ' · ' + item.city : ''}</option>)}
        </select>
      </div>}
    </section>

    {refreshing && current && <p className={styles.refreshing} role="status">Aggiornamento del programma…</p>}
    {loadError && <section className={`panel ${styles.message}`}>
      <p role="alert">{loadError}{current && ' La vista mostra le ultime assegnazioni caricate.'}</p>
      <button type="button" className="button secondary" onClick={refresh} disabled={refreshing}>Riprova</button>
    </section>}
    {!current ? !loadError && <p className={`panel ${styles.message}`} role="status">Caricamento del programma…</p>
      : unknownSite ? <section className="panel empty"><strong>Cantiere non disponibile</strong><Link href={href(date, null)} className="button secondary">Mostra tutti i cantieri</Link></section>
        : <>
          <nav className={styles.daySwitch} aria-label="Giorno del programma">
            {days.map(day => <Link key={day} href={href(day)} prefetch={false} scroll={false} aria-current={day === date ? 'date' : undefined} aria-label={fullDay(day)}>
              <span>{shortDay(day)}</span><strong>{Number(day.slice(8))}</strong>
            </Link>)}
          </nav>
          <div className={styles.grid}>
            {days.map(day => <ProgramDay key={day} day={day} today={today} selected={day === date} data={current}
              identity={identity} siteId={siteId} canAdd={Boolean(canAdd)} canEdit={canEdit} onEdit={show}/>)}
          </div>
        </>}
    {editor && current && days.includes(editor.day) &&
      <ProgramEditor key={editor.mode + editor.day + editor.siteId} editor={editor} identity={identity} data={current} onSave={save} onClose={close}
        onRefresh={refresh}/>}
    <StatusToast text={notice} onClose={() => setNotice('')}/>
  </div>;
}

function ProgramDay({ day, today, selected, data, identity, siteId, canAdd, canEdit, onEdit }: {
  day: string; today: string; selected: boolean; data: WeeklyProgramData; identity: Identity; siteId: string | null;
  canAdd: boolean; canEdit: boolean;
  onEdit: (editor: EditorState, source: HTMLElement) => void;
}) {
  const heading = 'program-day-heading-' + day;
  const staff = data.staff.filter(row => weeklyStaffCovers(row, day));
  const equipment = data.equipment.filter(row => row.work_date === day);
  const vehicles = data.vehicleAssignments.filter(row => vehicleCovers(row, day));
  const byPerson = new Map(data.assignees.map(entry => [entry.id, entry]));
  const byArticle = new Map(data.articles.map(entry => [entry.id, entry]));
  const byVehicle = new Map(data.vehicles.map(entry => [entry.id, entry]));
  const bookings = new Set([...staff, ...equipment, ...vehicles].map(row => row.site_id));
  const sites = data.sites.filter(site => siteId ? site.id === siteId && bookings.has(site.id) : bookings.has(site.id));
  const unlinkedVehicles = siteId ? [] : vehicles.filter(row => row.site_id === null);

  function vehicleRow(row: VehicleAssignment, roster: Set<string>) {
    const vehicle = byVehicle.get(row.vehicle_id);
    const name = vehicle?.title || 'Veicolo non disponibile';
    const label = row.assignee_id ? byPerson.get(row.assignee_id)?.title || 'Risorsa non disponibile' : 'Assegnato al cantiere';
    const canEditDay = isWeeklyVehicleDay(row.periods, day) && vehicle && isSelectableVehicle(vehicle);
    const period = row.periods.filter(period => weeklyVehicleIncludes(period, day)).map(describeVehiclePeriod).join(' · ');
    const content = <><Truck size={15} aria-hidden="true"/><span><strong>{name}</strong><small>{label}</small>
      {(row.periods.length > 1 || row.periods.some(period => period.start_date !== period.end_date || period.start_time)) && <small>{period}</small>}
      {row.site_id && row.assignee_id && !roster.has(row.assignee_id) && <span className={styles.conflict}>Da riassegnare</span>}
    </span></>;
    return <li key={row.id}>{canEditDay && row.site_id
      ? <button type="button" className={styles.resource} aria-haspopup="dialog" disabled={!canEdit}
          onClick={event => onEdit({ mode: 'vehicle', row, day, siteId: row.site_id! }, event.currentTarget)}>{content}</button>
      : <Link className={styles.resource} aria-label={`Apri assegnazione di ${name} in Magazzino`} prefetch={false}
          href={vehicleEditPath(row.id, identity)}>{content}</Link>}</li>;
  }

  return <section className={styles.day} data-selected={selected || undefined} data-today={day === today || undefined} aria-labelledby={heading}>
    <header className={styles.dayHeader}>
      <div><h3 id={heading} tabIndex={-1}><time dateTime={day}>{formatDate(day, { weekday: 'long' })}</time></h3>
        <small>{formatDate(day, { day: 'numeric', month: 'short' })}{day === today && ' · Oggi'}</small></div>
      {canAdd && <button type="button" className="icon-button" aria-haspopup="dialog" aria-label={`Aggiungi assegnazione per ${fullDay(day)}`} disabled={!canEdit}
        onClick={event => onEdit({ mode: 'add', day, siteId: siteId ?? '' }, event.currentTarget)}><Plus size={18} aria-hidden="true"/></button>}
    </header>
    {sites.length === 0 && unlinkedVehicles.length === 0 ? <p className={styles.empty}>Nessuna assegnazione.</p> :
      <ul className={styles.dayList}>
        {sites.map(site => {
          const siteStaff = staff.filter(row => row.site_id === site.id);
          const roster = new Set(siteStaff.map(row => row.assignee_id).filter(id => byPerson.has(id) && !byPerson.get(id)?.archived));
          return <li className={styles.site} key={site.id}>
            <header className={styles.siteHeader}><h4 className={styles.siteTitle}><Link prefetch={false}
              href={orgLink('/cantieri/' + site.id, identity)}>{site.name}</Link></h4></header>
            <ul className={styles.resources}>
              {siteStaff.map(row => {
                const person = byPerson.get(row.assignee_id);
                const name = person?.title || 'Risorsa non disponibile';
                const conflicts = otherSites(staff, data.sites, row.assignee_id, site.id);
                const content = <><Users size={15} aria-hidden="true"/><span><strong>{name}</strong><small>{roleLabel(person)}</small>
                  {conflicts && <span className={styles.conflict}>Anche in {conflicts}</span>}
                  {person?.archived && <small>Archiviata</small>}
                </span></>;
                return <li key={row.id}>{person && !person.archived
                  ? <button type="button" className={styles.resource} aria-haspopup="dialog" disabled={!canEdit}
                      onClick={event => onEdit({ mode: 'staff', row, day, siteId: site.id }, event.currentTarget)}>{content}</button>
                  : <div className={styles.resource}>{content}</div>}</li>;
              })}
              {equipment.filter(row => row.site_id === site.id).map(row => {
                const article = byArticle.get(row.article_id);
                const quantity = parseStockQuantity(row.quantity);
                const name = article?.title ?? 'Attrezzatura non disponibile';
                const available = article ? weeklyEquipmentAvailable(article, equipment, day) : 0n;
                return <li key={row.id}><button type="button" className={styles.resource} aria-haspopup="dialog" disabled={!canEdit}
                  onClick={event => onEdit({ mode: 'equipment', row, day, siteId: site.id }, event.currentTarget)}>
                  <Wrench size={15} aria-hidden="true"/><span><strong>{name}</strong>
                    <small>{quantity === null ? row.quantity : formatStockQuantity(quantity)} {article?.unit} · {byPerson.get(row.assignee_id)?.title || 'Risorsa non disponibile'}</small>
                    {!roster.has(row.assignee_id) && <span className={styles.conflict}>Da riassegnare</span>}
                    {article?.available === false && <small>Attrezzatura non disponibile</small>}
                    {available < 0n && <span className={styles.conflict}>Mancano {formatStockQuantity(-available)} {article?.unit}</span>}
                  </span>
                </button></li>;
              })}
              {vehicles.filter(row => row.site_id === site.id).map(row => vehicleRow(row, roster))}
              <li className={styles.siteAdd}><button type="button" className="button text-button" aria-haspopup="dialog" aria-label={`Aggiungi a ${site.name} per ${fullDay(day)}`} disabled={!canEdit}
                onClick={event => onEdit({ mode: 'add', day, siteId: site.id }, event.currentTarget)}><Plus size={15} aria-hidden="true"/> Aggiungi</button></li>
            </ul>
          </li>;
        })}
        {unlinkedVehicles.length > 0 && <li className={styles.site}>
          <header className={styles.siteHeader}><h4 className={styles.siteTitle}>Veicoli senza cantiere</h4></header>
          <ul className={styles.resources}>{unlinkedVehicles.map(row => vehicleRow(row, new Set()))}</ul>
        </li>}
      </ul>}
  </section>;
}

function vehicleEditPath(id: string, identity: Identity) {
  return orgLink('/gestione/assegnazioni-veicoli?' + new URLSearchParams({ assegnazione: id }), identity);
}

function ProgramEditor({ editor, identity, data, onSave, onClose, onRefresh }: {
  editor: EditorState; identity: Identity; data: WeeklyProgramData; onSave: (action: WeeklyProgramAction) => Promise<void>;
  onClose: () => void; onRefresh: () => void;
}) {
  const { day } = editor;
  const [type, setType] = useState<AssignmentType>(editor.mode === 'add' ? 'staff' : editor.mode);
  const [site, setSite] = useState(editor.siteId);
  const [people, setPeople] = useState<string[]>([]);
  const [person, setPerson] = useState(editor.mode === 'equipment' || editor.mode === 'vehicle' ? editor.row.assignee_id ?? '' : '');
  const [articleId, setArticleId] = useState(editor.mode === 'equipment' ? editor.row.article_id : '');
  const [vehicleId, setVehicleId] = useState(editor.mode === 'vehicle' ? editor.row.vehicle_id : '');
  const [quantity, setQuantity] = useState(editor.mode === 'equipment' ? editor.row.quantity : '1');
  const [confirm, setConfirm] = useState(editor.mode === 'staff');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [canRefresh, setCanRefresh] = useState(false);
  const stableId = useRef(editor.mode !== 'add' ? editor.row.id : '');
  const inFlight = useRef(false);
  const descriptionId = useId();
  const sites = data.sites;
  const canSaveAtSite = sites.some(item => item.id === site);
  const dayStaff = data.staff.filter(row => weeklyStaffCovers(row, day));
  const staffAtSite = new Set(dayStaff.filter(row => row.site_id === site).map(row => row.assignee_id));
  const assignees = data.assignees.filter(item => !item.archived);
  const unassigned = assignees.filter(item => !staffAtSite.has(item.id));
  const eligible = assignees.filter(item => staffAtSite.has(item.id));
  const article = data.articles.find(item => item.id === articleId && item.available !== false);
  const articles = data.articles.filter(item => item.available !== false);
  const available = article ? weeklyEquipmentAvailable(article, data.equipment, day, editor.mode === 'equipment' ? editor.row.id : undefined) : null;
  const amount = parseStockQuantity(quantity);
  const shortage = available !== null && amount !== null ? amount - available : 0n;
  const vehicleOptions = data.vehicles.filter(isSelectableVehicle).map(item => {
    const conflicts = data.vehicleAssignments.some(row => row.vehicle_id === item.id && row.id !== stableId.current && vehicleCovers(row, day));
    return { item, unavailable: overlapsVehicleMaintenance(item, [dayPeriod(day)]) ? 'In manutenzione' : conflicts ? 'Già assegnato' : '' };
  });
  const selectedVehicle = vehicleOptions.find(option => option.item.id === vehicleId);
  const personAtSite = eligible.some(item => item.id === person);
  const title = editor.mode === 'add' ? 'Nuova assegnazione' : editor.mode === 'staff' ? 'Rimuovi dal giorno' : confirm ? 'Conferma rimozione' : 'Modifica assegnazione';

  function changeSite(value: string) {
    setSite(value);
    setPerson('');
    setPeople([]);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    setCanRefresh(false);
    try {
      const work_date = day;
      let action: WeeklyProgramAction;
      if (confirm && editor.mode !== 'add') {
        const expected_updated_at = editor.row.updated_at;
        action = editor.mode === 'staff'
          ? { action: 'staff_remove', work_date, site_id: editor.siteId, assignee_id: editor.row.assignee_id, expected_updated_at }
          : editor.mode === 'equipment'
            ? { action: 'equipment_remove', id: editor.row.id, expected_updated_at }
            : { action: 'vehicle_remove', id: editor.row.id, work_date, expected_updated_at };
      } else if (type === 'staff') {
        if (!canSaveAtSite || !people.length) throw new Error('Seleziona un cantiere e almeno una persona o squadra.');
        action = { action: 'staff_batch', entries: people.map(assignee_id => ({
          action: 'staff_save', work_date, site_id: site, assignee_id,
          expected_updated_at: data.staff.find(row => row.site_id === site && row.assignee_id === assignee_id)?.updated_at ?? null,
        })) };
      } else {
        stableId.current ||= crypto.randomUUID();
        const id = stableId.current;
        const expected_updated_at = editor.mode === 'equipment' || editor.mode === 'vehicle' ? editor.row.updated_at : null;
        if (!canSaveAtSite) throw new Error('Seleziona il cantiere.');
        if (type === 'equipment') {
          if (!personAtSite || !article || amount === null || amount <= 0n)
            throw new Error('Seleziona una risorsa del cantiere e un’attrezzatura disponibile a catalogo, poi indica una quantità valida.');
          action = { action: 'equipment_save', id, work_date, site_id: site, assignee_id: person, article_id: articleId, quantity, expected_updated_at };
        } else {
          if (!selectedVehicle || selectedVehicle.unavailable || (person && !personAtSite))
            throw new Error('Seleziona un veicolo disponibile e il destinatario nel cantiere.');
          action = { action: 'vehicle_save', id, work_date, site_id: site, assignee_id: person || null, vehicle_id: vehicleId, expected_updated_at };
        }
      }
      await onSave(validateWeeklyProgramAction(action));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Salvataggio non riuscito. Riprova.');
      if ((failure instanceof ProgramRequestError && failure.status === 409) || identity.demo) setCanRefresh(true);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  let staffFields: ReactNode = null;
  if (type === 'staff' && site && editor.mode === 'add') {
    staffFields = unassigned.length ? <fieldset className={styles.staffOptions}>
      <legend>Persone e squadre</legend>
      {unassigned.map(item => {
        const otherNames = otherSites(dayStaff, sites, item.id, site);
        return <label key={item.id}><input type="checkbox" checked={people.includes(item.id)} disabled={people.length >= maxWeeklyStaffEntries && !people.includes(item.id)}
          onChange={event => setPeople(previous => event.target.checked ? [...previous, item.id] : previous.filter(id => id !== item.id))}/>
          <span>{item.title}<small>{roleLabel(item)}</small>{otherNames && <small>Già in {otherNames}</small>}</span>
        </label>;
      })}
    </fieldset> : <p className={styles.fieldHint}>{assignees.length
      ? 'Tutte le risorse attive sono già inserite per questo giorno in questo cantiere.'
      : <>Aggiungi prima una risorsa in <Link href={orgLink('/gestione/personale', identity)}>Personale e squadre</Link>.</>}</p>;
  }

  return <Drawer title={title} onClose={onClose} busy={busy}>
    <form className="editor-form" onSubmit={submit}>
      <fieldset disabled={busy} className="form-grid drawer-fields">
        <p className={styles.drawerContext}>{fullDay(day)}{confirm && site && ' · ' + (sites.find(item => item.id === site)?.name ?? '')}</p>
        {confirm ? <p id={descriptionId}>{editor.mode === 'staff'
          ? `Rimuovere ${data.assignees.find(item => item.id === editor.row.assignee_id)?.title || 'questa risorsa'} dal cantiere per questo giorno? Le eventuali attrezzature e i veicoli assegnati restano da riassegnare.`
          : 'Rimuovere questa assegnazione dal programma del giorno?'}</p> : <>
          {editor.mode === 'add' && <label>Tipo di assegnazione
            <select ref={focusOnDialogOpen} value={type} onChange={event => setType(event.target.value as AssignmentType)}>
              {Object.entries(typeLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>}
          <label>Cantiere <select value={site} required onChange={event => changeSite(event.target.value)} ref={editor.mode === 'add' ? undefined : focusOnDialogOpen}>
            <option value="">Seleziona cantiere</option>
            {sites.map(item =>
              <option value={item.id} key={item.id}>
                {item.name}{item.city ? ' · ' + item.city : ''}{item.status === 'closed' && ' · Chiuso'}
              </option>)}
          </select></label>
          {staffFields}
          {site && type !== 'staff' && <>
            <label>{type === 'vehicle' ? 'Destinatario' : 'Persona o squadra'} <select value={person} onChange={event => setPerson(event.target.value)} required={type === 'equipment'}>
              <option value="">{type === 'vehicle' ? 'Al cantiere' : 'Seleziona persona o squadra'}</option>
              {person && !personAtSite && <option value={person} disabled>{assignees.find(item => item.id === person)?.title || 'Risorsa precedente'} · Da riassegnare</option>}
              {eligible.map(item => <option key={item.id} value={item.id}>{item.title} · {roleLabel(item)}</option>)}
            </select></label>
            {type === 'equipment' && eligible.length === 0 && <p className={styles.fieldHint}>Aggiungi una persona o squadra al cantiere per questo giorno prima di assegnare un’attrezzatura.</p>}
            {type === 'equipment' ? <>
              <label>Attrezzatura <select value={articleId} onChange={event => setArticleId(event.target.value)} required>
                <option value="">Seleziona attrezzatura</option>
                {articleId && !article && <option value={articleId} disabled>Attrezzatura non disponibile</option>}
                {articles.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
              </select></label>
              <label>Quantità {article?.unit ? `(${article.unit})` : ''}<input value={quantity} inputMode="decimal" maxLength={13} required
                onChange={event => setQuantity(event.target.value)} aria-describedby={available === null ? undefined : descriptionId}/></label>
              {available !== null && <p className={shortage > 0n ? styles.conflict : styles.fieldHint} id={descriptionId} aria-live="polite">
                Disponibile per il giorno {formatStockQuantity(available < 0n ? 0n : available)} {article?.unit}.
                {shortage > 0n && ` Mancano ${formatStockQuantity(shortage)} ${article?.unit}.`}
              </p>}
              {articles.length === 0 && <Link className="button secondary" href={orgLink('/gestione/magazzino', identity)}>Apri Magazzino</Link>}
            </> : <>
              <label>Veicolo <select value={vehicleId} onChange={event => setVehicleId(event.target.value)} required>
                <option value="">Seleziona veicolo</option>
                {vehicleId && !selectedVehicle && <option value={vehicleId} disabled>Veicolo non disponibile</option>}
                {vehicleOptions.map(({ item, unavailable }) => <option value={item.id} key={item.id} disabled={Boolean(unavailable)}>
                  {item.title}{unavailable && ' · ' + unavailable}
                </option>)}
              </select></label>
              <p className={styles.fieldHint}>L’assegnazione da qui copre tutta la giornata.</p>
              <Link className="button secondary" prefetch={false}
                href={editor.mode === 'vehicle' ? vehicleEditPath(editor.row.id, identity) : orgLink('/gestione/assegnazioni-veicoli', identity)}>
                Gestisci orari e periodi in Magazzino
              </Link>
            </>}
          </>}
        </>}
        {error && <p className="form-error" role="alert">{error}</p>}
        {canRefresh && <button type="button" className="button secondary" onClick={() => { onClose(); onRefresh(); }}>Chiudi e aggiorna il programma</button>}
      </fieldset>
      <footer className={`drawer-footer ${styles.drawerFooter}`}>
        {(editor.mode === 'equipment' || editor.mode === 'vehicle') && !confirm && <button type="button" className={`button text-button ${styles.remove}`}
          disabled={busy} onClick={() => { setConfirm(true); setError(''); setCanRefresh(false); }}>Rimuovi</button>}
        <button type="button" className="button secondary" disabled={busy} onClick={confirm && editor.mode !== 'staff' ? () => {
          setConfirm(false); setError(''); setCanRefresh(false);
        } : onClose}>Annulla</button>
        <button type="submit" className={`button ${confirm ? styles.danger : 'primary'}`} disabled={busy ||
          (!confirm && (!canSaveAtSite || (type === 'staff' ? !people.length : type === 'equipment' ? !personAtSite || !article || !amount : !selectedVehicle || Boolean(selectedVehicle.unavailable) || Boolean(person && !personAtSite))))}>
          {busy ? 'Salvataggio…' : confirm ? 'Conferma rimozione' : 'Salva assegnazione'}
        </button>
      </footer>
    </form>
  </Drawer>;
}
