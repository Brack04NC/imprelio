'use client';

import { StatusToast } from './feedback-toast';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, CalendarDays, Pencil, Plus, Search, Trash2, Truck, Wrench, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Drawer } from './editor';
import { orgLink } from './shell';
import { useRomeMinute } from './use-rome-minute';
import { demoKey } from '@/lib/demo';
import { verifyLocalWarehouseVehicleBooking, withLocalScheduleLock } from '@/lib/demo-program-conflicts';
import { demoTrashKey } from '@/lib/trash-storage';
import type { Identity } from '@/lib/domain';
import { demoSiteOptions, operationsKey, saveLocalOperation } from '@/lib/operations-demo';
import { validateOperation } from '@/lib/operations';
import type { SiteOption } from '@/lib/operation-types';
import { assigneeGroups, hasVehicleConflict, isSelectableAssignee, isSelectableVehicle, localVehicleAssignments, localVehicleSubjects,
  maxVehiclePeriods, updateLocalVehicleAssignment, validateVehicleAssignment, vehicleAssigneeGroup, vehicleAssignmentState, vehicleAssignmentsKey,
  repeatVehiclePeriod, describeVehiclePeriod, VehicleAssignmentConflict,
  type VehicleAssignment, type VehicleAssignmentAction, type VehiclePeriod, type VehicleSubject } from '@/lib/vehicle-assignments';
import { validateVehiclePeriod, vehiclePeriodStart } from '@/lib/vehicle-periods';
import { maintenanceBookingError, overlapsVehicleMaintenance, vehicleMaintenance, vehicleMaintenanceState } from '@/lib/vehicle-maintenance';
import styles from './vehicle-assignments.module.css';

const stateLabels = { active: 'In corso', scheduled: 'Programmata', past: 'Conclusa' } as const;
const stateOrder = { active: 0, scheduled: 1, past: 2 } as const;
const statusFilters = [
  { value: 'all', label: 'Tutte' }, { value: 'active', label: 'In corso' },
  { value: 'scheduled', label: 'Programmate' }, { value: 'past', label: 'Concluse' },
] as const;
const pageSize = 12;

type Filter = typeof statusFilters[number]['value'];
type PeriodDraft = VehiclePeriod & { key: string; mode: 'day' | 'continuous' | 'repeat'; weekdays: number[] };
const weekdays = ['Lunedì', 'Martedì', 'Mercoledì', 'Giovedì', 'Venerdì', 'Sabato', 'Domenica'];
type VehicleDraft = { id: string; name: string; plate: string; serial_number: string };
type AssignmentDraft = {
  id: string; expected_updated_at: string | null; vehicle_id: string; site_id: string; assignee_id: string; periods: PeriodDraft[];
  createVehicle: boolean; vehicleDraft: VehicleDraft | null;
};

function createVehicleDraft(): VehicleDraft {
  return { id: crypto.randomUUID(), name: '', plate: '', serial_number: '' };
}

function createPeriod(start = '', end = '', times?: VehiclePeriod): PeriodDraft {
  return { key: crypto.randomUUID(), start_date: start, end_date: end, weekdays: [1, 2, 3, 4, 5],
    mode: times?.start_time ? 'continuous' : 'day', start_time: times?.start_time ?? '08:00', end_time: times?.end_time ?? '17:00' };
}

function draftAssignment(assignment: VehicleAssignment | undefined, subjects: VehicleSubject[], sites: SiteOption[], today: string): AssignmentDraft {
  const vehicles = subjects.filter(isSelectableVehicle);
  return {
    id: assignment?.id ?? crypto.randomUUID(), expected_updated_at: assignment?.updated_at ?? null,
    vehicle_id: assignment && vehicles.some(vehicle => vehicle.id === assignment.vehicle_id) ? assignment.vehicle_id : '',
    site_id: assignment?.site_id && sites.some(site => site.id === assignment.site_id) ? assignment.site_id : '',
    assignee_id: assignment?.assignee_id && subjects.some(subject => subject.id === assignment.assignee_id && isSelectableAssignee(subject))
      ? assignment.assignee_id : '',
    periods: assignment ? assignment.periods.map(period => createPeriod(period.start_date, period.end_date, period)) : [createPeriod(today, today)],
    createVehicle: vehicles.length === 0, vehicleDraft: null,
  };
}

