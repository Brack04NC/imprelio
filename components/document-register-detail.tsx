'use client';

import Link from 'next/link';
import { Download, ExternalLink, RotateCw } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { DocumentDetail as Details } from '@/lib/document-registry';
import { internalDocumentPath } from '@/lib/document-share';
import { documentMaxBytes } from '@/lib/document-intake';
import { Drawer } from './editor';
import { PrintOriginalButton } from './original-print';
import { documentEndpoint, documentRequest } from './document-register-client';
import { DocumentMatch, registerDate, registerKindLabels, registerSize, registerStatusLabels } from './document-register-labels';
import { DocumentTargetPicker, documentTargetLabels, type DocumentTargetType } from './document-register-target';
import styles from './document-register.module.css';

const panels = ['Riepilogo', 'Originale', 'Contenuto', 'Dati estratti', 'Collegamenti'] as const;
type Panel = typeof panels[number];
function Facts({ values }: { values: [string, ReactNode][] }) {
  return <dl className={styles.facts}>{values.filter(([, value]) => value !== null && value !== undefined && value !== '').map(([label, value]) => <div key={label}>
    <dt>{label}</dt><dd>{value}</dd>
  </div>)}</dl>;
}

const processingMessages: Record<string, string> = {
  encrypted: 'Il documento è protetto da password. L’originale è disponibile.',
  invalid_format: 'Il file è danneggiato o non corrisponde al formato dichiarato.',
  unsupported_format: 'Il formato non può essere elaborato automaticamente.',
  extraction_limit: 'La dimensione del contenuto supera i limiti di elaborazione. Il testo disponibile è parziale.',
  original_missing: 'Il file originale non è disponibile nello spazio documenti.',
  temporary_failure: 'L’ultima elaborazione è stata interrotta. Verifica lo stato in Impostazioni.',
};

const detailLabels: Record<string, string> = {
  title: 'Titolo', description: 'Descrizione', author: 'Autore', issuer: 'Emittente', recipient: 'Destinatario',
  number: 'Numero documento', date: 'Data documento', currency: 'Valuta', total: 'Importo totale', vat: 'IVA',
  lines: 'Righe', items: 'Articoli', quantity: 'Quantità', price: 'Prezzo', unit: 'Unità', tax: 'Imposta',
  fields: 'Dati rilevati', metadata: 'Proprietà del file', structured: 'Dettagli strutturati', invoices: 'Fatture',
  keywords: 'Parole chiave', createdAt: 'Creato il', modifiedAt: 'Modificato il', width: 'Larghezza', height: 'Altezza', format: 'Formato', producer: 'Produttore', subject: 'Oggetto',
};

function DataValue({ value, depth = 0 }: { value: unknown; depth?: number }): ReactNode {
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (typeof value === 'boolean') return value ? 'Sì' : 'No';
  if (!value || typeof value !== 'object' || depth >= 5) return null;
  if (Array.isArray(value)) {
    return value.length ? <ol>{value.map((item, index) => <li key={index}><DataValue value={item} depth={depth + 1}/></li>)}</ol> : null;
  }
  return <Facts values={Object.entries(value).filter(([key, item]) => !['suggestions', 'text', 'native_text', 'ocr_text'].includes(key)
    && item !== null && item !== '').map(([key, item]) => [detailLabels[key] ?? key.replaceAll('_', ' '), <DataValue value={item} depth={depth + 1}/>])}/>;
}

