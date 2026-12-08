'use client';

import { CalendarClock, HardHat, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { demoKey } from '@/lib/demo';
import { formatDate, plusDays, romeDate, type Identity } from '@/lib/domain';
import { notifyUrgentChanges } from '@/lib/notification-changes';
import {
  formatScaffoldArea, formatScaffoldMoney, maxScaffoldExtensions, parseScaffoldArea, parseScaffoldRate,
  scaffoldExpiry, scaffoldMonthlyCents, scaffoldRecordSchema, scaffoldStatus, validateScaffoldAction,
  type ScaffoldAction, type ScaffoldRecord,
} from '@/lib/site-scaffolds';
import { readLocalScaffolds, scaffoldStorageKey, writeLocalScaffold } from '@/lib/site-scaffolds-demo';
import { demoTrashKey } from '@/lib/trash-storage';
import { Drawer, focusOnDialogOpen } from './editor';
import { StatusToast } from './feedback-toast';
import { useRomeToday } from './use-rome-today';
import styles from './site-scaffold-register.module.css';

type Filter = 'all' | 'planned' | 'mounted' | 'dismantled' | 'removed';
type Editor = { kind: 'new' } | { kind: 'edit' | 'extend' | 'remove' | 'restore'; record: ScaffoldRecord };
const statusLabels = { planned: 'Da montare', mounted: 'Montato', dismantled: 'Smontato' };
const expiryLabels = { overdue: 'Noleggio scaduto', due: 'Scade oggi', soon: 'In scadenza' };

class RegisterError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

async function registerRequest(url: string, options: RequestInit) {
  const response = await fetch(url, { cache: 'no-store', ...options });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    throw new RegisterError(result?.error || 'Impossibile completare l’operazione. Riprova.', response.status);
  }
  return result;
}

function RecordDate({ value }: { value: string }) {
  return <time dateTime={value}>{formatDate(value, { day: 'numeric', month: 'short', year: 'numeric' })}</time>;
}

