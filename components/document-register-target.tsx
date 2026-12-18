'use client';

import { useEffect, useState } from 'react';
import type { DocumentTarget, DocumentTargetType } from '@/lib/document-registry';
import { documentEndpoint, documentRequest } from './document-register-client';
import styles from './document-register.module.css';

export type { DocumentTargetType };
type Target = DocumentTarget;

export const documentTargetLabels: Record<DocumentTargetType, string> = {
  client: 'Cliente',
  site: 'Cantiere',
  intervention: 'Intervento',
  operation: 'Registrazione gestionale',
};

export function DocumentTargetPicker({ organization, type, value, onChange, required = false }: {
  organization: string;
  type: DocumentTargetType;
  value: string;
  onChange: (id: string) => void;
  required?: boolean;
}) {
  const [query, setQuery] = useState('');
  const [state, setState] = useState<{ query: string; targets: Target[]; error: string } | null>(null);
  const [selected, setSelected] = useState<Target>();
  const current = state?.query === query ? state : null;

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const { targets } = await documentRequest<{ targets: Target[] }>(documentEndpoint('/api/registro-documenti',
          organization, { view: 'targets', type, q: query.trim() }), controller.signal);
        setState({ query, targets, error: '' });
      } catch (failure) {
        if (!controller.signal.aborted) {
          setState({ query, targets: [], error: failure instanceof Error ? failure.message : 'Risultati non disponibili.' });
        }
      }
    }, query ? 300 : 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [organization, query, type]);

  const options = current?.targets ?? [];
  const selectedOption = selected?.id === value ? selected : value ? { id: value, title: 'Selezione attuale' } : undefined;
  return <div className={styles.stack}>
    <label>Trova {documentTargetLabels[type].toLowerCase()}
      <input type="search" autoComplete="off" maxLength={120} value={query} onChange={event => setQuery(event.target.value)}/>
    </label>
    <label>{documentTargetLabels[type]}
      <select value={value} required={required} onChange={event => {
        setSelected(options.find(target => target.id === event.target.value));
        onChange(event.target.value);
      }}>
        <option value="">{required ? 'Seleziona' : 'Tutti'}</option>
        {selectedOption && !options.some(target => target.id === value) && <option value={value}>{selectedOption.title}</option>}
        {options.map(target => <option key={target.id} value={target.id}>{target.title}</option>)}
      </select>
    </label>
    {!current && <small className={styles.hint} role="status">Caricamento…</small>}
    {current?.error && <small className="form-error" role="alert">{current.error}</small>}
    {current && !current.error && !options.length && <small className={styles.hint} role="status">Nessuna corrispondenza.</small>}
  </div>;
}