function PdfPreview({ href, page, bytes }: { href: string; page: number; bytes: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [message, setMessage] = useState('Caricamento anteprima…');
  const [error, setError] = useState(false);

  useEffect(() => {
    const target = box.current;
    if (!target || bytes < 1 || bytes > documentMaxBytes) return;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort('timeout'), 25_000);
    setMessage('Caricamento anteprima…');
    setError(false);
    async function render() {
      try {
        const response = await fetch(href, { signal: controller.signal, cache: 'no-store', credentials: 'same-origin',
          referrerPolicy: 'no-referrer', redirect: 'error' });
        if (!response.ok || response.headers.get('content-type')?.split(';')[0] !== 'application/pdf') {
          throw new Error('Risposta non valida.');
        }
        const blob = await response.blob();
        if (blob.size !== bytes) throw new Error('File incompleto.');
        controller.signal.throwIfAborted();
        const { renderOriginalPdf } = await import('@/lib/original-pdf-print');
        if (target) await renderOriginalPdf(blob, target, controller.signal, page);
        if (!controller.signal.aborted) setMessage('');
      } catch {
        if (!controller.signal.aborted || controller.signal.reason === 'timeout') {
          setError(true);
          setMessage('Anteprima non disponibile. Puoi aprire o scaricare l’originale.');
        }
      } finally { window.clearTimeout(timeout); }
    }
    void render();
    return () => { controller.abort(); window.clearTimeout(timeout); target.replaceChildren(); };
  }, [href, page, bytes]);

  return <>
    {message && <p className={error ? 'form-error' : undefined} role={error ? 'alert' : 'status'}>{message}</p>}
    <div className={styles.pdfPreview} ref={box}/>
  </>;
}

function Original({ details, page }: { details: Details; page: number }) {
  const [preview, setPreview] = useState(false);
  const [imageError, setImageError] = useState(false);
  const doc = details.document;
  const mime = doc.mime_type ?? '';
  const pdf = mime === 'application/pdf';
  const image = ['image/jpeg', 'image/png', 'image/webp'].includes(mime);
  const href = details.original_url;
  const file = (doc.source === 'intake' || doc.source === 'estimate-pdf') && href
    ? internalDocumentPath({ azienda: doc.organization_id, fonte: doc.source, id: doc.source_id }, true) : null;
  if (!href && !details.download_url) {
    return <p>Per questa scheda non è presente un file originale.{details.source_url && <>
      {' '}<Link href={details.source_url} prefetch={false}>Apri la registrazione</Link>
    </>}</p>;
  }
  const name = doc.file_name ?? doc.base_title ?? 'Documento';
  return <div className={styles.stack}>
    <Facts values={[[ 'File', name ], ['Formato', mime], ['Dimensione', doc.size_bytes ? registerSize(doc.size_bytes) : null],
      ['Caricato il', doc.uploaded_at && registerDate(doc.uploaded_at)]]}/>
    <div className={styles.actions}>
      {file && (pdf || image) && <button className="button secondary" type="button" onClick={() => { setImageError(false); setPreview(!preview); }} aria-expanded={preview}>
        {preview ? 'Chiudi anteprima' : 'Mostra anteprima'}
      </button>}
      {href && <a className="button secondary" href={href} target="_blank" rel="noopener noreferrer">
        <ExternalLink size={16} aria-hidden="true"/> Apri originale <span className="sr-only">(nuova scheda)</span>
      </a>}
      {details.download_url && <a className="button secondary" href={details.download_url} download><Download size={16} aria-hidden="true"/> Scarica</a>}
      {href && (pdf || image) && <PrintOriginalButton file={{ fileName: name, mime, size: doc.size_bytes ?? 0, href: file ?? href }}/>}
    </div>
    {preview && file && (pdf ? <PdfPreview href={file} page={page} bytes={doc.size_bytes ?? 0}/> :
      imageError ? <p className="form-error" role="alert">Anteprima non disponibile. Puoi aprire o scaricare l’originale.</p> :
      // The URI is the authenticated, same-origin original endpoint. Only raster images use this preview.
      // eslint-disable-next-line @next/next/no-img-element
      <img src={file} alt={name} referrerPolicy="no-referrer" className={styles.image} onError={() => setImageError(true)}/>)}
  </div>;
}

