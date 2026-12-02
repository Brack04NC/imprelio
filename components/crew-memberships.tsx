'use client';

import Link from 'next/link';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { AttendancePerson } from '@/lib/attendance';
import { crewMembershipCovers, crewProfile, validateCrewMembershipAction, type CrewMembership, type CrewMembershipAction, type CrewProfile } from '@/lib/crew-memberships';
import { crewMembershipsKey, readLocalCrewMemberships, writeLocalCrewMembership } from '@/lib/crew-memberships-demo';
import { formatDate, type Identity } from '@/lib/domain';
import { notifyUrgentChanges } from '@/lib/notification-changes';
import { localOperations, operationsKey } from '@/lib/operations-demo';
import { canManageRoster } from '@/lib/organization-roles';
import { demoTrashKey } from '@/lib/trash-storage';
import { Drawer, focusOnDialogOpen } from './editor';
import { orgLink } from './shell';
import { useRomeToday } from './use-rome-today';
import styles from './crew-memberships.module.css';

type EditorSelection = { action: 'save'; entry?: CrewMembership } | { action: 'remove'; entry: CrewMembership };
type Roster = { crew: CrewProfile | null; entries: CrewMembership[]; people: AttendancePerson[] };

const dateOptions = { day: '2-digit', month: '2-digit', year: 'numeric' } as const;

async function saveCloud(org: string, action: CrewMembershipAction): Promise<CrewMembership | null> {
  const response = await fetch('/api/componenti-squadre?' + new URLSearchParams({ azienda: org }), {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(action),
  });
  const result = await response.json().catch(() => null) as { entry: CrewMembership | null; error?: string } | null;
  if (!response.ok || !result) throw new Error(result?.error || 'Operazione non riuscita. Riprova.');
  return result.entry;
}

export function CrewMemberships({ identity, today: initialToday, crewId, initialCrew, initialEntries, initialPeople }: {
  identity: Identity; today: string; crewId: string; initialCrew: CrewProfile | null;
  initialEntries: CrewMembership[]; initialPeople: AttendancePerson[];
}) {
  const today = useRomeToday(initialToday);
  const router = useRouter();
  const [roster, setRoster] = useState<Roster>({ crew: initialCrew, entries: initialEntries, people: initialPeople });
  const [ready, setReady] = useState(!identity.demo);
  const [selection, setSelection] = useState<EditorSelection | null>(null);
  const [notice, setNotice] = useState('');
  const trigger = useRef<HTMLElement | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (!identity.demo) {
      setRoster({ crew: initialCrew, entries: initialEntries, people: initialPeople });
      return;
    }
    function sync() {
      const operations = localOperations(today, 'personale');
      const crew = operations.find(record => record.id === crewId);
      const people = operations.flatMap(({ id, title, kind, archived }) =>
        kind === 'employee' || kind === 'worker' ? [{ id, name: title, kind, archived }] : []);
      setRoster({ crew: crew ? crewProfile(crew) : null, people, entries: readLocalCrewMemberships(today, crewId) });
      setReady(true);
    }
    sync();
    function onStorage(event: StorageEvent) {
      if ([crewMembershipsKey, operationsKey, demoTrashKey, null].includes(event.key)) sync();
    }
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [identity.demo, crewId, today, initialCrew, initialEntries, initialPeople]);

  const { crew, entries, people } = roster;
  const editable = crew && !crew.archived && canManageRoster(identity.org.role);
  const activePeople = people.filter(person => !person.archived).sort((a, b) => a.name.localeCompare(b.name, 'it'));
  const byPerson = new Map(people.map(person => [person.id, person]));
  const sortedEntries = [...entries].sort((a, b) => Number(crewMembershipCovers(b, today)) - Number(crewMembershipCovers(a, today))
    || b.start_date.localeCompare(a.start_date) || (byPerson.get(a.person_id)?.name ?? '').localeCompare(byPerson.get(b.person_id)?.name ?? '', 'it'));
  const back = orgLink('/gestione/personale?tipo=crew', identity);

  function open(editor: EditorSelection, opener: HTMLElement) {
    trigger.current = opener;
    setNotice('');
    setSelection(editor);
  }

  function close() {
    setSelection(null);
    requestAnimationFrame(() => (trigger.current?.isConnected ? trigger.current : heading.current)?.focus());
  }

  async function persist(action: CrewMembershipAction) {
    const saved = identity.demo ? writeLocalCrewMembership(today, action) : await saveCloud(identity.org.id, action);
    setRoster(current => ({ ...current, entries: [...current.entries.filter(entry => entry.id !== action.id), ...(saved ? [saved] : [])] }));
    close();
    setNotice(saved ? 'Periodo salvato.' : 'Periodo eliminato.');
    notifyUrgentChanges(identity.org.id);
    if (!identity.demo) router.refresh();
  }

  if (!ready) return <p role="status">Caricamento componenti…</p>;
  return <>
    <header className="page-header">
      <div className={styles.title}>
        <Link href={back}>Squadre</Link>
        <h1 ref={heading} tabIndex={-1}>Componenti della squadra</h1>
        {crew && <p>{crew.name} · {crew.kind === 'internal' ? 'Interna' : 'Esterna'}{crew.archived && ' · Archiviata'}</p>}
      </div>
      {editable && activePeople.length > 0 && <button className="button primary" type="button" aria-haspopup="dialog"
        onClick={event => open({ action: 'save' }, event.currentTarget)}><Plus size={18} aria-hidden="true"/> Aggiungi componente</button>}
    </header>
    {notice && <p className={styles.notice} role="status">{notice}</p>}
    {crew ? <section className="panel" aria-label="Periodi in squadra">
      {sortedEntries.length > 0 ? <ul className={styles.roster} role="list">{sortedEntries.map(entry => {
        const person = byPerson.get(entry.person_id);
        const state = !person || person.archived ? 'Anagrafica non attiva' : crewMembershipCovers(entry, today) ? 'In squadra'
          : entry.start_date > today ? 'In programma' : 'Concluso';
        return <li className={styles.entry} key={entry.id}>
          <div className={styles.entryInfo}>
            <h2>{person?.name ?? 'Persona rimossa'}</h2>
            <p>Dal <time dateTime={entry.start_date}>{formatDate(entry.start_date, dateOptions)}</time>
              {entry.end_date ? <> al <time dateTime={entry.end_date}>{formatDate(entry.end_date, dateOptions)}</time></> : ' · Senza data di uscita'}
            </p>
            <span className={styles.state}>{state}</span>
          </div>
          {editable && <div className={styles.actions}>
            <button type="button" className="button secondary" aria-haspopup="dialog" aria-label={`Modifica periodo di ${person?.name ?? 'questa persona'}`}
              onClick={event => open({ action: 'save', entry }, event.currentTarget)}><Pencil size={15} aria-hidden="true"/> Modifica</button>
            <button type="button" className="button text-button" aria-haspopup="dialog" aria-label={`Elimina periodo di ${person?.name ?? 'questa persona'}`}
              onClick={event => open({ action: 'remove', entry }, event.currentTarget)}><Trash2 size={15} aria-hidden="true"/> Elimina</button>
          </div>}
        </li>;
      })}</ul> : <div className="empty">
        <strong>Nessun componente registrato</strong>
        {editable && <p>{activePeople.length ? 'Aggiungi i componenti per attribuire le ore a ciascuna persona.' : 'Aggiungi prima i nominativi in Personale e squadre.'}</p>}
      </div>}
    </section> : <section className="panel empty"><strong>Squadra non disponibile</strong></section>}
    {selection && <CrewPeriodEditor crewId={crewId} today={today} selection={selection} people={activePeople}
      personName={selection.entry && byPerson.get(selection.entry.person_id)?.name} close={close} persist={persist}/>}
  </>;
}

