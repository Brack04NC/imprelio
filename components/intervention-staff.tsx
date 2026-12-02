'use client';

import { useEffect, useState } from 'react';
import { Plus, X } from 'lucide-react';
import type { Identity } from '@/lib/domain';
import styles from './intervention-staff.module.css';

type Option = { id: string; title: string; kind: 'employee' | 'worker' | 'crew' };
const labels = { employee: 'Dipendente', worker: 'Operaio', crew: 'Squadra' };

export function InterventionStaff({ site, identity, today, selected, onChange }: {
  site: string; identity: Identity; today: string; selected: string[]; onChange: (selected: string[]) => void;
}) {
  const org = identity.org.id;
  const demo = identity.demo;
  const [results, setResults] = useState<{ site: string; options: Option[]; error: string }>();
  const [recipient, setRecipient] = useState('');
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!site) return;
    const request = new AbortController();
    async function read() {
      try {
        let options: Option[];
        if (demo) {
          const { localOperations } = await import('@/lib/operations-demo');
          options = localOperations(today, 'personale').flatMap(({ id, title, kind, archived }) =>
            !archived && (kind === 'employee' || kind === 'worker' || kind === 'crew') ? [{ id, title, kind }] : []);
          options.sort((a, b) => a.title.localeCompare(b.title, 'it'));
        } else {
          const params = new URLSearchParams({ azienda: org, cantiere: site });
          const response = await fetch('/api/interventi/assegnatari?' + params, { signal: request.signal, cache: 'no-store' });
          const data = await response.json();
          if (!response.ok) throw new Error(data.error);
          options = data as Option[];
        }
        if (!request.signal.aborted) setResults({ site, options, error: '' });
      } catch (error) {
        if (!request.signal.aborted) setResults({ site, options: [],
          error: error instanceof Error && error.message ? error.message : 'Impossibile caricare le persone e le squadre.' });
      }
    }
    void read();
    return () => request.abort();
  }, [demo, org, retry, site, today]);

  const current = results?.site === site ? results : undefined;
  const options = current?.options ?? [];
  const available = options.filter(option => !selected.includes(option.id));
  const value = available.some(option => option.id === recipient) ? recipient : '';

  return <fieldset className={styles.staff}>
    <legend>Persone e squadre</legend>
    {!site ? <p>Seleziona prima il cantiere.</p> : !current ? <p role="status">Caricamento persone e squadre…</p> : current.error
      ? <div className={styles.error}><p role="status">{current.error}</p><button className="button secondary" type="button"
        onClick={() => { setResults(undefined); setRetry(value => value + 1); }}>Riprova</button></div> : <>
        {available.length > 0 ? <div className={styles.add}>
          <label>Scegli persona o squadra
            <select value={value} onChange={event => setRecipient(event.target.value)} disabled={selected.length >= 100}>
              <option value="">Seleziona…</option>
              {available.map(option => <option key={option.id} value={option.id}>{option.title} · {labels[option.kind]}</option>)}
            </select>
          </label>
          <button type="button" className="button secondary" disabled={!value || selected.length >= 100}
            onClick={() => { onChange([...selected, value]); setRecipient(''); }}><Plus size={16}/> Aggiungi</button>
        </div> : !selected.length && <p>Nessuna persona o squadra disponibile.</p>}
      </>}
    {selected.length > 0 && <ul className={styles.selection}>{selected.map((id, index) => {
      const name = options.find(option => option.id === id)?.title ?? `Assegnazione precedente ${index + 1}`;
      return <li key={id}><span>{name}</span><button type="button" className="icon-button" aria-label={'Rimuovi ' + name}
        onClick={() => onChange(selected.filter(option => option !== id))}><X size={16}/></button></li>;
    })}</ul>}
    <p>Per proporre le presenze servono i nominativi e entrambi gli orari. Puoi salvare l’intervento come promemoria e completarlo in seguito.</p>
  </fieldset>;
}
