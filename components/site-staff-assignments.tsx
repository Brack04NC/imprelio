'use client';

import Link from 'next/link';
import { CalendarDays, Pencil, Plus, Trash2, Users, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { demoKey } from '@/lib/demo';
import { formatDate, type Identity } from '@/lib/domain';
import { operationsKey } from '@/lib/operations-demo';
import { maxSiteStaffPeriods, validateSiteStaffAssignment, type SiteStaffAssignment, type SiteStaffAssignmentAction,
  type SiteStaffAssignee, type SiteStaffData } from '@/lib/site-staff-assignments';
import { readLocalSiteStaffAssignments, siteStaffAssignmentsKey, writeLocalSiteStaffAssignment } from '@/lib/site-staff-assignments-demo';
import { demoTrashKey } from '@/lib/trash-storage';
import { parseStaffAvailabilityConflict, StaffAvailabilityError, type StaffAvailabilityConflict } from '@/lib/staff-availability';
import { assigneeGroups } from '@/lib/vehicle-assignments';
import { Drawer } from './editor';
import { StatusToast } from './feedback-toast';
import { orgLink } from './shell';
import { StaffAvailabilityNotice } from './staff-availability-notice';
import styles from './site-staff-assignments.module.css';

type Period = SiteStaffAssignment['periods'][number];
type DraftPeriod = Period & { key: string };

const sortedByName = (a: SiteStaffAssignee, b: SiteStaffAssignee) => a.title.localeCompare(b.title, 'it');
const dateLabel = (date: string) => formatDate(date, { day: 'numeric', month: 'short', year: 'numeric' });

function createPeriod(period: Period = { start_date: '', end_date: '' }): DraftPeriod {
  return { key: crypto.randomUUID(), ...period };
}

async function request<T>(url: string, options: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: 'no-store', ...options });
  const json = await response.json().catch(() => null);
  if (!response.ok || !json) {
    const conflict = parseStaffAvailabilityConflict(json?.conflict);
    if (conflict) throw new StaffAvailabilityError(conflict);
    throw new Error(json?.error || 'Impossibile completare l’operazione. Riprova.');
  }
  return json;
}

