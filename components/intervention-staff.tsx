'use client';

import { useEffect, useState, type ReactNode } from 'react';
import type { Identity } from '@/lib/domain';
import styles from './intervention-staff.module.css';

type Kind = 'employee' | 'worker' | 'crew' | 'equipment' | 'vehicle';
type Option = { id: string; title: string; kind: Kind };
type List = 'assegnatari' | 'risorse';
const labels: Record<Kind, string> = { employee: 'Dipendente', worker: 'Operaio', crew: 'Squadra', equipment: 'Attrezzatura', vehicle: 'Veicolo' };
const maxSelected = 100;

async function demoOptions(today: string, list: List): Promise<Option[]> {
  const { localOperations } = await import('@/lib/operations-demo');
  return localOperations(today, list === 'assegnatari' ? 'personale' : 'magazzino').flatMap<Option>(({ id, title, kind, status, archived, fields }) => {
    if (archived) return [];
    if (kind === 'employee' || kind === 'worker' || kind === 'crew') return [{ id, title, kind }];
    if (kind !== 'article' || status !== 'active') return [];
    if (fields.category === 'equipment') return [{ id, title, kind: 'equipment' }];
    if (fields.category === 'vehicles') return [{ id, title, kind: 'vehicle' }];
    return [];
  });
}

function useInterventionOptions(list: List, site: string, identity: Identity, today: string) {
  const org = identity.org.id;
  const demo = identity.demo;
  const [results, setResults] = useState<{ site: string; options: Option[]; error: string }>();
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (!site) return;
    const request = new AbortController();
    async function read() {
      try {
        let options: Option[];
        if (demo) options = await demoOptions(today, list);
        else {
          const params = new URLSearchParams({ azienda: org, cantiere: site });
          const response = await fetch(`/api/interventi/${list}?${params}`, { signal: request.signal, cache: 'no-store' });
          const data = await response.json();
          if (!response.ok) throw new Error(data.error);
          options = data as Option[];
        }
        if (!request.signal.aborted) setResults({ site, options: options.sort((a, b) => a.title.localeCompare(b.title, 'it')), error: '' });
      } catch (error) {
        if (!request.signal.aborted) setResults({ site, options: [],
          error: error instanceof Error && error.message ? error.message : 'Impossibile caricare le opzioni. Riprova.' });
      }
    }
    void read();
    return () => request.abort();
  }, [demo, list, org, revision, site, today]);

  return {
    current: results?.site === site ? results : undefined,
    retry: () => { setResults(undefined); setRevision(value => value + 1); },
  };
}

function ChoiceList({ label, searchLabel, options, selected, onChange }: {
  label: string; searchLabel: string; options: Option[]; selected: string[]; onChange: (selection: string[]) => void;
}) {
  const [search, setSearch] = useState('');
  const chosen = new Set(selected);
  const term = search.trim().toLocaleLowerCase('it');
  const visible = options.filter(option => chosen.has(option.id) || !term ||
    `${option.title} ${labels[option.kind]}`.toLocaleLowerCase('it').includes(term));
  const unavailable = selected.filter(id => !options.some(option => option.id === id));
  const selectionLabel = selected.length === 1 ? '1 selezione' : `${selected.length} selezioni`;

  return <div className={styles.choiceList}>
    <div className={styles.choiceHeading}><strong>{label}</strong><span role="status">{selectionLabel}</span></div>
    {options.length > 6 && <label>{searchLabel}<input type="search" value={search} onChange={event => setSearch(event.target.value)}/></label>}
    {visible.length > 0 || unavailable.length > 0 ? <ul className={styles.choices} aria-label={label} role="list">
      {visible.map(option => <li key={option.id}><label className={styles.option}>
        <input type="checkbox" checked={chosen.has(option.id)} disabled={!chosen.has(option.id) && chosen.size >= maxSelected}
          onChange={event => onChange(event.target.checked ? [...selected, option.id] : selected.filter(id => id !== option.id))}/>
        <span>{option.title}<small>{labels[option.kind]}</small></span>
      </label></li>)}
      {unavailable.map((id, index) => <li key={id}><label className={styles.option}>
        <input type="checkbox" checked onChange={() => onChange(selected.filter(option => option !== id))}/>
        <span>Assegnazione precedente {index + 1}<small>Scheda non disponibile</small></span>
      </label></li>)}
    </ul> : <p>{term ? 'Nessun risultato per questa ricerca.' : 'Nessuna opzione disponibile.'}</p>}
  </div>;
}

function ListState({ site, current, retry, children }: {
  site: string; current?: { error: string }; retry: () => void; children: ReactNode;
}) {
  if (!site) return <p>Seleziona prima il cantiere.</p>;
  if (!current) return <p role="status">Caricamento…</p>;
  if (current.error) return <div className={styles.error}><p role="status">{current.error}</p>
    <button className="button secondary" type="button" onClick={retry}>Riprova</button></div>;
  return children;
}

export function InterventionStaff({ site, identity, today, selected, onChange }: {
  site: string; identity: Identity; today: string; selected: string[]; onChange: (selected: string[]) => void;
}) {
  const { current, retry } = useInterventionOptions('assegnatari', site, identity, today);
  return <fieldset className={styles.staff}>
    <legend>Persone e squadre</legend>
    <ListState site={site} current={current} retry={retry}>
      <ChoiceList label="Assegnatari" searchLabel="Cerca persone o squadre" options={current?.options ?? []}
        selected={selected} onChange={onChange}/>
    </ListState>
    <p>Le proposte di presenza richiedono persone o componenti di una squadra e una fascia oraria completa. Puoi salvare un promemoria lasciando vuota la selezione.</p>
  </fieldset>;
}

export function InterventionResources({ site, identity, today, equipment, vehicles, onEquipment, onVehicles }: {
  site: string; identity: Identity; today: string; equipment: string[]; vehicles: string[];
  onEquipment: (selection: string[]) => void; onVehicles: (selection: string[]) => void;
}) {
  const { current, retry } = useInterventionOptions('risorse', site, identity, today);
  return <fieldset className={styles.staff}>
    <legend>Dotazioni facoltative</legend>
    <ListState site={site} current={current} retry={retry}>
      <ChoiceList label="Attrezzature" searchLabel="Cerca attrezzatura" options={current?.options.filter(option => option.kind === 'equipment') ?? []}
        selected={equipment} onChange={onEquipment}/>
      <ChoiceList label="Veicoli" searchLabel="Cerca veicolo" options={current?.options.filter(option => option.kind === 'vehicle') ?? []}
        selected={vehicles} onChange={onVehicles}/>
    </ListState>
  </fieldset>;
}
