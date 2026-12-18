'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { ChevronLeft, ChevronRight, Search, Upload } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Identity } from '@/lib/domain';
import { documentIntakeChangeEvent } from '@/lib/document-intake-client';
import type { DocumentSearchPage } from '@/lib/document-registry';
import { documentConnectionMessage, documentEndpoint, documentRequest, useDocumentConnection } from './document-register-client';
import { DocumentRegisterDetail } from './document-register-detail';
import { DocumentMatch, registerDate, registerKindLabels, registerMatchLabels, registerStatusLabels } from './document-register-labels';
import { DocumentTargetPicker } from './document-register-target';
import { Shell, orgLink } from './shell';
import styles from './document-register.module.css';

const archivePath = '/gestione/archivio-documenti';
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

type Filters = { kind: string; start_date: string; end_date: string; client_id: string; site_id: string; status: string; match_source: string };
const emptyFilters: Filters = { kind: '', start_date: '', end_date: '', client_id: '', site_id: '', status: '', match_source: '' };

function detailHref(identity: Identity, id: string, pageNumber: number) {
  const query = new URLSearchParams({ documento: id });
  if (pageNumber > 0) query.set('pagina', String(pageNumber));
  return orgLink(`${archivePath}?${query}`, identity);
}

function safeInternalLink(href: string | null | undefined) {
  return href && href.startsWith('/') && !href.startsWith('//') && !href.includes('\\') ? href : undefined;
}

