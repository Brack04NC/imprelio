'use client';

import { italianRegionOptions } from '@/lib/italian-regions';

import { useEffect, useId, useRef, useState, type FormEvent, type MouseEvent, type ReactNode } from 'react';
import { Plus, X } from 'lucide-react';
import { interventionAssignmentHoursError } from '@/lib/agenda';
import { actionSchema, jobKinds, jobLabels, jobStates, kindLabels, siteLabels, siteStates, type Action, type Client, type Identity, type Job, type Site } from '@/lib/domain';
import { ScheduleBlockError, type ScheduleBlock } from '@/lib/schedule-block';
import { ScheduleConflictError, type ScheduleConflictPayload } from '@/lib/schedule-conflicts';
import { InterventionResources, InterventionStaff } from './intervention-staff';
import { ScheduleBlockButtons, ScheduleBlockNotice } from './schedule-block-notice';
import { occupiedBookingBlock, scheduleAbsenceConfirmLabel, ScheduleConflictNotice } from './schedule-conflict-notice';
import scheduleStyles from './schedule-conflict-notice.module.css';
import styles from './editor.module.css';

function onBackdrop(event: MouseEvent<HTMLDialogElement>) {
  if (event.target !== event.currentTarget) return false;
  const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect();
  return event.clientX < left || event.clientX >= right || event.clientY < top || event.clientY >= bottom;
}

// React's autoFocus runs while the dialog is still closed. The native flag is read by showModal().
export function focusOnDialogOpen(field: HTMLElement | null) {
  if (field) field.autofocus = true;
}

export function Drawer({ title, children, onClose, busy = false, presentation = 'drawer' }: {
  title: string; children: ReactNode; onClose: () => void; busy?: boolean; presentation?: 'drawer' | 'popup';
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const pressedBackdrop = useRef(false);
  const titleId = useId();
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog className={presentation === 'popup' ? `drawer ${styles.popup}` : 'drawer'} ref={dialog} aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}
    onPointerDown={event => { pressedBackdrop.current = event.button === 0 && onBackdrop(event); }}
    onPointerCancel={() => { pressedBackdrop.current = false; }}
    onClick={event => {
      const outside = pressedBackdrop.current && onBackdrop(event);
      pressedBackdrop.current = false;
      if (outside && !busy) onClose();
    }}>
    <div className="drawer-inner">
      <header className="drawer-header"><h2 id={titleId}>{title}</h2><button type="button" className="icon-button" onClick={onClose} disabled={busy} aria-label="Chiudi"><X size={22}/></button></header>
      {children}
    </div>
  </dialog>;
}

export type SitePrefill = Pick<Site, 'name' | 'city' | 'address'> & { clientName: string };

type EditorProps = {
  editor: { type: 'site'; site?: Site; clientId?: string; prefill?: SitePrefill }
    | { type: 'job'; site: Pick<Site, 'id' | 'name'>; job?: Job }
    | { type: 'job'; sites: Pick<Site, 'id' | 'name' | 'city'>[] };
  clients: Client[]; today: string; defaultTime?: string; onClose: () => void; onDelete?: () => void;
  identity: Identity;
  save: (action: Action) => Promise<void>;
};
type JobAction = Extract<Action, { action: 'job' }>;

