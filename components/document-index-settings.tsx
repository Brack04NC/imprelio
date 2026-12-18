'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { documentConnectionMessage, documentEndpoint, documentRequest, useDocumentConnection } from './document-register-client';
import { registerSize, registerStatusLabels } from './document-register-labels';
import registerStyles from './document-register.module.css';
import styles from './settings-page.module.css';

type IndexStatus = {
  paused: boolean;
  pending: number;
  processing: number;
  ready: number;
  error: number;
  review: number;
  ocr_pages: number;
  bytes: number;
  estimated_seconds: number | null;
  issues?: { id: string; title: string; status: string }[];
};
type IndexAction = 'pause' | 'resume' | 'retry' | 'retry_all' | 'backfill';
const integer = new Intl.NumberFormat('it-IT');

function duration(seconds: number | null) {
  if (seconds === null || !Number.isFinite(seconds)) return 'Non disponibile';
  if (!seconds) return '—';
  if (seconds < 60) return 'Meno di un minuto';
  const minutes = Math.ceil(seconds / 60);
  return minutes < 60 ? `${integer.format(minutes)} min` : `${integer.format(Math.floor(minutes / 60))} h ${minutes % 60} min`;
}

export function DocumentIndexSettings({ organization }: { organization: string }) {
  const connection = useDocumentConnection();
  const [snapshot, setSnapshot] = useState<IndexStatus>();
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const request = useRef<AbortController | null>(null);
  const url = documentEndpoint('/api/indicizzazione-documenti', organization);

  useEffect(() => {
    if (connection !== 'online' || busy) return;
    let timer: number | undefined;
    const controller = new AbortController();
    async function read() {
      try {
        const status = await documentRequest<IndexStatus>(url, controller.signal);
        setSnapshot(status);
        setError('');
      } catch (failure) {
        if (controller.signal.aborted) return;
        setSnapshot(undefined);
        setError(failure instanceof Error ? failure.message : 'Indicizzazione non disponibile.');
      }
      if (!controller.signal.aborted) timer = window.setTimeout(read, 30_000);
    }
    void read();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [busy, connection, revision, url]);

  useEffect(() => {
    if (connection !== 'online') request.current?.abort();
    return () => request.current?.abort();
  }, [connection]);

  async function update(action: IndexAction, documentId?: string) {
    if (request.current && !request.current.signal.aborted) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await documentRequest(url, controller.signal, { action, ...(documentId ? { document_id: documentId } : {}) });
      const messages: Record<IndexAction, string> = {
        pause: 'Elaborazioni in pausa.', resume: 'Elaborazioni riprese.', retry: 'Documento rimesso in coda.',
        retry_all: 'Tentativi di elaborazione richiesti.', backfill: 'Indicizzazione dei documenti precedenti richiesta.',
      };
      setNotice(messages[action]);
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : 'Modifica non riuscita.');
    } finally {
      if (request.current === controller) {
        request.current = null;
        setBusy(false);
      }
    }
  }

  return <section className={styles.panel} aria-labelledby="document-index-settings">
    <header className={styles.panelHead}>
      <h2 id="document-index-settings">Indicizzazione documenti</h2>
      <p>Controlla l’elaborazione in background degli originali e delle trascrizioni.</p>
    </header>
    <div className={`${styles.editor} ${registerStyles.stack}`} aria-busy={busy}>
      {connection !== 'online' ? <p role="status">{documentConnectionMessage(connection)}</p> : <>
        {notice && <p role="status">{notice}</p>}
        {error && <p className="form-error" role="alert">{error}</p>}
        {!snapshot && !error && <p role="status">Caricamento dello stato…</p>}
        {snapshot && <>
          <p><strong>{snapshot.paused ? 'Elaborazioni in pausa' : 'Elaborazioni attive'}</strong></p>
          <dl className={registerStyles.facts}>
            {([
              ['Elaborati', snapshot.ready], ['In attesa', snapshot.pending], ['In elaborazione', snapshot.processing],
              ['Errori', snapshot.error], ['Da verificare', snapshot.review], ['Pagine OCR', snapshot.ocr_pages],
            ] as const).map(([label, count]) => <div key={label}><dt>{label}</dt><dd>{integer.format(count)}</dd></div>)}
            <div><dt>Spazio occupato</dt><dd>{registerSize(snapshot.bytes)}</dd></div>
            <div><dt>Tempo stimato</dt><dd>{snapshot.paused ? 'Sospeso' : duration(snapshot.estimated_seconds)}</dd></div>
          </dl>
          <div className={registerStyles.actions}>
            <button type="button" className="button primary" disabled={busy} onClick={() => void update(snapshot.paused ? 'resume' : 'pause')}>
              {snapshot.paused ? 'Riprendi' : 'Metti in pausa'}
            </button>
            <button type="button" className="button secondary" disabled={busy} onClick={() => void update('backfill')}>Indicizza lo storico</button>
            <button type="button" className="button secondary" disabled={busy || (!snapshot.error && !snapshot.review)}
              onClick={() => void update('retry_all')}>Riprova documenti incompleti</button>
          </div>
          {!!snapshot.issues?.length && <ul className={registerStyles.associations} aria-label="Documenti da verificare" role="list">
            {snapshot.issues.map(issue => <li className={registerStyles.association} key={issue.id}>
              <Link href={documentEndpoint('/gestione/archivio-documenti', organization, { documento: issue.id })} prefetch={false}>{issue.title}</Link>
              <span>{registerStatusLabels[issue.status] ?? issue.status}</span>
              <button type="button" className="button secondary" disabled={busy}
                onClick={() => void update('retry', issue.id)} aria-label={`Riprova ${issue.title}`}>Riprova</button>
            </li>)}
          </ul>}
        </>}
        <div><button type="button" className="button secondary" disabled={busy} onClick={() => setRevision(value => value + 1)}>Aggiorna stato</button></div>
      </>}
    </div>
  </section>;
}