function expandPeriod(draft: PeriodDraft): VehiclePeriod[] {
  const { start_date, end_date, start_time, end_time } = draft;
  if (draft.mode === 'repeat') return repeatVehiclePeriod(start_date, end_date, start_time ?? '', end_time ?? '', draft.weekdays);
  return [validateVehiclePeriod(draft.mode === 'day' ? { start_date, end_date } : { start_date, end_date, start_time, end_time })];
}

function describeVehicle(subject: VehicleSubject) {
  return [subject.title, subject.fields.plate || subject.fields.serial_number || subject.fields.code].filter(Boolean).join(' · ');
}

function describeSite(site: SiteOption) {
  return [site.name, site.city, site.client].filter(Boolean).join(' · ');
}

function compareSubjects(a: VehicleSubject, b: VehicleSubject) {
  return a.title.localeCompare(b.title, 'it');
}

async function submitJson(path: string, organization: string, payload: unknown): Promise<unknown> {
  const response = await fetch(path + '?' + new URLSearchParams({ azienda: organization }), {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
  });
  const result = await response.json().catch(() => null);
  if (response.status === 409 && result?.code === 'stale_assignment') throw new VehicleAssignmentConflict();
  if (!response.ok || !result) throw new Error(result?.error || 'Operazione non riuscita. Riprova.');
  return result;
}