export function Editor({ editor, clients, today, defaultTime, onClose, onDelete, identity, save }: EditorProps) {
  const job = editor.type === 'job' && 'site' in editor ? editor.job : undefined;
  const site = editor.type === 'site' ? editor.site : undefined;
  const prefill = editor.type === 'site' ? editor.prefill : undefined;
  const preferredClientId = editor.type === 'site' ? editor.clientId || undefined : undefined;
  const clientName = prefill?.clientName.trim().slice(0, 140) ?? '';
  const clientMatch = clientName ? clients.find(client => client.name.toLocaleLowerCase('it') === clientName.toLocaleLowerCase('it')) : undefined;
  const [newClient, setNewClient] = useState(!clients.length || Boolean(prefill && !preferredClientId && !clientMatch && clientName));
  const [newClientName, setNewClientName] = useState(clientName);
  const [selectedClient, setSelectedClient] = useState(site?.client_id ?? preferredClientId ?? clientMatch?.id ?? '');
  const [selectedSite, setSelectedSite] = useState(editor.type === 'job'
    ? 'site' in editor ? editor.site.id : editor.sites.length === 1 ? editor.sites[0].id : '' : '');
  const [selectedStaff, setSelectedStaff] = useState(job?.assignee_ids ?? []);
  const [selectedEquipment, setSelectedEquipment] = useState(job?.equipment_ids ?? []);
  const [selectedVehicles, setSelectedVehicles] = useState(job?.vehicle_ids ?? []);
  const stableId = useRef<string>(job?.id ?? site?.id ?? '');
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [error, setError] = useState('');
  const [overlap, setOverlap] = useState<{ action: JobAction; conflict: ScheduleConflictPayload } | null>(null);
  const [block, setBlock] = useState<ScheduleBlock | null>(null);
  const submitButton = useRef<HTMLButtonElement>(null);
  const startTimeInput = useRef<HTMLInputElement>(null);
  const errorMessage = useRef<HTMLParagraphElement>(null);
  const needsHours = selectedStaff.length > 0 || selectedEquipment.length > 0 || selectedVehicles.length > 0;
  const title = editor.type === 'site' ? (site ? 'Modifica cantiere' : prefill ? 'Crea cantiere dal computo' : 'Nuovo cantiere') : (job ? 'Modifica intervento' : 'Aggiungi intervento');

  useEffect(() => { if (error) errorMessage.current?.focus(); }, [error]);

  function returnToEdit() {
    setOverlap(null);
    setBlock(null);
    setError('');
    requestAnimationFrame(() => (startTimeInput.current ?? submitButton.current)?.focus());
  }

  function requestClose() {
    if (overlap || block) returnToEdit();
    else onClose();
  }

  function readForm(form: Record<string, FormDataEntryValue>) {
    stableId.current ||= crypto.randomUUID();
    return editor.type === 'site'
      ? { ...form, action: 'site', id: stableId.current, client_id: newClient ? null : form.client_id || null,
        new_client: form.new_client || '', region_code: form.region_code || (site?.region_code ? null : undefined) }
      : { ...form, action: 'job', id: stableId.current, site_id: selectedSite, time: form.time || null,
        end_time: form.end_time || null, assignee_ids: selectedStaff,
        equipment_ids: selectedEquipment.length || job?.equipment_ids ? selectedEquipment : undefined,
        vehicle_ids: selectedVehicles.length || job?.vehicle_ids ? selectedVehicles : undefined };
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current || block) return;
    const raw = overlap ? { ...overlap.action, confirm_conflicts: overlap.conflict.token }
      : readForm(Object.fromEntries(new FormData(event.currentTarget)));
    const result = actionSchema.safeParse(raw);
    if (!result.success) {
      setError(result.error.issues.find(issue => ['time', 'end_time'].includes(String(issue.path[0])))?.message ?? 'Controlla i dati inseriti e riprova.');
      return;
    }
    if (result.data.action === 'job') {
      const validation = interventionAssignmentHoursError(result.data);
      if (validation) { setError(validation); return; }
    }
    inFlight.current = true;
    setBusy(true);
    setError('');
    try { await save(result.data); }
    catch (failure) {
      if (result.data.action === 'job' && failure instanceof ScheduleBlockError) {
        setOverlap(null);
        setBlock(failure.block);
      } else if (result.data.action === 'job' && failure instanceof ScheduleConflictError) {
        const occupied = occupiedBookingBlock(failure.conflict);
        if (occupied) {
          setOverlap(null);
          setBlock(occupied);
        } else setOverlap({ action: result.data, conflict: failure.conflict });
      } else setError(failure instanceof Error ? failure.message : 'Salvataggio non riuscito. Riprova.');
    }
    finally { inFlight.current = false; setBusy(false); }
  }

  const warning = overlap || block;
  return <Drawer title={block ? 'Attenzione' : overlap ? 'Verifica assenza parziale' : title} onClose={requestClose} busy={busy}>
    <form className="editor-form" noValidate={Boolean(warning)} onSubmit={submit}>
      <fieldset disabled={busy || Boolean(warning)} className="form-grid drawer-fields" style={warning ? { display: 'none' } : undefined}>
        {editor.type === 'site' ? <>
          {prefill && <p className="editor-context">Verifica i dati del computo e completa i campi mancanti. Il cantiere verrà selezionato nella scheda.</p>}
          <label>Nome cantiere <input ref={focusOnDialogOpen} name="name" required maxLength={120} defaultValue={site?.name ?? prefill?.name.slice(0, 120)} placeholder="Es. Palazzo Manzoni"/></label>
          <label>Comune <input name="city" required maxLength={100} defaultValue={site?.city ?? prefill?.city.slice(0, 100)} placeholder="Es. Milano"/></label>
          <label>Regione <select name="region_code" aria-label="Regione" defaultValue={site?.region_code ?? ''}>
            <option value="">Non impostata</option>{italianRegionOptions.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
          </select></label>
          <label>Indirizzo <input name="address" maxLength={200} defaultValue={site?.address ?? prefill?.address.slice(0, 200)} placeholder="Via e numero civico"/></label>
          <label>Stato <select name="status" defaultValue={site?.status ?? 'planned'}>{siteStates.map(value => <option key={value} value={value}>{siteLabels[value]}</option>)}</select></label>
          <label>Responsabile <input name="manager" maxLength={100} defaultValue={site?.manager} placeholder="Nome e cognome"/></label>
          <div className="client-input">
            {newClient ? <label>Nome del nuovo cliente <input name="new_client" required maxLength={140} value={newClientName} onChange={event => setNewClientName(event.target.value)} placeholder="Nome o ragione sociale" /></label>
              : <label>Cliente <select name="client_id" aria-label="Cliente" required value={selectedClient} onChange={event => setSelectedClient(event.target.value)}><option value="">Seleziona cliente</option>{clients.map(client => <option key={client.id} value={client.id}>{client.name}</option>)}</select></label>}
            {clients.length > 0 && <button type="button" className="button text-button" onClick={() => setNewClient(value => !value)}>{!newClient && <Plus size={16}/>} {newClient ? 'Scegli un cliente esistente' : 'Crea cliente'}</button>}
          </div>
        </> : <>
          {'site' in editor ? <p className="editor-context">{editor.site.name}</p> : <label>Cantiere
            <select ref={focusOnDialogOpen} name="site_id" required value={selectedSite} onChange={event => setSelectedSite(event.target.value)}>
              <option value="">Seleziona cantiere</option>
              {editor.sites.map(item => <option key={item.id} value={item.id}>{item.name} · {item.city}</option>)}
            </select>
          </label>}
          <label>Tipo di intervento <select ref={'site' in editor ? focusOnDialogOpen : undefined} name="kind" defaultValue={job?.kind ?? 'assembly'}>{jobKinds.map(value => <option key={value} value={value}>{kindLabels[value]}</option>)}</select></label>
          <label>Zona <input name="zone" maxLength={120} defaultValue={job?.zone} placeholder="Es. Facciata nord"/></label>
          <label>Data prevista <input name="due_date" type="date" required defaultValue={job?.due_date ?? today}/></label>
          <div className="form-pair">
            <label>Ora di inizio <input ref={startTimeInput} name="time" type="time" required={needsHours} defaultValue={job?.time?.slice(0, 5) ?? defaultTime ?? ''}/></label>
            <label>Ora di fine <input name="end_time" type="time" required={needsHours} defaultValue={job?.end_time?.slice(0, 5) ?? ''}/></label>
          </div>
          <InterventionStaff site={selectedSite} identity={identity} today={today} selected={selectedStaff} onChange={setSelectedStaff}/>
          <InterventionResources site={selectedSite} identity={identity} today={today} equipment={selectedEquipment} vehicles={selectedVehicles}
            onEquipment={setSelectedEquipment} onVehicles={setSelectedVehicles}/>
          <label>Stato <select name="status" defaultValue={job?.status ?? 'scheduled'}>{jobStates.map(value => <option key={value} value={value}>{jobLabels[value]}</option>)}</select></label>
          <label>Note <textarea name="notes" rows={4} maxLength={2000} defaultValue={job?.notes} placeholder="Indicazioni per l’intervento"/></label>
        </>}
        {!warning && error && <p ref={errorMessage} className="form-error" role="alert" tabIndex={-1}>{error}</p>}
      </fieldset>
      {warning && <div className="drawer-fields form-grid">
        {block ? <ScheduleBlockNotice block={block}/> : overlap && <ScheduleConflictNotice conflict={overlap.conflict}/>}
        {error && <p ref={errorMessage} className="form-error" role="alert" tabIndex={-1}>{error}</p>}
      </div>}
      <footer className="drawer-footer" style={warning ? { flexWrap: 'wrap' } : undefined}>
        {block ? <ScheduleBlockButtons onEdit={returnToEdit} onCancel={onClose}/> : <>
        {job && onDelete && !overlap && <button type="button" className="button text-button drawer-delete" disabled={busy} onClick={onDelete}>Elimina intervento</button>}
        <button type="button" className="button secondary" disabled={busy} onClick={requestClose}>{overlap ? 'Vai alla modifica' : 'Annulla'}</button>
        <button ref={submitButton} type="submit" className={`button primary ${overlap ? scheduleStyles.confirmButton : ''}`} disabled={busy}>
          {busy ? 'Salvataggio…' : overlap ? scheduleAbsenceConfirmLabel : `Salva ${editor.type === 'site' ? 'cantiere' : 'intervento'}`}
        </button></>}
      </footer>
    </form>
  </Drawer>;
}