function Overview({ details, save, busy }: { details: Details; save: (payload: object) => Promise<boolean>; busy: boolean }) {
  const doc = details.document;
  const [draft, setDraft] = useState({
    title: doc.title ?? '', description: doc.description ?? '', author: doc.author ?? '', notes: doc.notes ?? '', tags: doc.tags.join(', '),
    search_excluded: doc.search_excluded ?? false,
  });
  const hints = Object.entries(details.suggestions ?? {}).filter(([key, value]) => key !== 'notes' &&
    typeof draft[key as keyof typeof draft] === 'string' && !draft[key as keyof typeof draft] && (Array.isArray(value) ? value.length : value));
  const fieldLimits = { title: 250, description: 2000, author: 160, notes: 2000 } as const;
  const [tagError, setTagError] = useState('');

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const tags = [...new Set(draft.tags.split(',').map(tag => tag.trim()).filter(Boolean))];
    if (tags.length > 20 || tags.some(tag => tag.length > 60)) {
      setTagError('Inserisci fino a 20 tag di non più di 60 caratteri ciascuno.');
      return;
    }
    setTagError('');
    void save({ ...draft, action: 'metadata', tags });
  }

  return <div className={styles.stack}>
    <Facts values={[[ 'Tipo', registerKindLabels[doc.kind] ?? doc.kind ], ['Stato elaborazione', registerStatusLabels[doc.status] ?? doc.status],
      ['Stato documento', doc.archived ? 'Archiviato' : doc.operational_status], ['Data documento', doc.record_date && registerDate(doc.record_date)],
      ['Registrato il', registerDate(doc.created_at)], ['Ultima modifica', registerDate(doc.updated_at)]]}/>
    {details.source_url && <div><Link className="button secondary" href={details.source_url} prefetch={false}>Apri la registrazione</Link></div>}
    {doc.processing_error && <p role="status">{processingMessages[doc.processing_error] ?? 'Controlla lo stato di elaborazione del documento.'}</p>}
    {details.editable ? <>
      {hints.length > 0 && <div className={`${styles.stack} ${styles.suggestion}`}>
        <h4>Suggerimenti</h4>
        {hints.map(([key, raw]) => {
          const value = Array.isArray(raw) ? raw.join(', ') : String(raw);
          return <div key={key} className={styles.actions}>
            <span>{detailLabels[key] ?? 'Tag'} — {value}</span>
            <button type="button" className="button secondary" onClick={() => setDraft(previous => ({ ...previous, [key]: value }))}
              aria-label={`Usa suggerimento per ${detailLabels[key] ?? 'tag'}`}>Usa</button>
          </div>;
        })}
      </div>}
      <form className="form-grid" onSubmit={submit}>
        <fieldset className={`form-grid ${styles.filterGrid}`} disabled={busy}>
          <legend className="sr-only">Metadati del documento</legend>
          {Object.entries(fieldLimits).map(([field, maxLength]) => {
            const key = field as keyof typeof fieldLimits;
            return <label key={field}>{detailLabels[field]}
              {field === 'description' || field === 'notes'
                ? <textarea maxLength={maxLength} rows={3} value={draft[key]} onChange={event => setDraft({ ...draft, [key]: event.target.value })}/>
                : <input maxLength={maxLength} value={draft[key]} onChange={event => setDraft({ ...draft, [key]: event.target.value })}/>}
            </label>;
          })}
          <label>Tag separati da virgola<input maxLength={1240} value={draft.tags}
            onChange={event => { setTagError(''); setDraft({ ...draft, tags: event.target.value }); }}/></label>
          {tagError && <p role="alert" className="form-error">{tagError}</p>}
          <label className={styles.toggle}><input type="checkbox" checked={draft.search_excluded}
            onChange={event => setDraft({ ...draft, search_excluded: event.target.checked })}/> Escludi dalla ricerca</label>
        </fieldset>
        <div className={styles.actions}>
          <button type="submit" className="button primary" disabled={busy}>Salva metadati</button>
          {doc.source !== 'operation' && <button type="button" className="button secondary" disabled={busy}
            onClick={() => void save({ action: 'metadata', archived: !doc.archived })}>{doc.archived ? 'Riporta in elenco' : 'Archivia'}</button>}
        </div>
      </form>
    </> : <Facts values={[[ 'Descrizione', doc.description ], ['Autore', doc.author], ['Note', doc.notes], ['Tag', doc.tags.join(', ')]]}/>}
  </div>;
}