function CrewPeriodEditor({ crewId, today, selection, people, personName, close, persist }: {
  crewId: string; today: string; selection: EditorSelection; people: AttendancePerson[]; personName?: string;
  close: () => void; persist: (action: CrewMembershipAction) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const inFlight = useRef(false);
  const entry = selection.entry;
  const id = useRef(entry?.id ?? '');
  const remove = selection.action === 'remove';

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    const form = new FormData(event.currentTarget);
    id.current ||= crypto.randomUUID();
    const base = { id: id.current, crew_id: crewId, expected_updated_at: entry?.updated_at ?? null };
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      await persist(validateCrewMembershipAction(remove ? { ...base, action: 'remove' } : {
        ...base, action: 'save', person_id: entry?.person_id ?? form.get('person_id'),
        start_date: form.get('start_date'), end_date: form.get('end_date') || null,
      }));
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Operazione non riuscita. Riprova.'); }
    finally { inFlight.current = false; setBusy(false); }
  }

  return <Drawer title={remove ? 'Elimina periodo' : entry ? 'Modifica periodo' : 'Aggiungi componente'} onClose={close} busy={busy}>
    <form className="editor-form" onSubmit={submit}>
      <fieldset className="form-grid drawer-fields" disabled={busy}>
        {remove ? <p>Eliminare il periodo di {personName ?? 'questa persona'}? Per chiudere una partecipazione e conservarne lo storico, imposta la data di uscita.</p> : <>
          {entry ? <p className="editor-context">{personName ?? 'Persona rimossa'}</p> : <label>Persona
            <select ref={focusOnDialogOpen} name="person_id" required defaultValue="">
              <option value="">Seleziona persona</option>
              {people.map(person => <option key={person.id} value={person.id}>{person.name} · {person.kind === 'worker' ? 'Operaio' : 'Dipendente'}</option>)}
            </select>
          </label>}
          <div className={`form-pair ${styles.dates}`}>
            <label>Data di ingresso <input ref={entry ? focusOnDialogOpen : undefined} type="date" name="start_date" required defaultValue={entry?.start_date ?? today}/></label>
            <label>Ultimo giorno in squadra <input type="date" name="end_date" defaultValue={entry?.end_date ?? ''}/></label>
          </div>
        </>}
        {error && <p className="form-error" role="alert">{error}</p>}
      </fieldset>
      <footer className="drawer-footer">
        <button type="button" className="button secondary" disabled={busy} onClick={close}>Annulla</button>
        <button type="submit" className={remove ? 'button text-button drawer-delete' : 'button primary'} disabled={busy}>
          {busy ? 'Salvataggio…' : remove ? 'Elimina periodo' : 'Salva periodo'}
        </button>
      </footer>
    </form>
  </Drawer>;
}
