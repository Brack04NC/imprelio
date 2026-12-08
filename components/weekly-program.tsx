'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CalendarDays, ChevronLeft, ChevronRight, Pencil, Plus, RefreshCw, Truck, Users, Wrench, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { shiftCalendar } from '@/lib/calendar';
import { attendanceKey } from '@/lib/attendance-demo';
import { crewMembershipsKey } from '@/lib/crew-memberships-demo';
import { demoKey } from '@/lib/demo';
import { formatDate, type Identity } from '@/lib/domain';
import { formatStockQuantity, isVehicleArticle, parseStockQuantity } from '@/lib/operation-resources';
import { operationsKey } from '@/lib/operations-demo';
import { siteStaffAssignmentsKey } from '@/lib/site-staff-assignments-demo';
import { parseScheduleBlock, scheduleBlockFromStaffAvailability, ScheduleBlockError, type ScheduleBlock } from '@/lib/schedule-block';
import { parseScheduleConflict, ScheduleConflictError, type ScheduleConflictPayload } from '@/lib/schedule-conflicts';
import { parseStaffAvailabilityConflict, StaffAvailabilityError, type StaffAvailabilityConflict } from '@/lib/staff-availability';
import { demoTrashKey } from '@/lib/trash-storage';
import { assigneeGroups, describeVehiclePeriod, isSelectableVehicle, vehicleAssignmentsKey, type VehicleAssignment } from '@/lib/vehicle-assignments';
import { overlapsVehicleMaintenance, vehicleMaintenance } from '@/lib/vehicle-maintenance';
import { periodsOverlap, type VehiclePeriod } from '@/lib/vehicle-periods';
import {
  isWeeklyVehicleDay, maxWeeklyEquipmentItems, maxWeeklyStaffEntries, maxWeeklyTimeSlots, validateWeeklyProgramAction, weeklyDayPeriods, weeklyEquipmentAvailable, weeklyProgramSelection,
  weeklyStaffCovers, weeklyStaffPeriods, weeklyTimeSlots, weeklyVehicleIncludes, type WeeklyProgramAction, type WeeklyProgramData,
  type WeeklyProgramHours, type WeeklyProgramTimeSlot,
} from '@/lib/weekly-program';
import { readLocalWeeklyProgram, weeklyEquipmentKey, writeLocalWeeklyProgram } from '@/lib/weekly-program-demo';
import { Drawer, focusOnDialogOpen } from './editor';
import { StatusToast } from './feedback-toast';
import { orgLink } from './shell';
import { ScheduleBlockButtons, ScheduleBlockNotice } from './schedule-block-notice';
import { occupiedBookingBlock, scheduleAbsenceConfirmLabel, ScheduleConflictNotice } from './schedule-conflict-notice';
import scheduleStyles from './schedule-conflict-notice.module.css';
import { StaffAvailabilityActions } from './staff-availability-notice';
import styles from './weekly-program.module.css';

type Staff = WeeklyProgramData['staff'][number];
type Equipment = WeeklyProgramData['equipment'][number];
type ScheduledVehicle = WeeklyProgramData['vehicleAssignments'][number];
type TimeSlot = WeeklyProgramTimeSlot;
type DayTimes = WeeklyProgramHours;
type TimeDraft = TimeSlot & { key: string };
type AssignmentType = 'staff' | 'equipment' | 'vehicle';
type EditorState = { day: string; siteId: string } & (
  { mode: 'add' } | { mode: 'staff'; row: Staff } | { mode: 'equipment'; row: Equipment } | { mode: 'vehicle'; row: ScheduledVehicle }
);

const typeLabels: Record<AssignmentType, string> = { staff: 'Personale e squadre', equipment: 'Attrezzatura', vehicle: 'Veicolo' };
const demoKeys = [null, demoKey, operationsKey, siteStaffAssignmentsKey, weeklyEquipmentKey, demoTrashKey, vehicleAssignmentsKey,
  attendanceKey, crewMembershipsKey];
type EquipmentDraft = { id: string; articleId: string; quantity: string; assignee: string };
type BlockNotice = { block: ScheduleBlock; reason?: string; details?: string[]; absence?: StaffAvailabilityConflict };
const emptyStaffResources = { equipment: [] as EquipmentDraft[], vehicleId: '', vehicleAssignee: '' };

class ProgramRequestError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) {
    super(message);
  }
}

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: 'no-store', ...options });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    const absence = parseStaffAvailabilityConflict(result?.conflict);
    if (absence) throw new StaffAvailabilityError(absence);
    const block = parseScheduleBlock(result?.scheduleBlock);
    if (block) throw new ScheduleBlockError(block);
    const scheduleConflict = parseScheduleConflict(result?.scheduleConflict);
    if (scheduleConflict) throw new ScheduleConflictError(scheduleConflict);
    throw new ProgramRequestError(result?.error || 'Impossibile completare l’operazione. Riprova.', response.status, result?.code);
  }
  return result;
}

function vehicleCovers(row: VehicleAssignment, day: string) {
  return row.periods.some(period => weeklyVehicleIncludes(period, day));
}

function otherSites(rows: Staff[], sites: WeeklyProgramData['sites'], person: string, site: string, slots: readonly VehiclePeriod[]) {
  const overlaps = rows.filter(row => {
    if (row.site_id === site || row.assignee_id !== person) return false;
    return row.periods.some(period => slots.some(slot => periodsOverlap(period, slot)));
  });
  return sites.filter(item => overlaps.some(row => row.site_id === item.id))
    .map(item => item.name).join(', ');
}

function timeLines(periods: readonly DayTimes[]) {
  return periods.map((period, index) => <small key={period.start_time ?? index}>{timeLabel(period)}</small>);
}