export function SiteScaffoldRegister({ identity, siteId, today: initialToday }: { identity: Identity; siteId: string; today: string }) {
  const today = useRomeToday(initialToday);
  const search = useSearchParams();
  const parsedLink = scaffoldRecordSchema.shape.id.safeParse(search.get('ponteggio'));
  const linkedId = parsedLink.success ? parsedLink.data : null;
  const headingId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const focusedLink = useRef<string | null>(null);
  const [records, setRecords] = useState<ScaffoldRecord[] | null>(null);
  const [filterSelection, setFilterSelection] = useState<{ link: string | null; value: Filter } | null>(null);
  const [revision, setRevision] = useState(0);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [loadError, setLoadError] = useState('');
  const [notice, setNotice] = useState('');
  const orgId = identity.org.id;
  const url = '/api/registro-ponteggi?' + new URLSearchParams({ azienda: orgId, cantiere: siteId });
  const linkedRecord = linkedId ? records?.find(row => row.id === linkedId) : undefined;
  const filter = filterSelection?.link === linkedId ? filterSelection.value : linkedRecord?.removed_at ? 'removed' : 'all';
  const setFilter = (value: Filter) => setFilterSelection({ link: linkedId, value });

  useEffect(() => {
    if (!linkedId) focusedLink.current = null;
    if (!linkedId || !linkedRecord || loadError || focusedLink.current === linkedId) return;
    const frame = requestAnimationFrame(() => {
      const row = document.getElementById('ponteggio-' + linkedId);
      if (!row) return;
      focusedLink.current = linkedId;
      row.focus({ preventScroll: true });
      row.scrollIntoView({ block: 'start' });
    });
    return () => cancelAnimationFrame(frame);
  }, [linkedId, linkedRecord, loadError, filter]);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const next = identity.demo ? readLocalScaffolds(orgId, today, siteId)
          : scaffoldRecordSchema.array().parse((await registerRequest(url, { signal: controller.signal })).records);
        if (!controller.signal.aborted) {
          setRecords(next);
          setLoadError('');
        }
      } catch (error) {
        if (!controller.signal.aborted) setLoadError(error instanceof RegisterError ? error.message : 'Impossibile leggere il registro del cantiere.');
      }
    }
    function sync(event: StorageEvent) {
      if ([null, scaffoldStorageKey(orgId), demoKey, demoTrashKey].includes(event.key)) void load();
    }
    void load();
    if (identity.demo) window.addEventListener('storage', sync);
    return () => { controller.abort(); window.removeEventListener('storage', sync); };
  }, [identity.demo, orgId, siteId, today, url, revision]);

  const available = records?.filter(row => !row.removed_at) ?? [];
  const mounted = available.filter(row => scaffoldStatus(row) === 'mounted');
  const mountedArea = mounted.reduce((sum, row) => sum + row.area_hundredths, 0);
  const attention = available.filter(row => {
    const expiry = scaffoldExpiry(row, today);
    return expiry === 'overdue' || expiry === 'due' || expiry === 'soon';
  });
  const visible = (filter === 'removed' ? records?.filter(row => Boolean(row.removed_at)) ?? []
    : available.filter(row => filter === 'all' || scaffoldStatus(row) === filter))
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at) || a.label.localeCompare(b.label, 'it'));

  function open(next: Editor, origin: HTMLElement) {
    trigger.current = origin;
    setNotice('');
    setEditor(next);
  }

  function close(focusHeading = false) {
    setEditor(null);
    requestAnimationFrame(() => {
      const current = trigger.current;
      if (!focusHeading && current?.isConnected) current.focus();
      else heading.current?.focus();
    });
  }

  function refresh() {
    setLoadError('');
    setRecords(null);
    setRevision(value => value + 1);
  }

  async function save(action: ScaffoldAction) {
    const saved = identity.demo ? await writeLocalScaffold(orgId, today, siteId, action)
      : scaffoldRecordSchema.parse((await registerRequest(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(action),
      })).record);
    setRecords(rows => [saved, ...(rows ?? []).filter(row => row.id !== saved.id)]);
    notifyUrgentChanges(orgId);
    const messages = {
      save: 'Registrazione salvata.',
      extend: 'Proroga registrata.',
      remove: 'Registrazione rimossa. Puoi ripristinarla da Rimossi.',
      restore: 'Registrazione ripristinata.',
    };
    setNotice(messages[action.action]);
    if (action.action === 'restore' || action.action === 'save') setFilter('all');
    close(action.action === 'remove' || action.action === 'restore');
  }

  return <section id="registro-ponteggi" tabIndex={-1} className={`panel ${styles.panel}`} aria-labelledby={headingId}>
    <header className={`panel-header ${styles.header}`}>
      <h2 id={headingId} ref={heading} tabIndex={-1}>Registro ponteggi e noleggi per cantiere</h2>
      {records && !loadError && <button className="button secondary" type="button" aria-haspopup="dialog"
        onClick={event => open({ kind: 'new' }, event.currentTarget)}><Plus size={17} aria-hidden="true"/> Registra ponteggio</button>}
    </header>
    {loadError ? <div className={styles.state}>
      <p role="alert">{loadError}</p><button className="button secondary" type="button" onClick={refresh}>Riprova</button>
    </div> : !records ? <p className={styles.state} role="status">Caricamento del registro…</p> : <>
      {linkedId && !linkedRecord && <p className={styles.state} role="status">La registrazione richiesta non è disponibile in questo cantiere.</p>}
      {available.length > 0 && <dl className={styles.summary}>
        <div><dt>Superficie montata</dt><dd>{formatScaffoldArea(mountedArea)} m²</dd></div>
        <div><dt>Ponteggi montati</dt><dd>{mounted.length}</dd></div>
        <div><dt>Noleggi con scadenza entro 7 giorni o scaduti</dt><dd>{attention.length}</dd></div>
      </dl>}
      {records.length > 0 && <div className={styles.filter}>
        <label htmlFor={headingId + '-filtro'}>Mostra</label>
        <select id={headingId + '-filtro'} value={filter} onChange={event => setFilter(event.target.value as Filter)}>
          <option value="all">Tutti i ponteggi</option>
          <option value="planned">Da montare</option>
          <option value="mounted">Montati</option>
          <option value="dismantled">Smontati</option>
          <option value="removed">Rimossi</option>
        </select>
      </div>}
      {visible.length > 0 ? <ul className={styles.records} role="list">
        {visible.map(row => <RecordCard key={row.id} record={row} today={today} linked={row.id === linkedId} onOpen={open}/>)}
      </ul> : <p className={styles.state}>{filter !== 'all' || records.length > 0
        ? 'Nessuna registrazione corrisponde al filtro.'
        : 'Il registro è vuoto. Aggiungi un ponteggio oppure un noleggio con Registra ponteggio.'}</p>}
    </>}
    {editor && <RegisterEditor editor={editor} today={today} onSave={save} onClose={close}
      onReload={() => { close(true); refresh(); }}/>}
    <StatusToast text={notice} onClose={() => setNotice('')}/>
  </section>;
}