export function SiteStaffAssignments({ identity, siteId, today }: { identity: Identity; siteId: string; today: string }) {
  const [data, setData] = useState<SiteStaffData | null>(null);
  const [revision, setRevision] = useState(0);
  const [loadError, setLoadError] = useState('');
  const [editor, setEditor] = useState<SiteStaffAssignment | 'new' | null>(null);
  const [notice, setNotice] = useState('');
  const headingId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const newButton = useRef<HTMLButtonElement>(null);
  const url = '/api/assegnazioni-personale?' + new URLSearchParams({ azienda: identity.org.id, cantiere: siteId });

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const next = identity.demo ? readLocalSiteStaffAssignments(today, siteId)
          : await request<SiteStaffData>(url, { signal: controller.signal });
        if (!controller.signal.aborted) { setData(next); setLoadError(''); }
      } catch (failure) {
        if (!controller.signal.aborted) setLoadError(failure instanceof Error ? failure.message : 'Caricamento delle assegnazioni non riuscito.');
      }
    }
    function sync(event: StorageEvent) {
      if ([null, siteStaffAssignmentsKey, operationsKey, demoTrashKey, demoKey].includes(event.key)) void load();
    }
    void load();
    if (identity.demo) window.addEventListener('storage', sync);
    return () => { controller.abort(); window.removeEventListener('storage', sync); };
  }, [identity.demo, today, siteId, url, revision]);

  const members = new Map(data?.assignees.map(person => [person.id, person]));
  const assigned = new Set(data?.assignments.map(row => row.assignee_id));
  const choices = (data?.assignees ?? []).filter(person => !person.archived && !assigned.has(person.id)).sort(sortedByName);

  function open(value: SiteStaffAssignment | 'new', button: HTMLButtonElement) {
    trigger.current = button;
    setNotice('');
    setEditor(value);
  }

  function close() {
    setEditor(null);
    requestAnimationFrame(() => {
      if (trigger.current?.isConnected && !trigger.current.disabled) trigger.current.focus();
      else if (newButton.current && !newButton.current.disabled) newButton.current.focus();
      else heading.current?.focus();
    });
  }

  async function save(action: SiteStaffAssignmentAction) {
    if (identity.demo) {
      if (navigator.locks) await navigator.locks.request(siteStaffAssignmentsKey, () => writeLocalSiteStaffAssignment(today, action));
      else writeLocalSiteStaffAssignment(today, action);
      setData(readLocalSiteStaffAssignments(today, siteId));
    } else {
      const result = await request<{ assignment: SiteStaffAssignment | null }>(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(action),
      });
      const saved = result.assignment;
      if (action.action === 'save' && !saved) throw new Error('Il server non ha restituito l’assegnazione salvata.');
      setData(current => {
        if (!current) return current;
        const remaining = current.assignments.filter(item => item.id !== action.id);
        return { ...current, assignments: saved ? [saved, ...remaining] : remaining };
      });
    }
    setNotice(action.action === 'remove' ? 'Assegnazione rimossa.' : 'Assegnazione salvata.');
    close();
  }

  return <section className={`panel ${styles.panel}`} aria-labelledby={headingId}>
    <header className={`panel-header ${styles.header}`}>
      <div><h2 id={headingId} ref={heading} tabIndex={-1}>Personale assegnato</h2><p>Squadre, operai e dipendenti programmati in questo cantiere.</p></div>
      {data && !loadError && choices.length > 0 && <button ref={newButton} type="button" className="button secondary"
        aria-haspopup="dialog" onClick={event => open('new', event.currentTarget)}><Plus size={17} aria-hidden="true"/> Assegna personale</button>}
    </header>
    {loadError ? <div className={styles.message}><p role="alert">{loadError}</p><button type="button" className="button secondary"
      onClick={() => { setData(null); setLoadError(''); setRevision(value => value + 1); }}>Riprova</button></div>
      : !data ? <p className={styles.message} role="status">Caricamento assegnazioni…</p>
      : <>
        {data.assignments.length ? <ul className={styles.rows}>
          {data.assignments.map(row => {
            const person = members.get(row.assignee_id);
            const group = assigneeGroups.find(group => group.value === person?.group)?.singular;
            const name = person?.title || 'Risorsa non disponibile';
            return <li key={row.id} className={styles.row}>
              <Users size={19} className={styles.icon} aria-hidden="true"/>
              <div className={styles.details}><strong>{name}</strong>
                <p>{[group, person?.detail, person?.archived && 'Archiviata · Sola lettura'].filter(Boolean).join(' · ')}</p>
                <ul className={styles.periods} aria-label={`Periodi di ${name}`}>{row.periods.map(period => <li key={period.start_date + (period.start_time ?? '')}>
                  <CalendarDays size={14} aria-hidden="true"/><span><time dateTime={period.start_date}>{dateLabel(period.start_date)}</time>
                  {period.end_date !== period.start_date && <> – <time dateTime={period.end_date}>{dateLabel(period.end_date)}</time></>}
                  {period.start_time && <> · <time>{period.start_time}</time>–<time>{period.end_time}</time></>}</span>
                </li>)}</ul>
              </div>
              {person && !person.archived && <button type="button" className="button secondary" aria-label={`Modifica assegnazione di ${name}`} aria-haspopup="dialog"
                onClick={event => open(row, event.currentTarget)}><Pencil size={15} aria-hidden="true"/> Modifica</button>}
            </li>;
          })}
        </ul> : <div className={styles.message}>
          <p>Nessuna assegnazione per questo cantiere.</p>
        </div>}
        {!choices.length && <div className={styles.message}>
          {data.assignees.some(person => !person.archived) ? <p>Per aggiungere un periodo a una risorsa già assegnata, scegli Modifica.</p>
            : <p>Per un’assegnazione serve una persona o una squadra attiva.</p>}
          <Link className="button secondary" href={orgLink('/gestione/personale', identity)}>Apri Personale e squadre</Link>
        </div>}
      </>}
    {editor && data && <AssignmentEditor assignment={editor === 'new' ? undefined : editor}
      person={editor === 'new' ? undefined : members.get(editor.assignee_id)} siteId={siteId} today={today} orgId={identity.org.id}
      choices={choices} onClose={close} onSave={save} onReload={() => {
        setEditor(null); setData(null); setLoadError(''); setRevision(value => value + 1);
        requestAnimationFrame(() => heading.current?.focus());
      }}/>}
    <StatusToast text={notice} onClose={() => setNotice('')}/>
  </section>;
}