export function VehicleAssignments({ identity, initial, subjects, sites, today: initialToday, initialTime, requestedVehicle, requestedAssignment, newVehicle,
  supportsSiteAssignment = true }: {
  identity: Identity; initial: VehicleAssignment[]; subjects: VehicleSubject[]; sites: SiteOption[]; today: string;
  initialTime: string; requestedVehicle?: string; requestedAssignment?: string; newVehicle?: boolean; supportsSiteAssignment?: boolean;
}) {
  const { today, time } = useRomeMinute(initialToday, initialTime);
  const router = useRouter();
  const [assignments, setAssignments] = useState(initial);
  const [availableSubjects, setAvailableSubjects] = useState(subjects);
  const [availableSites, setAvailableSites] = useState(sites);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [page, setPage] = useState(1);
  const [draft, setDraft] = useState<AssignmentDraft | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; conflict?: boolean } | null>(null);
  const [notice, setNotice] = useState('');
  const [linkError, setLinkError] = useState('');
  const inFlight = useRef(false);
  const fromLink = useRef(false);
  const backFocus = useRef<HTMLElement | null>(null);
  const newButton = useRef<HTMLButtonElement>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const cancelRemove = useRef<HTMLButtonElement>(null);
  const periodToFocus = useRef('');

  useEffect(() => {
    if (!identity.demo) {
      setAssignments(initial);
      setAvailableSubjects(subjects);
      setAvailableSites(sites);
    }
  }, [identity.demo, initial, sites, subjects]);

  useEffect(() => {
    if (!identity.demo) return;
    function sync() {
      setAssignments(localVehicleAssignments(today));
      setAvailableSubjects(localVehicleSubjects(today));
      setAvailableSites(demoSiteOptions(today, true));
    }
    sync();
    const onStorage = (event: StorageEvent) => {
      if ([operationsKey, vehicleAssignmentsKey, demoKey, demoTrashKey, null].includes(event.key)) sync();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [identity.demo, today]);

  useEffect(() => {
    if (fromLink.current || (!requestedAssignment && !requestedVehicle && !newVehicle)) return;
    fromLink.current = true;
    const options = identity.demo ? localVehicleSubjects(today) : subjects;
    if (requestedAssignment) {
      const current = (identity.demo ? localVehicleAssignments(today) : initial).find(item => item.id === requestedAssignment);
      if (!current) {
        setLinkError('L’assegnazione collegata non è più disponibile.');
        return;
      }
      const workSites = identity.demo ? demoSiteOptions(today, true) : sites;
      setDraft(draftAssignment(current, options, supportsSiteAssignment ? workSites : [], today));
      return;
    }
    const choices = options.filter(isSelectableVehicle);
    const vehicle = choices.find(subject => subject.id === requestedVehicle);
    setDraft({ ...draftAssignment(undefined, options, [], today), vehicle_id: vehicle?.id ?? '',
      createVehicle: Boolean(newVehicle) || choices.length === 0, vehicleDraft: null });
    if (requestedVehicle && !vehicle) setError({ text: choices.length
      ? 'Il veicolo collegato non è disponibile. Seleziona un altro veicolo.'
      : 'Il veicolo collegato non è disponibile. Crea un nuovo veicolo per proseguire.' });
  }, [identity.demo, initial, newVehicle, requestedAssignment, requestedVehicle, sites, subjects, supportsSiteAssignment, today]);

  useEffect(() => { if (error) errorRef.current?.focus(); }, [error]);
  useEffect(() => { if (confirmRemove) cancelRemove.current?.focus(); }, [confirmRemove]);
  useEffect(() => {
    if (!periodToFocus.current) return;
    document.getElementById('vehicle-period-' + periodToFocus.current)?.focus();
    periodToFocus.current = '';
  }, [draft?.periods]);

  const subjectMap = useMemo(() => new Map(availableSubjects.map(subject => [subject.id, subject])), [availableSubjects]);
  const vehicles = useMemo(() => availableSubjects.filter(isSelectableVehicle).sort(compareSubjects), [availableSubjects]);
  const assignees = useMemo(() => availableSubjects.filter(isSelectableAssignee).sort(compareSubjects), [availableSubjects]);
  const siteOptions = useMemo(() => supportsSiteAssignment ? [...availableSites].sort((a, b) => a.name.localeCompare(b.name, 'it')) : [],
    [availableSites, supportsSiteAssignment]);
  const siteMap = useMemo(() => new Map(siteOptions.map(site => [site.id, site])), [siteOptions]);
  const hasDestinations = assignees.length > 0 || siteOptions.length > 0;
  const groupedAssignees = assigneeGroups.map(group => ({ ...group, members: assignees.filter(subject => vehicleAssigneeGroup(subject) === group.value) }));
  const editing = draft ? assignments.find(item => item.id === draft.id) : undefined;
  const missingSubject = editing && (!vehicles.some(vehicle => vehicle.id === editing.vehicle_id) ||
    (editing.site_id !== null && !siteMap.has(editing.site_id)) ||
    (editing.assignee_id !== null && !assignees.some(person => person.id === editing.assignee_id)));
  const maintenances = useMemo(() => availableSubjects.flatMap(vehicle => {
    const period = vehicle.archived ? null : vehicleMaintenance(vehicle);
    return period ? [{ vehicle, period, state: vehicleMaintenanceState(period, today) }] : [];
  }).sort((a, b) => stateOrder[a.state] - stateOrder[b.state] ||
    (a.state === 'past' ? b.period.end_date.localeCompare(a.period.end_date) : a.period.start_date.localeCompare(b.period.start_date)) ||
    compareSubjects(a.vehicle, b.vehicle)), [availableSubjects, today]);
  const selectedVehicle = draft && !draft.createVehicle ? subjectMap.get(draft.vehicle_id) : undefined;
  const selectedMaintenance = selectedVehicle ? vehicleMaintenance(selectedVehicle) : null;
  const previews = useMemo(() => {
    const byPeriod = new Map<string, { periods: VehiclePeriod[]; message: string }>();
    for (const period of draft?.periods ?? []) {
      try { byPeriod.set(period.key, { periods: expandPeriod(period), message: '' }); }
      catch (failure) { byPeriod.set(period.key, { periods: [], message: failure instanceof Error ? failure.message : 'Controlla il periodo.' }); }
    }
    return byPeriod;
  }, [draft?.periods]);
  const periodCount = [...previews.values()].reduce((total, value) => total + value.periods.length, 0);
  const conflictingPeriods = new Set([...previews].filter(([, value]) => selectedVehicle && overlapsVehicleMaintenance(selectedVehicle, value.periods)).map(([key]) => key));
  const counts = { all: assignments.length, active: 0, scheduled: 0, past: 0 };
  const needle = query.trim().toLocaleLowerCase('it');
  const visible = assignments.filter(assignment => {
    const status = vehicleAssignmentState(assignment, today, time);
    counts[status]++;
    if (filter !== 'all' && filter !== status) return false;
    const vehicle = subjectMap.get(assignment.vehicle_id);
    const assignee = assignment.assignee_id ? subjectMap.get(assignment.assignee_id) : undefined;
    const site = assignment.site_id ? siteMap.get(assignment.site_id) : undefined;
    const description = [vehicle?.title, vehicle?.fields.plate, vehicle?.fields.serial_number, vehicle?.fields.code,
      assignee?.title, assignee?.fields.company, site && describeSite(site)].join(' ');
    return description.toLocaleLowerCase('it').includes(needle);
  }).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  const pages = Math.max(1, Math.ceil(visible.length / pageSize));
  const currentPage = Math.min(page, pages);

  function open(assignment?: VehicleAssignment) {
    backFocus.current = document.activeElement as HTMLElement | null;
    setError(null); setConfirmRemove(false); setLinkError('');
    setDraft(draftAssignment(assignment, availableSubjects, siteOptions, today));
  }

  function close() {
    setDraft(null); setError(null); setConfirmRemove(false);
    requestAnimationFrame(() => {
      if (backFocus.current?.isConnected) backFocus.current.focus();
      else newButton.current?.focus();
    });
  }

  function editPeriod<K extends keyof PeriodDraft>(key: string, field: K, value: PeriodDraft[K]) {
    setDraft(current => current && { ...current, periods: current.periods.map(period => period.key === key ? { ...period, [field]: value } : period) });
  }

  function addPeriod() {
    const period = createPeriod();
    periodToFocus.current = period.key;
    setDraft(current => current && { ...current, periods: [...current.periods, period] });
  }

  function removePeriod(key: string, index: number) {
    if (!draft) return;
    const remaining = draft.periods.filter(period => period.key !== key);
    periodToFocus.current = remaining[Math.min(index, remaining.length - 1)]?.key ?? '';
    setDraft({ ...draft, periods: remaining });
  }

  function toggleVehicleCreation() {
    setDraft(current => current && { ...current, createVehicle: !current.createVehicle,
      vehicleDraft: current.vehicleDraft ?? createVehicleDraft() });
    setError(null);
  }

  function editVehicleDraft(field: Exclude<keyof VehicleDraft, 'id'>, value: string) {
    setDraft(current => current && { ...current,
      vehicleDraft: { ...(current.vehicleDraft ?? createVehicleDraft()), [field]: value } });
  }

  async function persist(action: VehicleAssignmentAction) {
    if (identity.demo) {
      const store = () => {
        verifyLocalWarehouseVehicleBooking(today, action);
        return updateLocalVehicleAssignment(today, action, identity.profile?.profile_alias || identity.name);
      };
      const saved = await withLocalScheduleLock(() => navigator.locks ? navigator.locks.request(vehicleAssignmentsKey, store) : store());
      setAssignments(localVehicleAssignments(today));
      return saved;
    }
    const result = await submitJson('/api/assegnazioni-veicoli', identity.org.id, action) as { assignment: VehicleAssignment | null };
    if (action.action === 'save' && !result.assignment) throw new Error('Il server non ha restituito l’assegnazione salvata.');
    setAssignments(current => result.assignment ? [result.assignment, ...current.filter(item => item.id !== action.id)]
      : current.filter(item => item.id !== action.id));
    return result.assignment;
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || inFlight.current) return;
    inFlight.current = true;
    setBusy(true); setError(null); setNotice('');
    let storedVehicle = false;
    try {
      if (confirmRemove) {
        await persist({ action: 'remove', id: draft.id, expected_updated_at: draft.expected_updated_at });
        setNotice('Assegnazione rimossa.');
        close();
        return;
      }
      const creating = draft.createVehicle ? draft.vehicleDraft : null;
      const action = validateVehicleAssignment({ action: 'save', id: draft.id, expected_updated_at: draft.expected_updated_at,
        vehicle_id: creating?.id ?? draft.vehicle_id,
        assignee_id: draft.assignee_id || null, site_id: draft.site_id || null,
        periods: draft.periods.flatMap(expandPeriod) });
      if (action.action !== 'save') return;
      if (selectedVehicle && overlapsVehicleMaintenance(selectedVehicle, action.periods)) throw new Error(maintenanceBookingError);
      const fresh = identity.demo ? localVehicleAssignments(today) : assignments;
      if (hasVehicleConflict(action, fresh)) throw new Error('Il veicolo è già assegnato in almeno una delle fasce selezionate.');
      if (creating) {
        if (!creating.plate.trim() && !creating.serial_number.trim()) throw new Error('Inserisci la targa o la matricola del veicolo.');
        const record = validateOperation({ action: 'save', id: creating.id, kind: 'article', title: creating.name,
          status: 'active', site_id: null, record_date: null, expected_updated_at: null,
          fields: { category: 'vehicles', plate: creating.plate, serial_number: creating.serial_number } });
        if (record.action !== 'save') throw new Error('Il veicolo non è valido.');
        if (identity.demo) await saveLocalOperation(today, record);
        else await submitJson('/api/operativita', identity.org.id, record);
        const { action: _, expected_updated_at: _version, ...vehicle } = record;
        storedVehicle = true;
        setAvailableSubjects(current => [{ ...vehicle, archived: false }, ...current.filter(item => item.id !== vehicle.id)]);
        setDraft(current => current && { ...current, vehicle_id: vehicle.id, createVehicle: false, vehicleDraft: null });
      }
      await persist(action);
      setFilter('all'); setPage(1); setQuery('');
      setNotice('Assegnazione salvata.');
      close();
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : 'Operazione non riuscita. Riprova.';
      setError({ text: (storedVehicle ? 'Il veicolo è stato salvato in magazzino. ' : '') + message, conflict: failure instanceof VehicleAssignmentConflict });
    } finally { setBusy(false); inFlight.current = false; }
  }

  return <>
    <Link href={orgLink('/gestione/magazzino', identity)} className="button text-button back-link"><ArrowLeft size={16}/> Magazzino</Link>
    <div className="page-header"><div><h1>Assegnazioni veicoli</h1>
      <p>{supportsSiteAssignment ? 'Prenota un veicolo e indica il cantiere, la persona o la squadra che lo userà.' :
        'Prenota un veicolo per una persona o una squadra.'}</p></div>
      <div className={styles.headerActions}>
        <a href="#manutenzioni-veicoli" className="button secondary"><Wrench size={16}/> Manutenzioni</a>
        <button ref={newButton} type="button" className="button primary" onClick={() => open()}><Plus size={18}/> Nuova assegnazione</button>
      </div>
    </div>
    {linkError && <p className="form-error" role="alert">{linkError}</p>}
    <StatusToast text={notice} onClose={() => setNotice('')}/>
    <section className={`panel ${styles.listPanel}`} aria-label="Elenco assegnazioni">
      <div className={styles.toolbar}>
        <div className={styles.filters} role="group" aria-label="Stato delle assegnazioni">
          {statusFilters.map(option => <button key={option.value} type="button" className={`button ${filter === option.value ? 'primary' : 'secondary'}`}
            aria-pressed={filter === option.value} onClick={() => { setFilter(option.value); setPage(1); }}>
            {option.label} <span className={styles.count}>{counts[option.value]}</span></button>)}
        </div>
        <label className={`search-field ${styles.search}`}><Search size={17}/><input aria-label="Cerca veicolo o destinazione"
          value={query} onChange={event => { setQuery(event.target.value); setPage(1); }} placeholder="Cerca veicolo o destinazione"/></label>
      </div>
      {visible.length ? <ul className={styles.records}>{visible.slice((currentPage - 1) * pageSize, currentPage * pageSize).map(assignment => {
        const vehicle = subjectMap.get(assignment.vehicle_id);
        const assignee = assignment.assignee_id ? subjectMap.get(assignment.assignee_id) : undefined;
        const site = assignment.site_id ? siteMap.get(assignment.site_id) : undefined;
        const group = assignee && assigneeGroups.find(item => item.value === vehicleAssigneeGroup(assignee));
        const status = vehicleAssignmentState(assignment, today, time);
        return <li key={assignment.id} className={styles.record}>
          <span className={styles.recordIcon}><Truck size={20}/></span>
          <div className={styles.details}>
            <strong>{vehicle ? describeVehicle(vehicle) : 'Veicolo non disponibile'}</strong>
            {assignment.site_id && <p>{site
              ? <>Cantiere · <Link className={styles.siteLink} href={orgLink(`/cantieri/${site.id}`, identity)}>{describeSite(site)}</Link></>
              : 'Cantiere non disponibile'}</p>}
            {assignment.assignee_id && <p>{[assignee?.title ?? 'Assegnatario non disponibile', group?.singular].filter(Boolean).join(' · ')}</p>}
            {assignment.booked_by && <p>Registrato da {assignment.booked_by}</p>}
            <ul className={styles.periodTags} aria-label="Periodi assegnati">
              {assignment.periods.map(period => <li key={vehiclePeriodStart(period)}><CalendarDays size={14}/>{describeVehiclePeriod(period)}</li>)}
            </ul>
          </div>
          <div className={styles.assignmentActions}>
            <span className={`badge ${status === 'active' ? 'badge-active' : status === 'scheduled' ? 'badge-planned' : ''}`}>
              <i/>{stateLabels[status]}</span>
            <button type="button" className="button secondary" onClick={() => open(assignment)}><Pencil size={15}/> Modifica</button>
          </div>
        </li>;
      })}</ul> : <div className="empty"><Truck size={24}/><strong>{assignments.length ? 'Nessun risultato' : 'Nessuna assegnazione'}</strong>
        <p>{assignments.length ? 'Modifica i filtri o cerca un altro veicolo.' : 'Seleziona un veicolo per programmare il primo periodo.'}</p>
        {assignments.length > 0 && <button type="button" className="button secondary" onClick={() => {
          setFilter('all'); setQuery(''); setPage(1);
        }}>Azzera filtri</button>}
      </div>}
      {pages > 1 && <div className={styles.pagination}>
        <button type="button" className="button secondary" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>Precedente</button>
        <span>Pagina {currentPage} di {pages}</span>
        <button type="button" className="button secondary" disabled={currentPage >= pages} onClick={() => setPage(currentPage + 1)}>Successiva</button>
      </div>}
    </section>
    <section id="manutenzioni-veicoli" className={`panel ${styles.maintenancePanel}`} aria-labelledby="manutenzioni-veicoli-title" tabIndex={-1}>
      <header className="panel-header"><div>
        <h2 id="manutenzioni-veicoli-title">Manutenzioni veicoli</h2>
        <p>Imposta le date nella scheda del veicolo in Magazzino.</p>
      </div></header>
      {maintenances.length ? <ul className={styles.records}>{maintenances.map(({ vehicle, period, state }) => <li key={vehicle.id} className={styles.record}>
        <span className={`${styles.recordIcon} ${styles.maintenanceIcon}`}><Wrench size={19} aria-hidden="true"/></span>
        <div className={styles.details}>
          <strong>{describeVehicle(vehicle)}</strong>
          <p>{describeVehiclePeriod(period)}</p>
        </div>
        <div className={styles.assignmentActions}>
          <span className={`badge ${state === 'active' ? 'badge-paused' : state === 'scheduled' ? 'badge-planned' : ''}`}><i/>{stateLabels[state]}</span>
          <Link href={orgLink(`/gestione/magazzino?${new URLSearchParams({ veicolo: vehicle.id })}`, identity)}
            className="button secondary" aria-label={`Apri veicolo ${describeVehicle(vehicle)}`}>Apri veicolo</Link>
        </div>
      </li>)}</ul> : <div className="empty"><Wrench size={24}/><strong>Nessuna manutenzione registrata</strong>
        <Link href={orgLink('/gestione/magazzino', identity)} className="button secondary">Apri Magazzino</Link>
      </div>}
    </section>
    {draft && <Drawer title={confirmRemove ? 'Rimuovi assegnazione' : editing ? 'Modifica assegnazione' : 'Nuova assegnazione'} busy={busy} onClose={close}>
      <form className="editor-form" onSubmit={save}>
        <fieldset className="drawer-fields form-grid" disabled={busy}>
          {confirmRemove ? <p className={styles.hint}>Questa operazione rimuove tutti i periodi di questa assegnazione.</p> : <>
            {missingSubject && <p className={styles.hint}>Il veicolo o la destinazione precedente non è più disponibile. Seleziona una voce disponibile.</p>}
            {draft.createVehicle ? <div className={styles.newVehicle}>
              <label>Nome del veicolo<input autoFocus required maxLength={160} value={draft.vehicleDraft?.name ?? ''} placeholder="Es. Furgone cassonato"
                onChange={event => editVehicleDraft('name', event.target.value)}/></label>
              <label>Targa<input maxLength={40} value={draft.vehicleDraft?.plate ?? ''} placeholder="Es. AB123CD"
                onChange={event => editVehicleDraft('plate', event.target.value)}/></label>
              <label>Matricola<input maxLength={40} value={draft.vehicleDraft?.serial_number ?? ''}
                onChange={event => editVehicleDraft('serial_number', event.target.value)}/></label>
              <p className={styles.hint}>Indica almeno la targa o la matricola. Al salvataggio il veicolo verrà aggiunto al magazzino.</p>
            </div> : <label>Veicolo dal magazzino<select autoFocus required value={draft.vehicle_id} onChange={event => setDraft({ ...draft, vehicle_id: event.target.value })}>
              <option value="">Seleziona un veicolo</option>
              {vehicles.map(vehicle => <option key={vehicle.id} value={vehicle.id}>{describeVehicle(vehicle)}</option>)}
            </select></label>}
            {(vehicles.length > 0 || !draft.createVehicle) && <button type="button" className={`button text-button ${styles.alignStart}`} onClick={toggleVehicleCreation}>
              {draft.createVehicle ? 'Scegli un veicolo dal magazzino' : <><Plus size={16}/> Crea un veicolo</>}</button>}
            {hasDestinations ? <>
              {siteOptions.length > 0 && <label>Cantiere<select required={!draft.assignee_id} value={draft.site_id}
                aria-describedby={assignees.length ? 'vehicle-destination-hint' : undefined}
                onChange={event => setDraft({ ...draft, site_id: event.target.value })}>
                <option value="">Seleziona un cantiere</option>
                {siteOptions.map(site => <option key={site.id} value={site.id}>{describeSite(site)}</option>)}
              </select></label>}
              {assignees.length > 0 && <label>Persona o squadra<select required={!draft.site_id} value={draft.assignee_id}
                aria-describedby={siteOptions.length ? 'vehicle-destination-hint' : undefined}
                onChange={event => setDraft({ ...draft, assignee_id: event.target.value })}>
                <option value="">Seleziona chi userà il veicolo</option>
                {groupedAssignees.filter(group => group.members.length).map(group => <optgroup key={group.value} label={group.label}>
                  {group.members.map(member => <option key={member.id} value={member.id}>{member.title}</option>)}
                </optgroup>)}
              </select></label>}
              {!!(siteOptions.length && assignees.length) && <p id="vehicle-destination-hint" className={styles.hint}>
                Indica almeno un cantiere, una persona o una squadra. Puoi compilare entrambi i campi.
              </p>}
            </> : <div className={styles.prerequisite}>
              <p className={styles.hint}>{supportsSiteAssignment ? 'Aggiungi un cantiere, una persona o una squadra per programmare l’assegnazione.' :
                'Aggiungi una persona o una squadra per programmare l’assegnazione.'}</p>
              <div className={styles.headerActions}>
                {supportsSiteAssignment && <Link className="button secondary" href={orgLink('/cantieri', identity)}>Apri Cantieri</Link>}
                <Link className="button secondary" href={orgLink('/gestione/personale', identity)}>Apri Personale e squadre</Link>
              </div>
            </div>}
            <section className={styles.periods} aria-labelledby="vehicle-periods-title">
              <div><h3 id="vehicle-periods-title">Periodi di utilizzo</h3><p className={styles.hint}>Orari locali italiani. Alla fine di una fascia il veicolo torna disponibile.</p></div>
              {selectedMaintenance && <div className={styles.maintenanceNotice}>
                <Wrench size={18} aria-hidden="true"/>
                <div><strong>Manutenzione · {stateLabels[vehicleMaintenanceState(selectedMaintenance, today)]}</strong>
                  <p>{describeVehiclePeriod(selectedMaintenance)}</p></div>
              </div>}
              <div role="status" className="sr-only">{conflictingPeriods.size > 0 && maintenanceBookingError}</div>
              {draft.periods.map((period, index) => {
                const conflict = conflictingPeriods.has(period.key);
                const conflictId = `vehicle-period-conflict-${period.key}`;
                const preview = previews.get(period.key);
                return <div key={period.key} className={`${styles.period} ${conflict ? styles.conflictingPeriod : ''}`}>
                  <header><strong>Periodo {index + 1}</strong>
                    {draft.periods.length > 1 && <button type="button" className="icon-button" aria-label={`Rimuovi periodo ${index + 1}`}
                      onClick={() => removePeriod(period.key, index)}><X size={17}/></button>}
                  </header>
                  <label>Tipo di periodo<select value={period.mode} onChange={event => editPeriod(period.key, 'mode', event.target.value as PeriodDraft['mode'])}>
                    <option value="day">Giornate intere</option><option value="continuous">Intervallo con orari</option>
                    <option value="repeat">Fascia ripetuta</option>
                  </select></label>
                  <div className={`form-pair ${styles.periodDates}`}>
                    <label>Data di inizio<input id={'vehicle-period-' + period.key} type="date" aria-label={`Data di inizio periodo ${index + 1}`} required value={period.start_date}
                      aria-invalid={conflict || undefined} aria-describedby={conflict ? conflictId : undefined}
                      onChange={event => editPeriod(period.key, 'start_date', event.target.value)}/></label>
                    <label>Data di fine<input type="date" aria-label={`Data di fine periodo ${index + 1}`} required min={period.start_date || undefined} value={period.end_date}
                      aria-invalid={conflict || undefined} aria-describedby={conflict ? conflictId : undefined}
                      onChange={event => editPeriod(period.key, 'end_date', event.target.value)}/></label>
                  </div>
                  {period.mode !== 'day' && <div className={`form-pair ${styles.periodDates}`}>
                    <label>Ora di inizio<input type="time" required value={period.start_time ?? ''} onChange={event => editPeriod(period.key, 'start_time', event.target.value)}/></label>
                    <label>Ora di fine<input type="time" required value={period.end_time ?? ''} onChange={event => editPeriod(period.key, 'end_time', event.target.value)}/></label>
                  </div>}
                  {period.mode === 'repeat' && <>
                    <fieldset className={styles.weekdays}><legend>Ripeti nei giorni</legend>
                      {weekdays.map((label, weekday) => {
                        const day = (weekday + 1) % 7;
                        return <label key={day}><input type="checkbox" checked={period.weekdays.includes(day)} onChange={event =>
                          editPeriod(period.key, 'weekdays', event.target.checked ? [...period.weekdays, day] : period.weekdays.filter(item => item !== day))}/>
                          {label}</label>;
                      })}
                    </fieldset>
                    {period.start_time && period.end_time && period.end_time < period.start_time && <p className={styles.hint}>La fascia termina il giorno seguente.</p>}
                    {!!preview?.periods.length && <details><summary>Anteprima delle fasce ({preview.periods.length})</summary>
                      <ul className={styles.occurrences}>{preview.periods.map(slot => <li key={vehiclePeriodStart(slot)}>{describeVehiclePeriod(slot)}</li>)}</ul>
                    </details>}
                  </>}
                  {preview?.message && period.start_date && period.end_date && <p className={styles.hint}>{preview.message}</p>}
                  {conflict && <p id={conflictId} className={styles.conflictMessage}>Scegli date al di fuori della manutenzione.</p>}
                </div>;
              })}
              {periodCount > maxVehiclePeriods && <p role="alert" className={styles.conflictMessage}>Hai selezionato {periodCount} periodi. Il massimo è {maxVehiclePeriods}.</p>}
              <button type="button" className={`button secondary ${styles.alignStart}`} disabled={draft.periods.length >= maxVehiclePeriods}
                onClick={addPeriod}><Plus size={16}/> Aggiungi periodo</button>
            </section>
          </>}
          {error && <p ref={errorRef} tabIndex={-1} className={`form-error ${styles.formAlert}`} role="alert">{error.text}</p>}
          {error?.conflict && <button type="button" className="button secondary" onClick={() => {
            close();
            if (identity.demo) setAssignments(localVehicleAssignments(today)); else router.refresh();
          }}>Scarta questa modifica e ricarica</button>}
        </fieldset>
        <footer className={`drawer-footer ${styles.drawerFooter}`}>
          {editing && !confirmRemove && <button type="button" className={`button secondary ${styles.remove}`} disabled={busy}
            onClick={() => { setError(null); setConfirmRemove(true); }}><Trash2 size={16}/> Rimuovi</button>}
          <button ref={cancelRemove} type="button" className="button secondary" disabled={busy} onClick={confirmRemove ? () => { setConfirmRemove(false); setError(null); } : close}>{confirmRemove ? 'Indietro' : 'Annulla'}</button>
          <button type="submit" className={`button ${confirmRemove ? styles.danger : 'primary'}`}
            disabled={busy || (!confirmRemove && (!hasDestinations || periodCount > maxVehiclePeriods || conflictingPeriods.size > 0))}>
            {busy ? 'Attendi…' : confirmRemove ? 'Conferma rimozione' : 'Salva assegnazione'}</button>
        </footer>
      </form>
    </Drawer>}
  </>;
}