function RecordCard({ record, today, linked, onOpen }: {
  record: ScaffoldRecord;
  today: string;
  linked: boolean;
  onOpen: (editor: Editor, origin: HTMLElement) => void;
}) {
  const status = scaffoldStatus(record);
  const expiry = scaffoldExpiry(record, today);
  const attention = expiry && expiry !== 'upcoming' ? expiry : null;
  const canExtend = record.rental_end_on !== null && record.rental_end_on < '9999-12-31'
    && status !== 'dismantled' && record.extensions.length < maxScaffoldExtensions;
  const monthlyAmount = scaffoldMonthlyCents(record);
  const recordId = 'ponteggio-' + record.id;

  return <li id={recordId} className={styles.record} data-linked={linked || undefined}
    tabIndex={linked ? -1 : undefined} aria-labelledby={linked ? recordId + '-label' : undefined}>
    <header className={styles.recordHeader}>
      <div className={styles.recordHeading}><HardHat size={20} aria-hidden="true"/>
        <div><h3 id={linked ? recordId + '-label' : undefined}>{record.label}</h3><span>{formatScaffoldArea(record.area_hundredths)} m²</span></div>
      </div>
      <div className={styles.badges}>
        <span data-state={status}>{statusLabels[status]}</span>
        {record.removed_at ? <span data-state="removed">Rimosso</span>
          : attention && <span data-state={attention}>{expiryLabels[attention]}</span>}
      </div>
    </header>
    <dl className={styles.dates}>
      {record.planned_mount_on && <div><dt>Montaggio previsto</dt><dd><RecordDate value={record.planned_mount_on}/></dd></div>}
      {record.mounted_on && <div><dt>Montaggio effettivo</dt><dd><RecordDate value={record.mounted_on}/></dd></div>}
      {record.dismantled_on && <div><dt>Smontaggio effettivo</dt><dd><RecordDate value={record.dismantled_on}/></dd></div>}
      {record.rental_start_on && <div><dt>Inizio noleggio</dt><dd><RecordDate value={record.rental_start_on}/></dd></div>}
      {record.rental_end_on && <div><dt>Fine noleggio</dt><dd><RecordDate value={record.rental_end_on}/></dd></div>}
      {record.monthly_rate_cents !== null && <div><dt>Tariffa mensile</dt><dd>{formatScaffoldMoney(record.monthly_rate_cents)} / m²</dd></div>}
      {monthlyAmount !== null && <div><dt>Canone mensile indicativo</dt><dd>{formatScaffoldMoney(monthlyAmount)}</dd></div>}
    </dl>
    {record.notes && <p className={styles.notes}>{record.notes}</p>}
    {record.extensions.length > 0 && <details className={styles.history}>
      <summary>Proroghe ({record.extensions.length})</summary>
      <ol>{record.extensions.map((extension, index) => <li key={extension.end_on} value={index + 1}>
        <span>Da <RecordDate value={extension.previous_end_on}/> a <RecordDate value={extension.end_on}/></span>
        <small>Registrata il <RecordDate value={romeDate(new Date(extension.extended_at))}/></small>
        {extension.note && <p className={styles.notes}>{extension.note}</p>}
      </li>)}</ol>
    </details>}
    <div className={styles.actions}>
      {record.removed_at ? <button className="button secondary" type="button" aria-label={`Ripristina ${record.label}`} aria-haspopup="dialog"
        onClick={event => onOpen({ kind: 'restore', record }, event.currentTarget)}><RotateCcw size={16} aria-hidden="true"/> Ripristina</button>
        : <>
          <button className="button secondary" type="button" aria-label={`Modifica ${record.label}`} aria-haspopup="dialog"
            onClick={event => onOpen({ kind: 'edit', record }, event.currentTarget)}><Pencil size={15} aria-hidden="true"/> Modifica</button>
          {canExtend && <button className="button secondary" type="button" aria-label={`Proroga il noleggio di ${record.label}`} aria-haspopup="dialog"
            onClick={event => onOpen({ kind: 'extend', record }, event.currentTarget)}><CalendarClock size={16} aria-hidden="true"/> Proroga</button>}
          <button className={`button text-button ${styles.remove}`} type="button" aria-label={`Rimuovi ${record.label}`} aria-haspopup="dialog"
            onClick={event => onOpen({ kind: 'remove', record }, event.currentTarget)}><Trash2 size={16} aria-hidden="true"/> Rimuovi</button>
        </>}
    </div>
  </li>;
}