export function DocumentRegister({ identity }: { identity: Identity }) {
  const organization = identity.org.id;
  const connection = useDocumentConnection();
  const searchParams = useSearchParams();
  const documentId = searchParams.get('documento') ?? '';
  const pageNumber = Number(searchParams.get('pagina'));
  const detailPage = Number.isSafeInteger(pageNumber) && pageNumber > 0 && pageNumber <= 1000 ? pageNumber : 0;
  const [input, setInput] = useState('');
  const [submittedTerm, setSubmittedTerm] = useState('');
  const [filters, setFilters] = useState<Filters>(emptyFilters);
  const [showFilters, setShowFilters] = useState(false);
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [data, setData] = useState<{ key: string; result?: DocumentSearchPage; error?: string }>();
  const trigger = useRef<HTMLElement | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const wasDetailOpen = useRef(false);
  const detailOpen = connection === 'online' && uuid.test(documentId);
  const needle = input.trim();
  const validDates = !filters.start_date || !filters.end_date || filters.start_date <= filters.end_date;
  const request = JSON.stringify({ term: submittedTerm, filters: Object.fromEntries(Object.entries(filters).filter(([, value]) => value)), page });
  const requestKey = `${revision}:${request}`;
  const queryChanging = needle !== submittedTerm;
  const current = !queryChanging && validDates && connection === 'online' && data?.key === requestKey ? data : undefined;

  useEffect(() => {
    if (!queryChanging || (needle.length > 0 && needle.length < 3)) return;
    const timer = window.setTimeout(() => {
      setSubmittedTerm(needle);
      setPage(1);
    }, needle ? 300 : 0);
    return () => window.clearTimeout(timer);
  }, [needle, queryChanging]);

  useEffect(() => {
    if (connection !== 'online' || queryChanging || !validDates) return;
    const controller = new AbortController();
    void documentRequest<DocumentSearchPage>(documentEndpoint('/api/ricerca-documenti', organization),
      controller.signal, JSON.parse(request)).then(result => setData({ key: requestKey, result })).catch((failure: unknown) => {
      if (!controller.signal.aborted) setData({ key: requestKey,
        error: failure instanceof Error ? failure.message : 'Ricerca non disponibile. Riprova.' });
    });
    return () => controller.abort();
  }, [connection, organization, request, requestKey, queryChanging, validDates]);

  useEffect(() => {
    const refresh = () => setRevision(previous => previous + 1);
    window.addEventListener(documentIntakeChangeEvent, refresh);
    window.addEventListener('pageshow', refresh);
    window.addEventListener('online', refresh);
    return () => {
      window.removeEventListener(documentIntakeChangeEvent, refresh);
      window.removeEventListener('pageshow', refresh);
      window.removeEventListener('online', refresh);
    };
  }, []);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmittedTerm(needle);
    setPage(1);
    setRevision(previous => previous + 1);
  }

  function changeFilter<Key extends keyof Filters>(key: Key, value: Filters[Key]) {
    setFilters(previous => ({ ...previous, [key]: value }));
    setPage(1);
  }

  useEffect(() => {
    const closed = wasDetailOpen.current && !detailOpen;
    wasDetailOpen.current = detailOpen;
    if (closed && connection === 'online') {
      (trigger.current?.isConnected ? trigger.current : heading.current)?.focus({ preventScroll: true });
      trigger.current = null;
    }
  }, [connection, detailOpen]);

  function closeDetail() {
    window.history.replaceState(null, '', orgLink(archivePath, identity));
  }

  function goToPage(nextPage: number) {
    setPage(nextPage);
    heading.current?.focus({ preventScroll: true });
  }

  const pending = connection === 'online' && validDates && !current && (needle.length >= 3 || !queryChanging);
  const activeFilters = Object.values(filters).filter(Boolean).length;
  return <Shell identity={identity} section="archivio-documenti">
    <header className={`page-header ${styles.heading}`}>
      <h1>Documenti</h1>
      <Link href={orgLink(`${archivePath}?importa=1`, identity)} className="button primary" prefetch={false}>
        <Upload size={17} aria-hidden="true"/> Importa documento
      </Link>
    </header>
    <nav className={`${styles.tabs} ${styles.sectionTabs}`} aria-label="Sezioni documenti">
      <Link href={orgLink(archivePath, identity)} aria-current="page" prefetch={false}>Tutti</Link>
      <Link href={orgLink(`${archivePath}?vista=caricati`, identity)} prefetch={false}>Caricati</Link>
    </nav>
    <section className="panel" aria-labelledby="document-register-heading" aria-busy={pending}
      data-performance-ready={current?.result ? 'archivio-documenti' : undefined}>
      <header className="panel-header"><div>
        <h2 id="document-register-heading" tabIndex={-1} ref={heading}>Cerca nell’archivio</h2>
      </div></header>
      {connection === 'online' ? <div className={styles.controls}>
        <form className={styles.search} role="search" aria-label="Ricerca documentale" onSubmit={submit}>
          <label className="search-field">
            <Search size={17} aria-hidden="true"/><span className="sr-only">Cerca documenti e record collegati</span>
            <input type="search" name="q" maxLength={250} autoComplete="off" spellCheck={false} value={input}
              onChange={event => setInput(event.target.value)} placeholder="Nome, contenuto o dati collegati"/>
          </label>
          <button type="submit" className="button primary">Cerca</button>
        </form>
        {queryChanging && needle.length > 0 && needle.length < 3 && <p className={styles.hint} role="status">Premi Invio per cercare con meno di tre caratteri.</p>}
        <details className={styles.filters} open={showFilters} onToggle={event => setShowFilters(event.currentTarget.open)}>
          <summary>Filtri{activeFilters ? ` (${activeFilters})` : ''}</summary>
          {showFilters && <>
            <fieldset className={`form-grid ${styles.filterGrid}`}>
              <legend className="sr-only">Filtra i risultati</legend>
              <label>Tipo<select value={filters.kind} onChange={event => changeFilter('kind', event.target.value)}>
                <option value="">Tutti</option>{Object.entries(registerKindLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </select></label>
              <label>Dal<input type="date" value={filters.start_date} onChange={event => changeFilter('start_date', event.target.value)}/></label>
              <label>Al<input type="date" value={filters.end_date} onChange={event => changeFilter('end_date', event.target.value)}/></label>
              <label>Stato<select value={filters.status} onChange={event => changeFilter('status', event.target.value)}>
                <option value="">Tutti</option>{Object.entries(registerStatusLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </select></label>
              <label>Corrispondenza<select value={filters.match_source} onChange={event => changeFilter('match_source', event.target.value)}>
                <option value="">Qualsiasi</option>{Object.entries(registerMatchLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </select></label>
              <DocumentTargetPicker organization={organization} type="client" value={filters.client_id} onChange={value => changeFilter('client_id', value)}/>
              <DocumentTargetPicker organization={organization} type="site" value={filters.site_id} onChange={value => changeFilter('site_id', value)}/>
            </fieldset>
            <button type="button" className="button secondary" onClick={() => { setFilters(emptyFilters); setPage(1); }} disabled={!activeFilters}>Azzera filtri</button>
          </>}
        </details>
      </div> : <p className={styles.message} role="status">{documentConnectionMessage(connection)}</p>}
      {connection === 'online' && !validDates && <p className={`form-error ${styles.message}`} role="alert">La data iniziale deve precedere quella finale.</p>}
      {pending && <p className={styles.message} role="status">Caricamento documenti…</p>}
      {current?.error && <div className={styles.message}>
        <p className="form-error" role="alert">{current.error}</p>
        <button type="button" className="button secondary" onClick={() => setRevision(previous => previous + 1)}>Riprova</button>
      </div>}
      {current?.result && <>
        {!current.result.results.length && <p className={styles.message} role="status">{submittedTerm || activeFilters ? 'Nessuna corrispondenza.' : 'Nessun documento disponibile.'}</p>}
        {current.result.results.length > 0 && <ul className={styles.list} aria-label="Risultati" role="list">
          {current.result.results.map(result => {
            const href = result.id ? detailHref(identity, result.id, result.page_number ?? 0) : safeInternalLink(result.href);
            return <li className={styles.row} key={`${result.source}:${result.source_id}`}>
              {href ? <Link href={href} prefetch={false} onClick={event => { trigger.current = event.currentTarget; }}
                onNavigate={event => {
                  if (!result.id) return;
                  event.preventDefault();
                  window.history.pushState(null, '', href);
                }}><DocumentMatch value={result.title} term={submittedTerm}/></Link>
                : <strong><DocumentMatch value={result.title} term={submittedTerm}/></strong>}
              <p className={styles.caption}>
                <span>{registerKindLabels[result.kind] ?? result.kind}</span>
                {result.created_at && <time dateTime={result.created_at}>{registerDate(result.created_at)}</time>}
                {result.status && <span>{registerStatusLabels[result.status] ?? result.status}</span>}
                {result.archived && <span>Archiviato</span>}
                {submittedTerm && result.match_source && <span>{registerMatchLabels[result.match_source] ?? result.match_source}
                  {result.page_number ? ` · Pagina ${result.page_number}` : ''}</span>}
              </p>
              {result.snippet && <p className={styles.snippet}><DocumentMatch value={result.snippet} term={submittedTerm}/></p>}
            </li>;
          })}
        </ul>}
        {(current.result.has_more || page > 1) && <nav className={styles.navigation} aria-label="Paginazione documenti">
          <button type="button" className="button secondary" disabled={page === 1} onClick={() => goToPage(page - 1)}><ChevronLeft size={16} aria-hidden="true"/> Indietro</button>
          <span aria-live="polite">Pagina {current.result.page}</span>
          <button type="button" className="button secondary" disabled={!current.result.has_more || page >= 1000} onClick={() => goToPage(page + 1)}>Avanti <ChevronRight size={16} aria-hidden="true"/></button>
        </nav>}
      </>}
    </section>
    {detailOpen && <DocumentRegisterDetail key={`${documentId}:${detailPage}`}
      organization={organization} id={documentId} initialPage={detailPage} term={submittedTerm} onClose={closeDetail}
      onChange={() => setRevision(previous => previous + 1)}/>}
  </Shell>;
}