function AssignmentEditor({ assignment, person, choices, siteId, today, orgId, onClose, onSave, onReload }: {
  assignment?: SiteStaffAssignment; person?: SiteStaffAssignee; choices: SiteStaffAssignee[]; siteId: string; today: string; orgId: string;
  onClose: () => void; onSave: (action: SiteStaffAssignmentAction) => Promise<void>; onReload: () => void;
}) {
  const [id] = useState(() => assignment?.id ?? crypto.randomUUID());
  const [assigneeId, setAssigneeId] = useState(assignment?.assignee_id ?? '');
  const [periods, setPeriods] = useState(() => assignment ? assignment.periods.map(createPeriod) : [createPeriod({ start_date: today, end_date: today })]);
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; reload: boolean; conflict?: StaffAvailabilityConflict } | null>(null);
  const locked = useRef(false);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const periodFocus = useRef('');
  const keepButton = useRef<HTMLButtonElement>(null);
  const removeButton = useRef<HTMLButtonElement>(null);
  const unavailable = Boolean(assignment && (!person || person.archived));
  useEffect(() => { if (error) errorRef.current?.focus(); }, [error]);
  useEffect(() => { if (removing) keepButton.current?.focus(); }, [removing]);
  useEffect(() => {
    if (periodFocus.current) document.getElementById(periodFocus.current)?.focus();
    periodFocus.current = '';
  }, [periods]);

  function update(key: string, field: keyof Period, value: string) {
    setPeriods(rows => rows.map(row => {
      if (row.key !== key) return row;
      if (field === 'start_date' && (!row.end_date || row.start_date === row.end_date)) return { ...row, start_date: value, end_date: value };
      return { ...row, [field]: field.endsWith('_time') ? value || undefined : value };
    }));
    setError(null);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (locked.current) return;
    locked.current = true;
    setError(null);
    setBusy(true);
    let writing = false;
    try {
      const target = { id, site_id: siteId, expected_updated_at: assignment?.updated_at ?? null };
      const action = validateSiteStaffAssignment(removing ? { ...target, action: 'remove' } : {
        ...target, action: 'save', assignee_id: assigneeId, periods: periods.map(({ key: _, ...period }) => period),
      });
      writing = true;
      await onSave(action);
    } catch (failure) {
      if (failure instanceof StaffAvailabilityError) setError({ text: failure.message, reload: false, conflict: failure.conflict });
      else setError({ text: failure instanceof Error ? failure.message : 'Salvataggio non riuscito. Riprova.', reload: writing });
    } finally { locked.current = false; setBusy(false); }
  }

  const title = removing ? 'Rimuovi assegnazione' : assignment ? 'Modifica assegnazione' : 'Assegna personale';
  return <Drawer title={title} onClose={onClose} busy={busy}>
    <form className="editor-form" onSubmit={submit}>
      <fieldset className="form-grid drawer-fields" disabled={busy}>
        {removing ? <p>Rimuovere l’assegnazione di <strong>{person?.title ?? 'questa risorsa'}</strong> e tutti i suoi periodi da questo cantiere?</p>
          : <>
            {assignment ? <p className="editor-context">{person?.title ?? 'Risorsa non disponibile'}</p>
              : <label>Persona o squadra<select autoFocus required value={assigneeId} onChange={event => { setAssigneeId(event.target.value); setError(null); }}>
                <option value="">Seleziona una risorsa</option>
                {assigneeGroups.map(group => {
                  const groupChoices = choices.filter(person => person.group === group.value);
                  return groupChoices.length > 0 && <optgroup key={group.value} label={group.label}>{groupChoices.map(person =>
                    <option key={person.id} value={person.id}>{[person.title, person.detail].filter(Boolean).join(' · ')}</option>)}</optgroup>;
                })}
              </select></label>}
            {unavailable && <p className={styles.hint}>La risorsa non è disponibile. I periodi sono in sola lettura.</p>}
            {periods.map((period, index) => <fieldset key={period.key} className={styles.period} disabled={unavailable}>
              <legend>Periodo {index + 1}</legend>
              <div className={styles.dates}>
                <label>Dal<input id={period.key} type="date" required min="0001-01-01" max="9999-12-31" value={period.start_date}
                  onChange={event => update(period.key, 'start_date', event.target.value)}/></label>
                <label>Al<input type="date" required min={period.start_date || '0001-01-01'} max="9999-12-31" value={period.end_date}
                  onChange={event => update(period.key, 'end_date', event.target.value)}/></label>
              </div>
              {((period.start_date && period.start_date === period.end_date) || period.start_time || period.end_time) &&
                <div className={styles.dates}>
                  <label>Inizio (facoltativo)<input type="time" value={period.start_time ?? ''}
                    onChange={event => update(period.key, 'start_time', event.target.value)}/></label>
                  <label>Fine (facoltativa)<input type="time" value={period.end_time ?? ''}
                    onChange={event => update(period.key, 'end_time', event.target.value)}/></label>
                </div>}
              {!unavailable && periods.length > 1 && <button type="button" className="button text-button" aria-label={`Rimuovi periodo ${index + 1}`} onClick={() => {
                const next = periods.filter(row => row.key !== period.key);
                periodFocus.current = next[Math.min(index, next.length - 1)].key;
                setPeriods(next); setError(null);
              }}><X size={15} aria-hidden="true"/> Rimuovi periodo</button>}
            </fieldset>)}
            {!unavailable && <button type="button" className={`button secondary ${styles.add}`} disabled={periods.length >= maxSiteStaffPeriods} onClick={() => {
              const next = createPeriod();
              periodFocus.current = next.key;
              setPeriods(rows => [...rows, next]); setError(null);
            }}><Plus size={16} aria-hidden="true"/> Aggiungi periodo</button>}
            {periods.length >= maxSiteStaffPeriods && <p className={styles.hint}>Hai raggiunto il limite di {maxSiteStaffPeriods} periodi.</p>}
          </>}
        {error?.conflict ? <StaffAvailabilityNotice conflict={error.conflict} orgId={orgId}/>
          : error && <div><p className="form-error" ref={errorRef} tabIndex={-1} role="alert">{error.text}</p>
            {error.reload && <button type="button" className="button text-button" onClick={onReload}>Chiudi e aggiorna elenco</button>}</div>}
      </fieldset>
      <footer className={`drawer-footer ${styles.footer}`}>
        {removing ? <>
          <button type="button" className="button secondary" ref={keepButton} disabled={busy} onClick={() => {
            setRemoving(false); setError(null); requestAnimationFrame(() => removeButton.current?.focus());
          }}>Annulla</button>
          <button type="submit" disabled={busy || unavailable} className={`button ${styles.danger}`}>{busy ? 'Rimozione…' : 'Conferma rimozione'}</button>
        </> : <>
          {assignment && !unavailable && <button type="button" ref={removeButton} className={`button text-button ${styles.remove}`} disabled={busy}
            onClick={() => { setRemoving(true); setError(null); }}><Trash2 size={16} aria-hidden="true"/> Rimuovi assegnazione</button>}
          <button type="button" className="button secondary" disabled={busy} onClick={onClose}>{unavailable ? 'Chiudi' : 'Annulla'}</button>
          {!unavailable && <button type="submit" className="button primary" disabled={busy}>{busy ? 'Salvataggio…' : 'Salva assegnazione'}</button>}
        </>}
      </footer>
    </form>
  </Drawer>;
}