function RegisterEditor({ editor, today, onClose, onSave, onReload }: {
  editor: Editor;
  today: string;
  onClose: () => void;
  onSave: (action: ScaffoldAction) => Promise<void>;
  onReload: () => void;
}) {
  const record = editor.kind === 'new' ? null : editor.record;
  const [id] = useState(() => record?.id ?? crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [canReload, setCanReload] = useState(false);
  const pending = useRef(false);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const hasExtensions = Boolean(record?.extensions.length);
  const edit = editor.kind === 'new' || editor.kind === 'edit';
  const titles = { new: 'Registra ponteggio', edit: 'Modifica ponteggio', extend: 'Proroga noleggio', remove: 'Conferma rimozione', restore: 'Ripristina registrazione' };
  const labels = { new: 'Salva registrazione', edit: 'Salva modifiche', extend: 'Registra proroga', remove: 'Conferma rimozione', restore: 'Ripristina' };
  useEffect(() => { if (error) errorRef.current?.focus(); }, [error]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    const form = new FormData(event.currentTarget);
    const field = (name: string) => String(form.get(name) ?? '').trim();
    const version = { id, expected_updated_at: record?.updated_at ?? null };
    pending.current = true;
    setBusy(true);
    setError('');
    setCanReload(false);
    let writing = false;
    try {
      const action = validateScaffoldAction(edit ? {
        ...version, action: 'save', label: field('label'), area_hundredths: parseScaffoldArea(field('area')),
        planned_mount_on: field('planned_mount_on') || null, mounted_on: field('mounted_on') || null,
        dismantled_on: field('dismantled_on') || null,
        rental_start_on: hasExtensions ? record?.rental_start_on : field('rental_start_on') || null,
        rental_end_on: hasExtensions ? record?.rental_end_on : field('rental_end_on') || null,
        monthly_rate_cents: field('rate') ? parseScaffoldRate(field('rate')) ?? -1 : null, notes: field('notes'),
      } : editor.kind === 'extend' ? {
        ...version, action: 'extend', end_on: field('end_on'), note: field('note'),
      } : { ...version, action: editor.kind }, today);
      writing = true;
      await onSave(action);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Salvataggio non riuscito. Riprova.');
      if (writing && (!(failure instanceof RegisterError) || failure.status === 409)) setCanReload(true);
    } finally { pending.current = false; setBusy(false); }
  }

  return <Drawer title={titles[editor.kind]} onClose={onClose} busy={busy}>
    <form className="editor-form" onSubmit={submit}>
      <fieldset className="form-grid drawer-fields" disabled={busy}>
        {edit ? <>
          <label>Zona o facciata<input name="label" required maxLength={160} defaultValue={record?.label}
            placeholder="Es. Facciata su via Roma" ref={focusOnDialogOpen}/></label>
          <label>Superficie (m²)<input name="area" inputMode="decimal" required maxLength={16}
            defaultValue={record ? String(record.area_hundredths / 100).replace('.', ',') : ''}/></label>
          <fieldset className={styles.fieldGroup}>
            <legend>Montaggio e smontaggio</legend>
            <div className={styles.dateFields}>
              <label>Montaggio previsto<input name="planned_mount_on" type="date" defaultValue={record?.planned_mount_on ?? ''}/></label>
              <label>Montaggio effettivo<input name="mounted_on" type="date" max={today} defaultValue={record?.mounted_on ?? ''}/></label>
              <label>Smontaggio effettivo<input name="dismantled_on" type="date" max={today} defaultValue={record?.dismantled_on ?? ''}/></label>
            </div>
          </fieldset>
          <fieldset className={styles.fieldGroup}>
            <legend>Noleggio</legend>
            <div className={styles.dateFields}>
              <label>Inizio noleggio<input name="rental_start_on" type="date" disabled={hasExtensions} defaultValue={record?.rental_start_on ?? ''}/></label>
              <label>Fine noleggio<input name="rental_end_on" type="date" disabled={hasExtensions} defaultValue={record?.rental_end_on ?? ''}/></label>
            </div>
            <p className={styles.hint}>{hasExtensions ? 'Per aggiornare la scadenza con una nuova data, usa Proroga.' : 'Per registrare un noleggio, indica entrambe le date.'}</p>
            <label>Tariffa mensile (€/m²)<input name="rate" inputMode="decimal" maxLength={14}
              defaultValue={record?.monthly_rate_cents != null ? String(record.monthly_rate_cents / 100).replace('.', ',') : ''}/></label>
          </fieldset>
          <label>Note<textarea name="notes" rows={3} maxLength={2000} defaultValue={record?.notes}/></label>
        </> : editor.kind === 'extend' ? <>
          {editor.record.rental_end_on && <p>Scadenza attuale di <strong>{editor.record.label}</strong> il <RecordDate value={editor.record.rental_end_on}/>.</p>}
          <label>Nuova fine noleggio<input name="end_on" type="date" required max="9999-12-31"
            min={editor.record.rental_end_on ? plusDays(editor.record.rental_end_on, 1) : undefined} ref={focusOnDialogOpen}/></label>
          <label>Nota sulla proroga<textarea name="note" rows={3} maxLength={500}/></label>
        </> : <p>{editor.kind === 'remove'
          ? <>Rimuovere <strong>{record!.label}</strong> dal registro? La registrazione resta disponibile in Rimossi.</>
          : <>Ripristinare <strong>{record!.label}</strong> nel registro di questo cantiere?</>}</p>}
        {error && <p className="form-error" ref={errorRef} tabIndex={-1} role="alert">{error}</p>}
        {canReload && <button className="button secondary" type="button" onClick={onReload}>Chiudi e aggiorna il registro</button>}
      </fieldset>
      <footer className={`drawer-footer ${styles.footer}`}>
        <button className="button secondary" type="button" onClick={onClose} disabled={busy}
          ref={editor.kind === 'remove' || editor.kind === 'restore' ? focusOnDialogOpen : undefined}>Annulla</button>
        <button className={`button ${editor.kind === 'remove' ? styles.danger : 'primary'}`} type="submit" disabled={busy}>
          {busy ? 'Operazione in corso…' : labels[editor.kind]}
        </button>
      </footer>
    </form>
  </Drawer>;
}