function Associations({ details, organization, save, busy }: { details: Details; organization: string; save: (payload: object) => Promise<boolean>; busy: boolean }) {
  const [type, setType] = useState<DocumentTargetType>('client');
  const [target, setTarget] = useState('');
  function link(event: FormEvent) {
    event.preventDefault();
    if (target) void save({ action: 'link', target_type: type, target_id: target }).then(success => { if (success) setTarget(''); });
  }
  return <div className={styles.stack}>
    {details.links.length ? <ul className={styles.associations} role="list">
      {details.links.map(item => <li className={styles.association} key={`${item.target_type}:${item.target_id}`}>
        {item.href ? <Link href={item.href} prefetch={false}>{item.title}</Link> : <span>{item.title}</span>}
        <small className={styles.caption}>{documentTargetLabels[item.target_type]}</small>
        {details.editable && <button type="button" className="button secondary" disabled={busy} aria-label={`Rimuovi collegamento a ${item.title}`}
          onClick={() => void save({ action: 'unlink', target_type: item.target_type, target_id: item.target_id })}>Rimuovi</button>}
      </li>)}
    </ul> : <p>Nessun collegamento disponibile.</p>}
    {details.editable && !!details.suggested_links?.length && <div className={`${styles.stack} ${styles.suggestion}`}>
      <h4>Collegamenti suggeriti</h4>
      {details.suggested_links.map(item => <div className={styles.association} key={`${item.type}:${item.id}`}>
        <span>{documentTargetLabels[item.type]} · {item.title}</span>
        <button type="button" className="button secondary" disabled={busy} aria-label={`Collega a ${item.title}`}
          onClick={() => void save({ action: 'link', target_type: item.type, target_id: item.id })}>Collega</button>
      </div>)}
    </div>}
    {details.editable && <form className="form-grid" onSubmit={link}>
      <fieldset className="form-grid" disabled={busy}>
        <legend>Associa a una scheda</legend>
        <label>Tipo di collegamento<select value={type} onChange={event => { setType(event.target.value as DocumentTargetType); setTarget(''); }}>
          {Object.entries(documentTargetLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select></label>
        <DocumentTargetPicker key={type} organization={organization} type={type} value={target} onChange={setTarget} required/>
        <div><button type="submit" className="button primary" disabled={busy || !target}>Collega scheda</button></div>
      </fieldset>
    </form>}
  </div>;
}

export function DocumentRegisterDetail({ organization, id, initialPage, term, onClose, onChange }: {
  organization: string;
  id: string;
  initialPage: number;
  term: string;
  onClose: () => void;
  onChange: () => void;
}) {
  const [panel, setPanel] = useState<Panel>(initialPage ? 'Contenuto' : 'Riepilogo');
  const [page, setPage] = useState(initialPage || 1);
  const [revision, setRevision] = useState(0);
  const [data, setData] = useState<{ page: number; value?: Details; error?: string }>();
  const [status, setStatus] = useState('');
  const [mutationError, setMutationError] = useState('');
  const [busy, setBusy] = useState(false);
  const mutation = useRef<AbortController | null>(null);
  const currentPage = data?.page === page ? data : undefined;
  const details = data?.value;
  const mainRequest = documentEndpoint('/api/registro-documenti', organization, { id });

  useEffect(() => {
    const controller = new AbortController();
    const url = documentEndpoint('/api/registro-documenti', organization, { id, page: String(page) });
    void documentRequest<Details>(url, controller.signal).then(value => setData({ page, value })).catch(failure => {
      if (!controller.signal.aborted) setData({ page, error: failure instanceof Error ? failure.message : 'Documento non disponibile.' });
    });
    return () => controller.abort();
  }, [organization, id, page, revision]);

  useEffect(() => () => mutation.current?.abort(), []);

  async function save(payload: object) {
    if (mutation.current) return false;
    const controller = new AbortController();
    mutation.current = controller;
    setBusy(true);
    setStatus('');
    setMutationError('');
    try {
      await documentRequest(mainRequest, controller.signal, payload);
      setStatus('Modifiche salvate.');
      setRevision(value => value + 1);
      onChange();
      return true;
    } catch (failure) {
      if (!controller.signal.aborted) setMutationError(failure instanceof Error ? failure.message : 'Salvataggio non riuscito.');
      return false;
    } finally {
      if (mutation.current === controller) mutation.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  const title = details?.document.title || details?.document.base_title || details?.document.file_name || 'Scheda documento';
  const pageCount = Math.max(1, details?.document.page_count ?? page);
  const content = currentPage?.value?.content;
  return <Drawer title={title} onClose={onClose} busy={busy}>
    {details && <nav className={`${styles.tabs} ${styles.fixedTabs}`} aria-label="Sezioni della scheda">
      {panels.map(item => <button type="button" key={item} aria-current={panel === item ? 'true' : undefined}
        onClick={() => { setMutationError(''); setStatus(''); setPanel(item); }}>{item}</button>)}
    </nav>}
    <section className={`drawer-fields ${styles.detail}`} aria-label={panel}>
      {status && <p role="status">{status}</p>}
      {mutationError && <p className="form-error" role="alert">{mutationError}</p>}
      {currentPage?.error && <div className={styles.stack}>
        <p className="form-error" role="alert">{currentPage.error}</p>
        <div><button type="button" className="button secondary" onClick={() => setRevision(value => value + 1)}><RotateCw aria-hidden="true" size={16}/> Riprova</button></div>
      </div>}
      {!currentPage && !details && <p role="status">Caricamento scheda…</p>}
      {details && <>
        {panel === 'Riepilogo' && <Overview details={details} key={details.document.updated_at} save={save} busy={busy}/>}
        {panel === 'Originale' && <Original details={details} page={page}/>}
        {panel === 'Contenuto' && <div className={styles.stack}>
          {pageCount > 1 && <div className={styles.actions}>
            <button type="button" className="button secondary" disabled={page <= 1} onClick={() => setPage(current => current - 1)}>Pagina precedente</button>
            <span aria-live="polite">Pagina {page} di {pageCount}</span>
            <button type="button" className="button secondary" disabled={page >= pageCount} onClick={() => setPage(current => current + 1)}>Pagina successiva</button>
          </div>}
          {!currentPage && <p role="status">Caricamento del testo…</p>}
          {currentPage?.value && !content?.native_text && !content?.ocr_text && <p>Nessun testo disponibile per questa pagina.</p>}
          {content?.truncated && <p>Il testo di questa pagina è parziale.</p>}
          {content?.native_text && <><h3>Testo originale</h3><p className={styles.transcript}><DocumentMatch value={content.native_text} term={term}/></p></>}
          {content?.ocr_text && <><h3>Testo OCR</h3><p className={styles.transcript}><DocumentMatch value={content.ocr_text} term={term}/></p></>}
        </div>}
        {panel === 'Dati estratti' && <div className={styles.stack}>
          {details.document.extracted && Object.keys(details.document.extracted).length
            ? <DataValue value={details.document.extracted}/> : details.document.structured && Object.keys(details.document.structured).length
              ? <DataValue value={details.document.structured}/> : <p>Nessun dato strutturato disponibile.</p>}
          {details.draft_url && <Link className="button primary" href={details.draft_url} prefetch={false}>Prepara bozza gestionale</Link>}
        </div>}
        {panel === 'Collegamenti' && <Associations details={details} organization={organization} save={save} busy={busy}/>}
      </>}
    </section>
  </Drawer>;
}