function timeLabel(period: DayTimes | undefined) {
  return period?.start_time && period.end_time ? period.start_time + '–' + period.end_time : 'Giornata intera';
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

  function close(focusDay?: string) {
    setEditor(null);
    requestAnimationFrame(() => {
      const previous = trigger.current;
      const dayHeading = focusDay ? document.getElementById('program-day-heading-' + focusDay) : null;
      if (!focusDay && previous?.isConnected && !previous.hasAttribute('disabled')) previous.focus();
      else if (dayHeading?.getClientRects().length) dayHeading.focus();
      else heading.current?.focus();
    });
  }

  function refresh() {
    setRefreshing(true);
    setRevision(value => value + 1);
  }

  async function save(action: WeeklyProgramAction) {
    if (identity.demo) await writeLocalWeeklyProgram(today, action, identity.profile?.profile_alias || identity.name);
    else await request<{ ok: boolean }>(endpoint, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(action),
    });
    const removed = action.action.endsWith('_remove');
    const target = action.action === 'staff_batch' || action.action === 'staff_with_resources'
      ? action.entries[0] : 'work_date' in action ? action : null;
    let focusDay = removed ? editor?.day : undefined;
    if (!removed && target && 'site_id' in target) {
      const differentDay = target.work_date !== editor?.day;
      const differentSite = editor?.siteId && target.site_id !== editor.siteId;
      if (days.includes(target.work_date)) refresh();
      if (differentDay || (siteId && siteId !== target.site_id)) {
        router.push(href(target.work_date, siteId ? target.site_id : null), { scroll: false });
      }
      if (differentDay || differentSite ||
        (action.action === 'staff_edit' && action.assignee_id !== action.previous_assignee_id)) focusDay = target.work_date;
    } else refresh();
    setNotice(removed ? 'Assegnazione rimossa.' : 'Assegnazione salvata.');
    close(focusDay);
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
            {days.map(day => <Link key={day} href={href(day)} prefetch={false} scroll={false} aria-current={day === date ? 'date' : undefined}>
              <span>{shortDay(day)}</span>{' '}<strong>{Number(day.slice(8))}</strong>
              <span className="sr-only"> {formatDate(day, { month: 'long' })}</span>
            </Link>)}
          </nav>
          <div className={styles.grid}>
            {days.map(day => <ProgramDay key={day} day={day} today={today} selected={day === date} data={current}
              identity={identity} siteId={siteId} canAdd={Boolean(canAdd)} canEdit={canEdit} onEdit={show}/>)}
          </div>
        </>}
    {editor && current && days.includes(editor.day) &&
      <ProgramEditor key={editor.mode + editor.day + editor.siteId} editor={editor} identity={identity} today={today} data={current} onSave={save} onClose={close}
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

  function vehicleRow(row: ScheduledVehicle, roster: Set<string>) {
    const vehicle = byVehicle.get(row.vehicle_id);
    const name = vehicle?.title || 'Veicolo non disponibile';
    const label = row.assignee_id ? byPerson.get(row.assignee_id)?.title || 'Risorsa non disponibile' : 'Assegnato al cantiere';
    const canEditDay = isWeeklyVehicleDay(row.periods, day) && vehicle && isSelectableVehicle(vehicle);
    const periods = row.periods.filter(period => weeklyVehicleIncludes(period, day));
    const content = <><Truck size={15} aria-hidden="true"/><span><strong>{name}</strong><small>{label}</small>
      {isWeeklyVehicleDay(row.periods, day) ? timeLines(periods)
        : periods.map((period, index) => <small key={index}>{describeVehiclePeriod(period)}</small>)}
      {row.site_id && row.assignee_id && !roster.has(row.assignee_id) && <span className={styles.conflict}>Da riassegnare</span>}
    </span></>;
    return <li key={row.id}>{canEditDay && row.site_id
      ? <button type="button" className={styles.resource} aria-haspopup="dialog" disabled={!canEdit} title="Modifica assegnazione"
          onClick={event => onEdit({ mode: 'vehicle', row, day, siteId: row.site_id! }, event.currentTarget)}>{content}<Pencil className={styles.editIcon} aria-hidden="true"/></button>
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
                const periods = weeklyStaffPeriods(row, day);
                const conflicts = otherSites(staff, data.sites, row.assignee_id, site.id,
                  periods.map(period => ({ ...period, start_date: day, end_date: day })));
                const availability = data.staffAvailability?.find(entry => entry.assignment_id === row.id && entry.work_date === day);
                const content = <><Users size={15} aria-hidden="true"/><span><strong>{name}</strong><small>{roleLabel(person)}</small>{timeLines(periods)}
                  {(conflicts || availability?.parallel) && <span className={styles.conflict}>
                    {conflicts ? `Anche in ${conflicts}` : 'Personale impegnato anche in un altro cantiere'}
                  </span>}
                  {availability?.absent && <span className={styles.conflict}>Da rivedere · Personale non disponibile</span>}
                  {person?.archived && <small>Archiviata</small>}
                </span></>;
                return <li key={row.id}>{person && !person.archived
                  ? <button type="button" className={styles.resource} aria-haspopup="dialog" disabled={!canEdit} title="Modifica assegnazione"
                      onClick={event => onEdit({ mode: 'staff', row, day, siteId: site.id }, event.currentTarget)}>{content}<Pencil className={styles.editIcon} aria-hidden="true"/></button>
                  : <div className={styles.resource}>{content}</div>}</li>;
              })}
              {equipment.filter(row => row.site_id === site.id).map(row => {
                const article = byArticle.get(row.article_id);
                const quantity = parseStockQuantity(row.quantity);
                const name = article?.title ?? 'Attrezzatura non disponibile';
                const available = article ? weeklyEquipmentAvailable(article, equipment, day, undefined, row) : 0n;
                return <li key={row.id}><button type="button" className={styles.resource} aria-haspopup="dialog" disabled={!canEdit} title="Modifica assegnazione"
                  onClick={event => onEdit({ mode: 'equipment', row, day, siteId: site.id }, event.currentTarget)}>
                  <Wrench size={15} aria-hidden="true"/><span><strong>{name}</strong>
                    <small>{quantity === null ? row.quantity : formatStockQuantity(quantity)} {article?.unit} · {byPerson.get(row.assignee_id)?.title || 'Risorsa non disponibile'}</small>
                    {timeLines(weeklyTimeSlots(row).length ? weeklyTimeSlots(row) : [row])}
                    {!roster.has(row.assignee_id) && <span className={styles.conflict}>Da riassegnare</span>}
                    {article?.available === false && <small>Attrezzatura non disponibile</small>}
                    {available < 0n && <span className={styles.conflict}>Mancano {formatStockQuantity(-available)} {article?.unit}</span>}
                  </span><Pencil className={styles.editIcon} aria-hidden="true"/>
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

function vehicleConflictDescription(row: ScheduledVehicle, periods: readonly VehiclePeriod[], data: WeeklyProgramData) {
  const person = data.assignees.find(item => item.id === row.assignee_id)?.title;
  const site = data.sites.find(item => item.id === row.site_id)?.name;
  return [
    person && 'Assegnato a ' + person,
    site && 'Cantiere ' + site,
    row.booked_by && 'Prenotato da ' + row.booked_by,
    ...periods.map(describeVehiclePeriod),
  ].filter(Boolean).join(' · ');
}

function ProgramEditor({ editor, identity, today, data, onSave, onClose, onRefresh }: {
  editor: EditorState; identity: Identity; today: string; data: WeeklyProgramData; onSave: (action: WeeklyProgramAction) => Promise<void>;
  onClose: () => void; onRefresh: () => void;
}) {
  const router = useRouter();
  const initialSlots = editor.mode === 'staff' ? weeklyStaffPeriods(editor.row, editor.day)
    : editor.mode === 'equipment' ? weeklyTimeSlots(editor.row) : editor.mode === 'vehicle' ? editor.row.periods : [];
  const initialType = editor.mode === 'add' ? 'staff' : editor.mode;
  const initialPerson = editor.mode === 'add' ? '' : editor.row.assignee_id ?? '';
  const initialArticle = editor.mode === 'equipment' ? editor.row.article_id : '';
  const initialVehicle = editor.mode === 'vehicle' ? editor.row.vehicle_id : '';
  const initialQuantity = editor.mode === 'equipment' ? editor.row.quantity : '1';
  const [type, setType] = useState<AssignmentType>(initialType);
  const [site, setSite] = useState(editor.siteId);
  const [day, setDay] = useState(editor.day);
  const [timeRows, setTimeRows] = useState<TimeDraft[]>(() => {
    const slots: DayTimes[] = initialSlots.length ? initialSlots : [{}];
    return slots.map((slot, index) => ({ key: String(index), start_time: slot.start_time ?? '', end_time: slot.end_time ?? '' }));
  });
  const nextTimeKey = useRef(timeRows.length);
  const timeToFocus = useRef<string | null>(null);
  const equipmentToFocus = useRef<string | null>(null);
  const [people, setPeople] = useState<string[]>([]);
  const [staffResources, setStaffResources] = useState(emptyStaffResources);
  const staffVehicleId = useRef('');
  const [person, setPerson] = useState(initialPerson);
  const [articleId, setArticleId] = useState(initialArticle);
  const [vehicleId, setVehicleId] = useState(initialVehicle);
  const [quantity, setQuantity] = useState(initialQuantity);
  const [confirm, setConfirm] = useState(false);
  const [discard, setDiscard] = useState<{ proceed: () => void } | null>(null);
  const lastField = useRef<HTMLElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [blocking, setBlocking] = useState<BlockNotice | null>(null);
  const [scheduleConfirmation, setScheduleConfirmation] = useState<{ action: WeeklyProgramAction; conflict: ScheduleConflictPayload } | null>(null);
  const [canRefresh, setCanRefresh] = useState(false);
  const [otherWeek, setOtherWeek] = useState<WeeklyProgramData | null>(null);
  const [weekFailure, setWeekFailure] = useState<{ weekStart: string; message: string } | null>(null);
  const [lookupRevision, setLookupRevision] = useState(0);
  const stableId = useRef(editor.mode !== 'add' ? editor.row.id : '');
  const inFlight = useRef(false);
  const descriptionId = useId();
  const hoursHintId = useId();
  const selectedWeek = weeklyProgramSelection(day, today);
  const validDay = selectedWeek.date === day;
  const lookupWeek = validDay && selectedWeek.weekStart !== data.weekStart ? selectedWeek.weekStart : null;
  const orgId = identity.org.id;
  const current = !lookupWeek ? data : otherWeek?.weekStart === lookupWeek ? otherWeek : null;
  const lookupError = lookupWeek && weekFailure?.weekStart === lookupWeek ? weekFailure.message : '';
  const lookingUp = Boolean(lookupWeek && !current && !lookupError);

  useEffect(() => {
    if (!lookupWeek) return;
    const weekStart = lookupWeek;
    const controller = new AbortController();
    async function loadTargetWeek() {
      try {
        const query = '/api/programma?' + new URLSearchParams({ azienda: orgId, data: weekStart });
        const next = identity.demo ? readLocalWeeklyProgram(today, weekStart)
          : await request<WeeklyProgramData>(query, { signal: controller.signal });
        if (!controller.signal.aborted) {
          setOtherWeek(next);
          setWeekFailure(null);
        }
      } catch (error) {
        if (!controller.signal.aborted) setWeekFailure({
          weekStart,
          message: error instanceof ProgramRequestError ? error.message : 'Impossibile caricare le assegnazioni di questa settimana.',
        });
      }
    }
    void loadTargetWeek();
    return () => controller.abort();
  }, [identity.demo, lookupWeek, lookupRevision, orgId, today]);

  const sites = current?.sites ?? data.sites;
  const canSaveAtSite = sites.some(item => item.id === site);
  const enteredTimes = timeRows.filter(row => row.start_time || row.end_time);
  const sortedTimes = [...enteredTimes].sort((a, b) => a.start_time.localeCompare(b.start_time));
  const validPairs = enteredTimes.every(row => row.start_time && row.end_time && row.start_time < row.end_time);
  const overlappingTimes = validPairs && sortedTimes.some((row, index) => index > 0 && sortedTimes[index - 1].end_time > row.start_time);
  const validHours = validPairs && !overlappingTimes;
  const times = { start_time: null, end_time: null, time_slots: sortedTimes.map(({ start_time, end_time }) => ({ start_time, end_time })) };
  const slots = validHours ? weeklyDayPeriods(day, times) : [];
  const onlySlot = slots.length === 1 ? slots[0] : undefined;
  const timing = { work_date: day, start_time: onlySlot?.start_time, end_time: onlySlot?.end_time };
  const lastTime = timeRows[timeRows.length - 1];
  const canAddTime = timeRows.length < maxWeeklyTimeSlots && validHours && Boolean(lastTime.start_time && lastTime.end_time);
  const dayStaff = current?.staff.filter(row => weeklyStaffCovers(row, day)) ?? [];
  const staffAtSite = new Set(dayStaff.filter(row => row.site_id === site).map(row => row.assignee_id));
  const assignees = current?.assignees.filter(item => !item.archived) ?? [];
  const eligible = assignees.filter(item => staffAtSite.has(item.id));
  const staffOptions = assignees.filter(item => !staffAtSite.has(item.id) || (
    editor.mode === 'staff' && editor.day === day && editor.siteId === site && editor.row.assignee_id === item.id));
  const addingStaff = editor.mode === 'add' && type === 'staff';
  const staffRecipients = addingStaff ? staffOptions.filter(item => people.includes(item.id)) : [];
  const staffPicked = editor.mode === 'staff' ? staffOptions.some(item => item.id === person)
    : people.length > 0 && staffRecipients.length === people.length;
  const showStaffResources = addingStaff && staffPicked && Boolean(site && current && validDay);
  const onlyStaffRecipient = staffRecipients.length === 1 ? staffRecipients[0] : null;
  const vehicleAssignee = onlyStaffRecipient?.id ?? staffResources.vehicleAssignee;
  const selectedVehicleId = addingStaff ? staffResources.vehicleId : vehicleId;
  const addVehicleStaff = eligible.length === 0;
  const vehiclePeople = addVehicleStaff ? assignees : eligible;
  const vehiclePerson = eligible.length === 1 ? eligible[0].id : person;
  const articles = current?.articles ?? [];
  const article = articles.find(item => item.id === articleId);
  const available = current && article && validHours
    ? weeklyEquipmentAvailable(article, current.equipment, day, editor.mode === 'equipment' ? editor.row.id : undefined, times)
    : null;
  const amount = parseStockQuantity(quantity);
  const shortage = available !== null && amount !== null ? amount - available : 0n;
  const vehicleOptions = (type === 'vehicle' || showStaffResources) && current ? current.vehicles.filter(item =>
    isVehicleArticle(item) && (!item.archived || item.id === selectedVehicleId)).map(item => {
    const conflicts = validHours ? current.vehicleAssignments.flatMap(row => {
      if (row.vehicle_id !== item.id || row.id === stableId.current) return [];
      const periods = row.periods.filter(period => slots.some(slot => periodsOverlap(period, slot)));
      return periods.length ? [vehicleConflictDescription(row, periods, current)] : [];
    }) : [];
    const inMaintenance = validHours && overlapsVehicleMaintenance(item, slots);
    const reason = inMaintenance ? 'In manutenzione' : conflicts.length > 0 ? 'Già assegnato' : !isSelectableVehicle(item) ? 'Non disponibile' : '';
    return { item, conflicts, inMaintenance, reason };
  }) : [];
  const blockedVehicles = vehicleOptions.filter(option => option.reason);
  const selectedVehicle = vehicleOptions.find(option => option.item.id === selectedVehicleId);
  const vehicleWarnings = validHours && blockedVehicles.length > 0 && <ul className={styles.vehicleConflicts}
    aria-label="Veicoli non disponibili" aria-live="polite">
    {blockedVehicles.map(({ item, conflicts, reason }) => <li key={item.id}>
      <strong>{item.title}</strong>
      {reason !== 'Già assegnato' && <p>{reason}</p>}
      {conflicts.map((reason, index) => <p key={index}>Già assegnato · {reason}</p>)}
    </li>)}
  </ul>;
  const personAtSite = eligible.some(item => item.id === person);
  const validQuantity = amount !== null && amount > 0n;
  const equipmentRows = staffResources.equipment.map(row => ({ ...row,
    recipient: onlyStaffRecipient?.id ?? row.assignee,
    article: articles.find(item => item.id === row.articleId), amount: parseStockQuantity(row.quantity),
  }));
  const equipmentLinks = equipmentRows.map(row => `${row.articleId}:${row.recipient}`);
  const duplicateEquipment = equipmentRows.some((row, index) => row.articleId && row.recipient
    && equipmentLinks.indexOf(equipmentLinks[index]) !== index);
  const plannedAmounts = new Map<string, bigint>();
  for (const row of equipmentRows) {
    if (row.article && row.amount) plannedAmounts.set(row.articleId, (plannedAmounts.get(row.articleId) ?? 0n) + row.amount);
  }
  const staffResourcesReady = !duplicateEquipment && equipmentRows.every(row => row.article && row.amount !== null && row.amount > 0n
    && staffRecipients.some(item => item.id === row.recipient)) &&
    (!staffResources.vehicleId || staffRecipients.some(item => item.id === vehicleAssignee));
  const vehiclePicked = Boolean(selectedVehicleId && vehiclePeople.some(item => item.id === vehiclePerson));
  const ready = Boolean(current && !lookupError && validDay && validHours && canSaveAtSite && (
    type === 'staff' ? staffPicked && staffResourcesReady : type === 'equipment' ? personAtSite && article && validQuantity : vehiclePicked));
  const title = blocking ? 'Attenzione' : scheduleConfirmation ? 'Verifica assenza parziale' : confirm ? 'Conferma rimozione' : editor.mode === 'add' ? 'Nuova assegnazione' : 'Modifica assegnazione';

  useEffect(() => {
    if (timeToFocus.current) document.getElementById(timeToFocus.current)?.focus();
    timeToFocus.current = null;
  }, [timeRows]);

  useEffect(() => {
    if (equipmentToFocus.current) document.getElementById(equipmentToFocus.current)?.focus();
    equipmentToFocus.current = null;
  }, [staffResources.equipment]);

  function updateTime(key: string, field: keyof TimeSlot, value: string) {
    setTimeRows(rows => rows.map(row => row.key === key ? { ...row, [field]: value } : row));
    setError('');
  }

  function addTime() {
    const key = String(nextTimeKey.current++);
    timeToFocus.current = hoursHintId + '-start-' + key;
    setTimeRows(rows => [...rows, { key, start_time: '', end_time: '' }]);
    setError('');
  }

  function removeTime(key: string) {
    const position = timeRows.findIndex(row => row.key === key);
    const rows = timeRows.filter(row => row.key !== key);
    timeToFocus.current = hoursHintId + '-start-' + rows[Math.min(position, rows.length - 1)].key;
    setTimeRows(rows);
    setError('');
  }

  function clearStaffSelection() {
    setPeople([]);
    setStaffResources(emptyStaffResources);
    staffVehicleId.current = '';
  }

  function changeStaffSelection(id: string, checked: boolean) {
    const next = checked ? [...people, id] : people.filter(item => item !== id);
    if (!next.length) clearStaffSelection();
    else {
      setPeople(next);
      if (!checked) setStaffResources(previous => ({
        ...previous,
        equipment: previous.equipment.map(row => row.assignee === id ? { ...row, assignee: '' } : row),
        vehicleAssignee: previous.vehicleAssignee === id ? '' : previous.vehicleAssignee,
      }));
    }
    setError('');
  }

  function updateStaffResources(update: Partial<typeof emptyStaffResources>) {
    setStaffResources(previous => ({ ...previous, ...update }));
    setError('');
  }

  function updateEquipment(id: string, change: Partial<EquipmentDraft>) {
    updateStaffResources({ equipment: staffResources.equipment.map(row => row.id === id ? { ...row, ...change } : row) });
  }

  function addEquipment() {
    const id = crypto.randomUUID();
    equipmentToFocus.current = descriptionId + '-equipment-' + id;
    updateStaffResources({ equipment: [...staffResources.equipment,
      { id, articleId: '', quantity: '1', assignee: onlyStaffRecipient?.id ?? '' }] });
  }

  function removeEquipment(id: string, index: number) {
    const equipment = staffResources.equipment.filter(item => item.id !== id);
    const next = equipment[Math.min(index, equipment.length - 1)];
    equipmentToFocus.current = descriptionId + (next ? '-equipment-' + next.id : '-add-equipment');
    updateStaffResources({ equipment });
  }

  function changeSite(value: string) {
    setSite(value);
    if (editor.mode !== 'staff') setPerson('');
    clearStaffSelection();
    setError('');
  }

  function changeDay(value: string) {
    if (weeklyProgramSelection(value, today).weekStart !== selectedWeek.weekStart) {
      setOtherWeek(null);
      setWeekFailure(null);
    }
    setDay(value);
    clearStaffSelection();
    setError('');
  }

  function prepareAction() {
    let action: WeeklyProgramAction;
    if (confirm && editor.mode !== 'add') {
      const expected_updated_at = editor.row.updated_at;
      action = editor.mode === 'staff' ? {
        action: 'staff_remove', work_date: editor.day, site_id: editor.siteId, assignee_id: editor.row.assignee_id, expected_updated_at,
      } : editor.mode === 'equipment'
        ? { action: 'equipment_remove', id: editor.row.id, expected_updated_at }
        : { action: 'vehicle_remove', id: editor.row.id, work_date: editor.day, expected_updated_at };
    } else {
      if (!ready || !current) throw new Error('Controlla cantiere, data e risorsa prima di salvare.');
      const schedule = { work_date: day, site_id: site, ...times };
      if (editor.mode === 'staff') {
        action = { action: 'staff_edit', ...schedule, assignee_id: person,
          previous_site_id: editor.siteId, previous_assignee_id: editor.row.assignee_id, previous_work_date: editor.day,
          expected_updated_at: editor.row.updated_at };
      } else if (type === 'staff') {
        const entries = people.map(assignee_id => ({
          action: 'staff_save' as const, ...schedule, assignee_id,
          expected_updated_at: current.staff.find(row => row.site_id === site && row.assignee_id === assignee_id)?.updated_at ?? null,
        }));
        const equipment = equipmentRows.map(row => ({ id: row.id, assignee_id: row.recipient,
          article_id: row.articleId, quantity: row.quantity }));
        const vehicle = staffResources.vehicleId ? {
          id: staffVehicleId.current ||= crypto.randomUUID(), assignee_id: vehicleAssignee, vehicle_id: staffResources.vehicleId,
        } : undefined;
        action = equipment.length || vehicle ? { action: 'staff_with_resources', entries, vehicle,
          ...(equipment.length > 1 ? { equipment_items: equipment } : { equipment: equipment[0] }) }
          : { action: 'staff_batch', entries };
      } else {
        stableId.current ||= crypto.randomUUID();
        const id = stableId.current;
        const expected_updated_at = editor.mode === 'equipment' || editor.mode === 'vehicle' ? editor.row.updated_at : null;
        action = type === 'equipment'
          ? { action: 'equipment_save', ...schedule, id, assignee_id: person, article_id: articleId, quantity, expected_updated_at }
          : { action: 'vehicle_save', ...schedule, id, assignee_id: vehiclePerson, vehicle_id: vehicleId,
            expected_updated_at, add_staff: addVehicleStaff, ...(editor.mode === 'vehicle' ? { previous_work_date: editor.day } : {}) };
      }
    }
    return validateWeeklyProgramAction(action);
  }

  function localBlock(): BlockNotice | null {
    if (selectedVehicleId && (type === 'vehicle' || showStaffResources) && (!selectedVehicle || selectedVehicle.reason)) {
      const maintenance = selectedVehicle?.inMaintenance ? vehicleMaintenance(selectedVehicle.item) : null;
      return {
        block: { ...timing, resource_name: selectedVehicle?.item.title ?? 'Veicolo selezionato', resource_kind: 'vehicle',
          reason: maintenance ? 'maintenance' : selectedVehicle?.conflicts.length ? 'occupied' : 'unavailable',
          maintenance_from: maintenance?.start_date, maintenance_to: maintenance?.end_date },
        reason: selectedVehicle?.reason, details: selectedVehicle?.conflicts,
      };
    }
    const inactiveArticle = type === 'equipment' ? article : equipmentRows.find(row => row.article?.available === false)?.article;
    if (inactiveArticle?.available === false) return {
      block: { ...timing, resource_name: inactiveArticle.title, resource_kind: 'equipment', reason: 'unavailable' },
    };
    return null;
  }

  function returnToEdit() {
    setBlocking(null);
    setScheduleConfirmation(null);
    setError('');
    requestAnimationFrame(() => {
      const target = blocking?.block.resource_kind === 'vehicle' ? `${descriptionId}-vehicle` : `${hoursHintId}-start-${timeRows[0].key}`;
      document.getElementById(target)?.focus();
    });
  }

  function hasDraftChanges() {
    const changedTimes = timeRows.length !== Math.max(1, initialSlots.length) || timeRows.some((row, index) =>
      row.start_time !== (initialSlots[index]?.start_time ?? '') || row.end_time !== (initialSlots[index]?.end_time ?? ''));
    return changedTimes || type !== initialType || site !== editor.siteId || day !== editor.day || person !== initialPerson ||
      articleId !== initialArticle || vehicleId !== initialVehicle || quantity !== initialQuantity ||
      people.length > 0 || staffResources.equipment.length > 0 || Boolean(staffResources.vehicleId);
  }

  function requestDiscard(proceed: () => void = onClose) {
    if (inFlight.current) return;
    if (hasDraftChanges()) setDiscard({ proceed });
    else proceed();
  }

  function resumeDraft() {
    setDiscard(null);
    requestAnimationFrame(() => { if (lastField.current?.isConnected) lastField.current.focus(); });
  }

  function cancelRemoval() {
    setConfirm(false);
    setError('');
    setCanRefresh(false);
    requestAnimationFrame(() => { if (lastField.current?.isConnected) lastField.current.focus(); });
  }

  function guardNavigation(event: { preventDefault: () => void }, href: string) {
    if (!inFlight.current && !hasDraftChanges()) return;
    event.preventDefault();
    requestDiscard(() => { onClose(); router.push(href); });
  }

  async function save(confirmed?: { action: WeeklyProgramAction; conflict: ScheduleConflictPayload }) {
    if (inFlight.current || blocking) return;
    const knownBlock = !confirm && !confirmed ? localBlock() : null;
    if (knownBlock) {
      setError('');
      setCanRefresh(false);
      setBlocking(knownBlock);
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setError('');
    setCanRefresh(false);
    let action: WeeklyProgramAction | undefined;
    try {
      action = confirmed?.action ?? prepareAction();
      await onSave(confirmed ? validateWeeklyProgramAction({ ...action, confirm_conflicts: confirmed.conflict.token }) : action);
    } catch (failure) {
      if (action && failure instanceof ScheduleConflictError) {
        const occupied = occupiedBookingBlock(failure.conflict);
        if (occupied) {
          setScheduleConfirmation(null);
          setBlocking({ block: occupied });
        } else setScheduleConfirmation({ action, conflict: failure.conflict });
        return;
      }
      setScheduleConfirmation(null);
      if (failure instanceof ScheduleBlockError || failure instanceof StaffAvailabilityError) {
        setBlocking(failure instanceof StaffAvailabilityError ? { block: scheduleBlockFromStaffAvailability(failure.conflict), absence: failure.conflict }
          : { block: failure.block });
        return;
      }
      if (failure instanceof ProgramRequestError && failure.code === 'schedule_conflict' && selectedVehicleId && selectedVehicle) {
        setBlocking({ block: { ...timing, resource_name: selectedVehicle.item.title, resource_kind: 'vehicle', reason: 'occupied' },
          details: [failure.message] });
        return;
      }
      setError(failure instanceof Error ? failure.message : 'Salvataggio non riuscito. Riprova.');
      if ((failure instanceof ProgramRequestError && failure.status === 409) || identity.demo) setCanRefresh(true);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!scheduleConfirmation && !blocking) void save();
  }

  const personnelHref = orgLink('/gestione/personale', identity);
  const warehouseHref = orgLink('/gestione/magazzino', identity);
  const vehiclesHref = editor.mode === 'vehicle' ? vehicleEditPath(editor.row.id, identity)
    : orgLink('/gestione/assegnazioni-veicoli', identity);
  let staffFields: ReactNode = null;
  if (type === 'staff' && site && current && validDay) {
    if (editor.mode === 'staff') {
      staffFields = <label>Persona o squadra
      <select value={person} onChange={event => { setPerson(event.target.value); setError(''); }} required>
          <option value="">Seleziona persona o squadra</option>
          {person && !staffOptions.some(item => item.id === person) && <option value={person} disabled>Risorsa già assegnata al cantiere</option>}
          {staffOptions.map(item => <option key={item.id} value={item.id}>{item.title} · {roleLabel(item)}</option>)}
        </select>
      </label>;
    } else {
      staffFields = staffOptions.length ? <fieldset className={styles.staffOptions}>
        <legend>Persone e squadre</legend>
        {staffOptions.map(item => {
          const otherNames = otherSites(dayStaff, sites, item.id, site, slots);
          return <label key={item.id}><input type="checkbox" checked={people.includes(item.id)} disabled={people.length >= maxWeeklyStaffEntries && !people.includes(item.id)}
            onChange={event => changeStaffSelection(item.id, event.target.checked)}/>
            <span>{item.title}<small>{roleLabel(item)}</small>{otherNames && <small>Già in {otherNames}</small>}</span>
          </label>;
        })}
      </fieldset> : <p className={styles.fieldHint}>{assignees.length
        ? 'Tutte le risorse attive sono già inserite per questo giorno in questo cantiere.'
        : <>Aggiungi prima una risorsa in <Link href={personnelHref} onNavigate={event => guardNavigation(event, personnelHref)}>Personale e squadre</Link>.</>}</p>;
    }
  }

  const equipmentFields = <>
    <label>Attrezzatura <select value={articleId} required onChange={event => setArticleId(event.target.value)}>
      <option value="">Seleziona attrezzatura</option>
      {articleId && !article && <option value={articleId} disabled>Attrezzatura non disponibile</option>}
      {articles.map(item => <option key={item.id} value={item.id}>{item.title}{item.available === false && ' · Non disponibile'}</option>)}
    </select></label>
    <label>Quantità {article?.unit ? `(${article.unit})` : ''}<input value={quantity}
      inputMode="decimal" maxLength={13} required onChange={event => setQuantity(event.target.value)}
      aria-describedby={available === null ? undefined : descriptionId}/></label>
    {available !== null && <p className={shortage > 0n ? styles.conflict : styles.fieldHint} id={descriptionId} aria-live="polite">
      {enteredTimes.length ? 'Disponibilità nelle fasce' : 'Disponibilità per il giorno'} {formatStockQuantity(available < 0n ? 0n : available)} {article?.unit}.
      {shortage > 0n && ` Mancano ${formatStockQuantity(shortage)} ${article?.unit}.`}
    </p>}
    {articles.length === 0 && <Link className="button secondary" href={warehouseHref}
      onNavigate={event => guardNavigation(event, warehouseHref)}>Apri Magazzino</Link>}
  </>;

  const staffEquipmentFields = <>
    {equipmentRows.map((row, index) => {
      const availableStock = current && row.article && validHours ? weeklyEquipmentAvailable(row.article, current.equipment, day, undefined, times) : null;
      const missing = availableStock === null ? 0n : (plannedAmounts.get(row.articleId) ?? 0n) - availableStock;
      const note = descriptionId + '-' + row.id;
      const field = descriptionId + '-equipment-' + row.id;
      return <div key={row.id} className={styles.equipmentRow} role="group" aria-labelledby={field + '-label'}>
        <div className={styles.equipmentRowTop}>
          <label><span id={field + '-label'}>Attrezzatura {equipmentRows.length > 1 && index + 1}</span><select id={field} value={row.articleId} required
            onChange={event => updateEquipment(row.id, { articleId: event.target.value })}>
            <option value="">Seleziona attrezzatura</option>
            {row.articleId && !row.article && <option value={row.articleId} disabled>Attrezzatura non disponibile</option>}
            {articles.map(item => <option key={item.id} value={item.id}>{item.title}{item.available === false && ' · Non disponibile'}</option>)}
          </select></label>
          <button type="button" className="icon-button" aria-label={`Rimuovi ${row.article?.title ?? 'attrezzatura'} dalla riga ${index + 1}`}
            onClick={() => removeEquipment(row.id, index)}>
            <X size={17} aria-hidden="true"/>
          </button>
        </div>
        <label>Quantità {row.article?.unit ? `(${row.article.unit})` : ''}<input value={row.quantity} inputMode="decimal" maxLength={13} required
          onChange={event => updateEquipment(row.id, { quantity: event.target.value })}
          aria-describedby={availableStock === null ? undefined : note}/></label>
        {!onlyStaffRecipient && staffRecipientField('Destinatario attrezzatura', row.recipient, value => updateEquipment(row.id, { assignee: value }))}
        {availableStock !== null && <p className={missing > 0n ? styles.conflict : styles.fieldHint} id={note} aria-live="polite">
          {enteredTimes.length ? 'Disponibilità nelle fasce' : 'Disponibilità per il giorno'} {formatStockQuantity(availableStock < 0n ? 0n : availableStock)} {row.article?.unit}.
          {missing > 0n && ` Mancano ${formatStockQuantity(missing)} ${row.article?.unit} per le quantità richieste.`}
        </p>}
        {row.articleId && (row.amount === null || row.amount <= 0n) && <p className={styles.conflict} role="status">
          Inserisci una quantità positiva con al massimo tre decimali.
        </p>}
      </div>;
    })}
    {duplicateEquipment && <p className={styles.conflict} role="status">Per lo stesso destinatario somma le quantità in una sola riga per attrezzatura.</p>}
    {articles.length > 0 && equipmentRows.length < maxWeeklyEquipmentItems && <button id={descriptionId + '-add-equipment'}
      type="button" className={`button secondary ${styles.addTime}`} onClick={addEquipment}>
      <Plus size={16} aria-hidden="true"/> Aggiungi attrezzatura
    </button>}
  </>;

  const vehicleFields = <>
    <label>Veicolo <select id={`${descriptionId}-vehicle`} value={selectedVehicleId} required={!addingStaff} disabled={!validHours} onChange={event => {
      if (addingStaff) updateStaffResources({ vehicleId: event.target.value });
      else setVehicleId(event.target.value);
    }}>
      <option value="">{addingStaff ? 'Nessun veicolo' : 'Seleziona veicolo'}</option>
      {selectedVehicleId && !selectedVehicle && <option value={selectedVehicleId} disabled>Veicolo non disponibile</option>}
      {vehicleOptions.map(({ item, reason }) => <option value={item.id} key={item.id}>
        {item.title}{reason && ` · ${reason}`}
      </option>)}
    </select></label>
    {!addingStaff && vehicleOptions.length === 0 && <p className={styles.fieldHint}>Aggiungi o riattiva un veicolo in Magazzino per assegnarlo.</p>}
    {vehicleWarnings && (addingStaff || blockedVehicles.length > 4
      ? <details className={styles.vehicleConflictPanel} open={Boolean(selectedVehicle?.reason) || undefined}>
          <summary>{blockedVehicles.length === 1 ? '1 veicolo non disponibile' : `${blockedVehicles.length} veicoli non disponibili`}</summary>
          {vehicleWarnings}
        </details>
      : vehicleWarnings)}
  </>;

  function staffRecipientField(label: string, value: string, onChange: (value: string) => void) {
    return <label>{label} <select value={value} onChange={event => onChange(event.target.value)} required>
      <option value="">Seleziona persona o squadra</option>
      {staffRecipients.map(item => <option key={item.id} value={item.id}>{item.title} · {roleLabel(item)}</option>)}
    </select></label>;
  }

  const requestClose = blocking || scheduleConfirmation ? returnToEdit : confirm ? cancelRemoval : () => requestDiscard();
  return <><Drawer title={title} onClose={requestClose} busy={busy}>
    <form className="editor-form" onSubmit={submit}>
      <fieldset disabled={busy} className={`form-grid drawer-fields ${styles.drawerFields}`}
        onFocusCapture={event => { if (!confirm && !blocking && !scheduleConfirmation) lastField.current = event.target; }}>
        {blocking ? <ScheduleBlockNotice block={blocking.block} reason={blocking.reason}>
          {blocking.details?.length ? <ul>{blocking.details.map((detail, index) => <li key={`${detail}-${index}`}>{detail}</li>)}</ul> : null}
          {blocking.absence && <StaffAvailabilityActions conflict={blocking.absence} orgId={identity.org.id}/>}
        </ScheduleBlockNotice> : scheduleConfirmation ? <ScheduleConflictNotice conflict={scheduleConfirmation.conflict}/> : confirm ? <>
          <p className={styles.drawerContext}>{fullDay(editor.day)} · {data.sites.find(item => item.id === editor.siteId)?.name}</p>
          <p>{editor.mode === 'staff'
            ? `Rimuovere ${data.assignees.find(item => item.id === editor.row.assignee_id)?.title || 'questa risorsa'} dal cantiere per questo giorno? Le eventuali attrezzature e i veicoli assegnati restano da riassegnare.`
            : 'Rimuovere questa assegnazione dal programma del giorno?'}</p>
        </> : <>
          <label>Cantiere <select value={site} required onChange={event => changeSite(event.target.value)} ref={focusOnDialogOpen}>
            <option value="">Seleziona cantiere</option>
            {sites.map(item => <option value={item.id} key={item.id}>
              {item.name}{item.city ? ' · ' + item.city : ''}{item.status === 'closed' && ' · Chiuso'}
            </option>)}
          </select></label>
          {editor.mode === 'add' && <label>Tipo di assegnazione
            <select value={type} onChange={event => { setType(event.target.value as AssignmentType); setPerson(''); setError(''); }}>
              {Object.entries(typeLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>}
          <label>Data <input type="date" min="0001-01-01" max="9999-12-31" required value={day} onChange={event => changeDay(event.target.value)}/></label>
          <fieldset className={styles.times} aria-describedby={hoursHintId}>
            <legend>Orari</legend>
            {timeRows.map((row, index) => <div key={row.key} className={styles.timeRow}>
              <label>Ora inizio{timeRows.length > 1 ? ` ${index + 1}` : ''}<input id={hoursHintId + '-start-' + row.key} type="time" value={row.start_time}
                onChange={event => updateTime(row.key, 'start_time', event.target.value)} required={Boolean(row.end_time)}/></label>
              <label>Ora fine{timeRows.length > 1 ? ` ${index + 1}` : ''}<input type="time" value={row.end_time}
                onChange={event => updateTime(row.key, 'end_time', event.target.value)} required={Boolean(row.start_time)}/></label>
              {timeRows.length > 1 && <button type="button" className="icon-button" aria-label={`Rimuovi orario ${index + 1}`}
                onClick={() => removeTime(row.key)}><X size={18} aria-hidden="true"/></button>}
            </div>)}
            {canAddTime && <button type="button" className={`button secondary ${styles.addTime}`} onClick={addTime}>
              <Plus size={16} aria-hidden="true"/> Aggiungi orario
            </button>}
            <p className={!validHours ? styles.conflict : styles.fieldHint} id={hoursHintId} aria-live="polite">
              {overlappingTimes ? 'Le fasce orarie si sovrappongono.' : !validPairs
                ? 'Inserisci entrambi gli orari di ogni fascia. L’ora di fine deve seguire quella di inizio.'
                : enteredTimes.length ? 'Puoi aggiungere un altro orario dopo aver completato la fascia precedente.'
                  : 'Lascia gli orari vuoti per assegnare l’intera giornata.'}
            </p>
          </fieldset>
          {lookingUp && <p className={styles.fieldHint} role="status">Verifica delle assegnazioni per il giorno scelto…</p>}
          {lookupError && <div className={styles.formRecovery}>
            <p className="form-error" role="alert">{lookupError}</p>
            <button type="button" className="button secondary" onClick={() => {
              setWeekFailure(null); setLookupRevision(value => value + 1);
            }}>Riprova il caricamento</button>
          </div>}
          {staffFields}
          {showStaffResources && <fieldset className={styles.staffResources}>
            <legend>Attrezzature e veicolo (facoltativi)</legend>
            <p className={styles.fieldHint}>Le dotazioni seguono gli orari dell’assegnazione.</p>
            {staffEquipmentFields}
            {vehicleFields}
            {selectedVehicleId && !onlyStaffRecipient && staffRecipientField('Destinatario veicolo', vehicleAssignee, value => updateStaffResources({ vehicleAssignee: value }))}
            {onlyStaffRecipient && (equipmentRows.length > 0 || selectedVehicleId) && <p className={styles.recipientNotice} role="status">
              Dotazioni per <strong>{onlyStaffRecipient.title}</strong>
            </p>}
          </fieldset>}
          {site && current && validDay && type === 'equipment' && <>
            <label>Persona o squadra <select value={person} required onChange={event => setPerson(event.target.value)}>
              <option value="">Seleziona persona o squadra</option>
              {person && !personAtSite && <option value={person} disabled>{assignees.find(item => item.id === person)?.title || 'Risorsa precedente'} · Da riassegnare</option>}
              {eligible.map(item => <option key={item.id} value={item.id}>{item.title} · {roleLabel(item)}</option>)}
            </select></label>
            {eligible.length === 0 && <p className={styles.fieldHint}>Aggiungi una persona o squadra al cantiere per questo giorno prima di assegnare un’attrezzatura.</p>}
            {equipmentFields}
          </>}
          {site && current && validDay && type === 'vehicle' && <>
            {vehicleFields}
            {eligible.length === 1
              ? <p className={styles.recipientNotice} role="status">Assegnato automaticamente a <strong>{eligible[0].title}</strong></p>
              : <>
                {addVehicleStaff && <p className={styles.recipientNotice}>
                  In questo cantiere non è previsto personale per il giorno scelto. Scegli la persona o la squadra da aggiungere al Programma insieme al veicolo.
                </p>}
                <label>Persona o squadra <select value={vehiclePeople.some(item => item.id === vehiclePerson) ? vehiclePerson : ''}
                  onChange={event => setPerson(event.target.value)} required>
                  <option value="">Seleziona persona o squadra</option>
                  {vehiclePeople.map(item => <option key={item.id} value={item.id}>{item.title} · {roleLabel(item)}</option>)}
                </select></label>
                {vehiclePeople.length === 0 && <Link className="button secondary" prefetch={false}
                  href={personnelHref} onNavigate={event => guardNavigation(event, personnelHref)}>Apri Personale e squadre</Link>}
              </>}
            <Link className="button secondary" prefetch={false} href={vehiclesHref}
              onNavigate={event => guardNavigation(event, vehiclesHref)}>
              Apri Assegnazioni veicoli in Magazzino
            </Link>
          </>}
        </>}
        {error && <p className="form-error" role="alert">{error}</p>}
        {canRefresh && <button type="button" className="button secondary"
          onClick={() => requestDiscard(() => { onClose(); onRefresh(); })}>Chiudi e aggiorna il programma</button>}
      </fieldset>
      <footer className={`drawer-footer ${styles.drawerFooter}`}>
        {blocking ? <ScheduleBlockButtons onEdit={returnToEdit} onCancel={() => requestDiscard()}/> : scheduleConfirmation ? <>
          <button type="button" className="button secondary" disabled={busy} onClick={returnToEdit}>Vai alla modifica</button>
          <button type="button" className={`button primary ${scheduleStyles.confirmButton}`} disabled={busy} onClick={() => void save(scheduleConfirmation)}>
            {busy ? 'Salvataggio…' : scheduleAbsenceConfirmLabel}
          </button>
        </> : <>
          {editor.mode !== 'add' && !confirm && <button type="button" className={`button text-button ${styles.remove}`}
            disabled={busy} onClick={() => { setConfirm(true); setError(''); setCanRefresh(false); }}>Rimuovi</button>}
          <button type="button" className="button secondary" disabled={busy} onClick={requestClose}>Annulla</button>
          <button type="submit" className={`button ${confirm ? styles.danger : 'primary'}`} disabled={busy || (!confirm && !ready)}>
            {busy ? 'Salvataggio…' : confirm ? 'Conferma rimozione' : 'Salva assegnazione'}
          </button>
        </>}
      </footer>
    </form>
  </Drawer>
    {discard && <Drawer title="Scartare la bozza?" onClose={resumeDraft} presentation="popup">
      <p className="drawer-fields">Se esci adesso, perderai le modifiche a questa assegnazione.</p>
      <footer className="drawer-footer">
        <button type="button" className="button secondary" ref={focusOnDialogOpen} onClick={resumeDraft}>Continua a modificare</button>
        <button type="button" className={`button ${styles.danger}`} onClick={discard.proceed}>Scarta bozza</button>
      </footer>
    </Drawer>}
  </>;
}
