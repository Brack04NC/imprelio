'use client';

import { StatusToast } from './feedback-toast';
import Link from 'next/link';
import { ArrowLeft, ArrowUpRight, Check, ClipboardList, FileUp, FolderOpen, HardHat, Pencil, Plus, Printer, Save, Trash2 } from 'lucide-react';
import { memo, useCallback, useEffect, useEffectEvent, useId, useMemo, useRef, useState, type DragEvent, type FormEvent } from 'react';
import { canManageSites } from '@/lib/organization-roles';
import type { z } from 'zod';
import { ContextActions, type ContextAction } from './context-actions';
import { Drawer, type SitePrefill } from './editor';
import { EstimateClientEditor } from './estimate-client-editor';
import { DownloadEstimatePdf, EstimatePdfArchive, useEstimatePdfArchive } from './estimate-pdf-archive';
import { SiteFromEstimate } from './site-from-estimate';
import { RegionalEstimateDrawer, RegionalEstimateSettings, useRegionalEstimate } from './regional-estimate';
import { orgLink } from './shell';
import { useTrashRemoval } from '@/components/trash-removal';
import type { Client, Identity } from '@/lib/domain';
import { documentIntakeHref, type DocumentExtraction } from '@/lib/document-intake';
import { demoKey, getDemo } from '@/lib/demo';
import type { SiteOption } from '@/lib/operation-types';
import { demoSiteOptions } from '@/lib/operations-demo';
import { documentLineTotal, formatEuro } from '@/lib/operation-documents';
import { createEstimateMatcher, itemBilling, priceKindLabels, priceKinds, pricingAction, quoteLineTextLimits,
  quoteLineTextSchema, rateSchema, reviseQuoteLineText,
  type EstimateQuote, type EstimateRate, type QuoteInput, type QuoteLine, type QuoteLineText, type QuoteSummary } from '@/lib/estimate-pricing';
import { createEstimateReviewer, type DraftItem } from '@/lib/estimate-review';
import type { ImportedItem } from '@/lib/estimate-import';
import { italianRegions, type ItalianRegion } from '@/lib/italian-regions';
import { regionalPriceDecimal, type RegionalCatalogEntry } from '@/lib/regional-pricing';
import { estimatePricingKey as localKey, localPrices } from '@/lib/estimate-pricing-demo';
import { isDemoTrashed } from '@/lib/trash-demo';
import { demoTrashKey, isDemoTombstoned } from '@/lib/trash-storage';
import styles from './estimate-pricing.module.css';

type PricingAction = z.infer<typeof pricingAction>;
type Draft = { id: string; title: string; site: string; clientFilter?: string; siteDetails?: SitePrefill; createdSite?: string; importIssue?: string;
  regionalRegion?: ItalianRegion | null; regionalEdition?: string;
  fileName: string; originalFile?: File; documentExtraction?: DocumentExtraction; items: DraftItem[]; warnings: string[]; warningsReviewed: boolean };
const rowsPerPage = 12;
const emptyItems: DraftItem[] = [];
const discardDraftMessage = 'Il preventivo contiene modifiche non salvate. Vuoi abbandonarle?';

function quoteTotal(line: QuoteLine) {
  return documentLineTotal('estimate', { quantity: line.quantity, unit_price: line.price });
}

function euroOrDash(value: string) {
  if (!value) return '—';
  const rate = documentLineTotal('estimate', { quantity: '1', unit_price: value });
  return rate === null ? value + ' €' : formatEuro(rate);
}

function makeDraft(items: ImportedItem[], fileName: string, site: string, warnings: string[] = [], siteDetails?: SitePrefill): Draft {
  const title = fileName.replace(/\.pdf$/i, '').slice(0, 160);
  return { id: crypto.randomUUID(), title, fileName, site, warnings, warningsReviewed: false,
    siteDetails: siteDetails && { ...siteDetails, name: siteDetails.name || title },
    items: items.map(item => ({ ...item, manualPrice: null, selected: true })) };
}

const newRate = (): EstimateRate => ({ id: crypto.randomUUID(), label: '', code: '', phrase: '', unit: 'm²', kind: 'standard', months: null, price: '' });

const demonstration: ImportedItem = {
  reference: '1', code: 'PON-PRIMO-MESE', page: 1, title: 'Allestimento ponteggio',
  description: 'Montaggio ponteggio con un mese di noleggio incluso.', unit: 'm²', quantity: '1900', sourcePrice: '19', sourceTotal: '36100',
};

export function EstimatePricing({ identity, initial, sites, clients, today, indexedPricing, requestedSite, requestedQuote, requestedPdf }: {
  identity: Identity; initial: { rates: EstimateRate[]; quotes: QuoteSummary[] }; sites: SiteOption[];
  clients: Client[]; today: string; indexedPricing: boolean; requestedSite?: string; requestedQuote?: string; requestedPdf?: string;
}) {
  const [interactive, setInteractive] = useState(false);
  useEffect(() => setInteractive(true), []);
  const [rates, setRates] = useState(initial.rates);
  const [quotes, setQuotes] = useState(initial.quotes);
  const [quotesReady, setQuotesReady] = useState(!identity.demo);
  const [savedPage, setSavedPage] = useState(1);
  const [availableSites, setAvailableSites] = useState(sites);
  const [availableClients, setAvailableClients] = useState(clients);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [savedDraft, setSavedDraft] = useState<Draft | null>(null);
  const [draftFilter, setDraftFilter] = useState<'all' | 'review'>('all');
  const [focusedRow, setFocusedRow] = useState<number | null>(null);
  const [page, setPage] = useState(1);
  const [rateEditor, setRateEditor] = useState<EstimateRate | null>(null);
  const [siteEditor, setSiteEditor] = useState(false);
  const [clientEditor, setClientEditor] = useState(false);
  const [textEditor, setTextEditor] = useState<number | null>(null);
  const [regionalEditor, setRegionalEditor] = useState<number | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [rateLoadWarning, setRateLoadWarning] = useState(false);
  const [progress, setProgress] = useState('');
  const [originalPreview, setOriginalPreview] = useState<{ file: File; url: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const pdfRead = useRef<AbortController | null>(null);
  const focusBack = useRef<HTMLElement | null>(null);
  const draftHeading = useRef<HTMLHeadingElement>(null);
  const pageHeading = useRef<HTMLHeadingElement>(null);
  const requestedQuoteOpened = useRef(false);
  const savedQuotesHeading = useRef<HTMLElement>(null);
  const removedQuotes = useRef(new Map<string, QuoteSummary>());
  const draftId = draft?.id;
  const originalFile = draft?.originalFile;
  const originalUrl = originalPreview && originalPreview.file === originalFile ? originalPreview.url : undefined;
  const dirty = Boolean(draft && draft !== savedDraft);
  const stableSite = availableSites.find(site => site.id === requestedSite)?.id ?? '';
  const draftSite = availableSites.find(site => site.id === draft?.site);
  const regionalRegion = draft?.regionalRegion === undefined ? draftSite?.region_code ?? null : draft.regionalRegion;
  const items = draft?.items ?? emptyItems;
  const regional = useRegionalEstimate(identity, regionalRegion, draft?.regionalEdition, items);
  const regionalCatalogName = regional.catalog && italianRegions[regional.catalog.region_code];
  const selectedClient = draft?.clientFilter ?? draftSite?.client_id ?? '';
  const sitesForClient = draft?.clientFilter
    ? availableSites.filter(site => site.client_id === draft.clientFilter)
    : availableSites;
  const sortedClients = useMemo(() => [...availableClients].sort((a, b) => a.name.localeCompare(b.name, 'it')), [availableClients]);
  const suggestedClient = draft?.siteDetails?.clientName.trim() ?? '';
  const suggestedName = selectedClient || availableClients.some(client => client.name.toLocaleLowerCase('it') === suggestedClient.toLocaleLowerCase('it'))
    ? undefined : suggestedClient;
  const archive = useEstimatePdfArchive(identity, stableSite);
  const archivedOriginal = draft ? archive.original(draft.id, draft.site) : undefined;
  const archiveError = draft ? archive.saveError(draft.id, draft.site) : '';
  const listino = useMemo(() => [...rates].sort((a, b) => a.label.localeCompare(b.label, 'it')), [rates]);
  const editingItem = textEditor === null ? undefined : draft?.items[textEditor];
  const savedPageCount = Math.max(1, Math.ceil(quotes.length / rowsPerPage));
  const visibleSavedPage = Math.min(savedPage, savedPageCount);
  const trash = useTrashRemoval(identity, { kind: 'quote', onChange(action, id) {
    if (action === 'delete') {
      setQuotes(current => current.filter(quote => quote.id !== id));
      if (draft?.id === id) {
        setDraft(null); setSavedDraft(null); setDraftFilter('all'); setFocusedRow(null); setPage(1); setNotice('');
      }
    } else {
      const restored = removedQuotes.current.get(id);
      if (restored) setQuotes(current => [restored, ...current.filter(quote => quote.id !== id)]
        .sort((first, second) => second.created_at.localeCompare(first.created_at) || first.id.localeCompare(second.id)));
      removedQuotes.current.delete(id);
    }
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) (savedQuotesHeading.current ?? pageHeading.current)?.focus();
    });
  } });

  useEffect(() => {
    if (!identity.demo) return;
    function sync() {
      const stored = localPrices();
      const options = demoSiteOptions(today, true);
      setAvailableSites(options);
      setAvailableClients(getDemo(today).clients);
      setRates(stored.rates);
      const scoped = options.some(site => site.id === requestedSite) ? requestedSite : undefined;
      setQuotes(stored.quotes.filter(quote => !scoped || quote.site_id === scoped));
      setQuotesReady(true);
    }
    sync();
    const onStorage = (event: StorageEvent) => { if ([localKey, demoKey, demoTrashKey, null].includes(event.key)) sync(); };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [identity.demo, requestedSite, today]);

  useEffect(() => {
    if (draftId) draftHeading.current?.focus();
  }, [draftId]);

  useEffect(() => () => pdfRead.current?.abort(), []);

  useEffect(() => {
    if (!originalFile) {
      setOriginalPreview(null);
      return;
    }
    const url = URL.createObjectURL(originalFile.slice(0, originalFile.size, 'application/pdf'));
    setOriginalPreview({ file: originalFile, url });
    return () => URL.revokeObjectURL(url);
  }, [originalFile]);

  useEffect(() => {
    if (!dirty) return;
    function warnBeforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = '';
    }
    function warnBeforeNavigation(event: MouseEvent) {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
      if (!link || (link.target && link.target !== '_self') || link.hasAttribute('download')) return;
      const destination = new URL(link.href);
      const here = window.location;
      if (destination.origin !== here.origin || destination.pathname.startsWith('/api/')
        || (destination.pathname === here.pathname && destination.search === here.search)) return;
      if (!window.confirm(discardDraftMessage)) {
        event.preventDefault();
        event.stopPropagation();
      }
    }
    window.addEventListener('beforeunload', warnBeforeUnload);
    document.addEventListener('click', warnBeforeNavigation, true);
    return () => {
      window.removeEventListener('beforeunload', warnBeforeUnload);
      document.removeEventListener('click', warnBeforeNavigation, true);
    };
  }, [dirty]);

  const reviewItems = useMemo(() => createEstimateReviewer(createEstimateMatcher(rates, indexedPricing), indexedPricing), [rates, indexedPricing]);
  const review = useMemo(() => reviewItems(items), [items, reviewItems]);
  const { included, appliedRates, pending, lines, total } = useMemo(() => {
    const included = review.filter(row => row.item.selected);
    return {
      included, appliedRates: included.filter(row => row.appliedRate).length,
      pending: included.filter(row => !row.line),
      lines: included.flatMap(row => row.line ?? []),
      total: included.reduce((sum, row) => sum + (row.total ?? 0n), 0n),
    };
  }, [review]);
  // Leave a resolved row in view while its inputs still have focus. Removing it
  // after the first valid digit interrupts typing and can change the final price.
  const filtered = draftFilter === 'all' ? review : review.filter(row =>
    row.index === focusedRow || (row.item.selected && !row.line));
  const pages = Math.max(1, Math.ceil(filtered.length / rowsPerPage));
  const currentPage = Math.min(page, pages);
  const regionalRow = regionalEditor === null ? undefined : review[regionalEditor];
  const ready = Boolean(draftSite && draft?.title.trim() && lines.length && !pending.length
    && (!draft.warnings.length || draft.warningsReviewed));

  function setItem(index: number, patch: Partial<DraftItem>) {
    setDraft(current => current && { ...current, items: current.items.map((item, i) => i === index ? { ...item, ...patch } : item) });
  }

  function closeRegional() {
    setRegionalEditor(null);
    requestAnimationFrame(() => {
      if (focusBack.current?.isConnected) focusBack.current.focus();
      else draftHeading.current?.focus();
    });
  }

  function changeRegionalContext(region: ItalianRegion | null, edition?: string) {
    if (!draft) return;
    const withReferences = draft.items.some(item => item.regionalReference);
    if (withReferences && !window.confirm('Cambiando regione o edizione, i prezzi regionali già applicati diventano prezzi manuali. Continuare?')) return;
    setDraft({ ...draft, regionalRegion: region, regionalEdition: edition,
      items: withReferences ? draft.items.map(item => ({ ...item, regionalReference: undefined })) : draft.items });
  }

  function applyRegional(entry: RegionalCatalogEntry) {
    const catalog = regional.catalog;
    if (!catalog || !draft || regionalEditor === null || entry.catalog_id !== catalog.id) return;
    const price = regionalPriceDecimal(entry.price_cents);
    setDraft({ ...draft, regionalRegion: catalog.region_code, regionalEdition: catalog.id, items: draft.items.map((item, index) =>
      index !== regionalEditor ? item : { ...item, saved: false, manualPrice: price,
        regionalReference: { edition_id: catalog.id, edition: catalog.edition, code: entry.code, price,
          region_code: catalog.region_code, source_url: catalog.source_url } }) });
    closeRegional();
  }

  async function remote(query: URLSearchParams, action?: PricingAction, signal?: AbortSignal) {
    query.set('azienda', identity.org.id);
    const response = await fetch('/api/prezzi-computo?' + query, {
      cache: 'no-store', signal,
      ...(action ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(action) } : {}),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Operazione non riuscita.');
    return result;
  }

  async function transact<T>(work: () => Promise<T>) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError(''); setNotice('');
    try { return await work(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Operazione non riuscita.'); }
    finally { lock.current = false; setBusy(false); }
  }

  async function loadPdf(file: File) {
    await transact(async () => {
      const read = new AbortController();
      pdfRead.current = read;
      setProgress('Apertura del PDF…');
      try {
        const { extractEstimate } = await import('@/lib/estimate-pdf');
        const latestRates: Promise<EstimateRate[] | null> = identity.demo ? Promise.resolve(localPrices().rates)
          : remote(new URLSearchParams({ vista: 'listino' }), undefined, read.signal).catch(() => null);
        const [{ items, warnings, siteDetails, importIssue, documentExtraction }, refreshedRates] = await Promise.all([
          extractEstimate(file, setProgress, read.signal),
          latestRates,
        ]);
        if (read.signal.aborted || (dirty && !window.confirm(discardDraftMessage))) return;
        if (refreshedRates) setRates(refreshedRates);
        setRateLoadWarning(refreshedRates === null);
        const fileName = file.name.slice(0, 250);
        const sameFile = draft?.fileName === fileName;
        const site = sameFile ? draft.site : stableSite;
        setDraft({ ...makeDraft(items, fileName, site, warnings, siteDetails), clientFilter: sameFile ? draft.clientFilter : undefined,
          importIssue, originalFile: file, documentExtraction });
        setSavedDraft(null); setDraftFilter('all'); setFocusedRow(null); setPage(1);
      } catch (failure) {
        if (!read.signal.aborted) throw failure;
      } finally {
        read.abort();
        pdfRead.current = null;
        setProgress('');
      }
    });
  }

  const openRate = useCallback((rate: EstimateRate, trigger: HTMLElement) => {
    focusBack.current = trigger;
    setRateEditor(rate);
  }, []);
  function closeRate() {
    setRateEditor(null);
    requestAnimationFrame(() => focusBack.current?.isConnected && focusBack.current.focus());
  }

  function closeText() {
    setTextEditor(null);
    requestAnimationFrame(() => focusBack.current?.isConnected && focusBack.current.focus());
  }

  function closeSite() {
    setSiteEditor(false);
    requestAnimationFrame(() => {
      if (focusBack.current?.isConnected) focusBack.current.focus();
      else document.getElementById('estimate-site')?.focus();
    });
  }

  function siteCreated(site: SiteOption) {
    setAvailableSites(previous => [site, ...previous.filter(item => item.id !== site.id)]);
    if (site.client_id) rememberClient({ id: site.client_id, name: site.client });
    setDraft(current => current && { ...current, site: site.id, clientFilter: site.client_id ?? '', createdSite: site.id });
    setNotice(draft?.importIssue ? 'Cantiere creato dai dati del computo.' : 'Cantiere creato e selezionato per il preventivo.');
    closeSite();
  }

  function rememberClient(client: Client) {
    setAvailableClients(previous => [client, ...previous.filter(item => item.id !== client.id)]);
  }

  function chooseClient(client: string) {
    const matches = client ? availableSites.filter(site => site.client_id === client) : [];
    setDraft(current => current && { ...current, clientFilter: client,
      site: !client || matches.some(site => site.id === current.site) ? current.site : matches.length === 1 ? matches[0].id : '' });
    setNotice('');
  }

  function closeClient() {
    setClientEditor(false);
    requestAnimationFrame(() => focusBack.current?.isConnected && focusBack.current.focus());
  }

  function clientCreated(client: Client) {
    rememberClient(client);
    chooseClient(client.id);
    setNotice('Cliente creato e selezionato.');
    closeClient();
  }

  async function saveRate(rate: EstimateRate) {
    if (identity.demo) {
      const state = localPrices();
      localStorage.setItem(localKey, JSON.stringify({ ...state, rates: [rate, ...state.rates.filter(item => item.id !== rate.id)] }));
    } else await remote(new URLSearchParams(), { action: 'save_rate', rate });
    setRates(current => [rate, ...current.filter(item => item.id !== rate.id)]);
    setNotice('Prezzo salvato nel listino.');
    closeRate();
  }

  async function removeRate(rate: EstimateRate) {
    if (identity.demo) {
      const state = localPrices();
      localStorage.setItem(localKey, JSON.stringify({ ...state, rates: state.rates.filter(item => item.id !== rate.id) }));
    } else await remote(new URLSearchParams(), { action: 'remove_rate', id: rate.id });
    setRates(current => current.filter(item => item.id !== rate.id));
    setNotice('Prezzo rimosso dal listino.');
    closeRate();
  }

  async function saveQuote() {
    if (!draft || !ready) return;
    await transact(async () => {
      const quote: QuoteInput = { id: draft.id, site_id: draft.site, title: draft.title.trim(), source_name: draft.fileName, lines,
        ...(draft.regionalRegion !== undefined || regional.enabled && regionalRegion ? { region_code: regionalRegion } : {}),
        ...(draft.regionalEdition || draft.regionalRegion !== undefined ? { regional_catalog_id: draft.regionalEdition ?? null } : {}) };
      if (draft.originalFile && !archivedOriginal && archive.state === 'ready'
        && !await archive.save(draft.id, draft.site, draft.originalFile, draft.documentExtraction)) return;
      let summary: QuoteSummary;
      if (identity.demo) {
        if (isDemoTrashed('quote', quote.id)) throw new Error('Il preventivo è nel cestino. Ripristinalo prima di salvarlo.');
        if (isDemoTombstoned('site', quote.site_id)) throw new Error('Il cantiere selezionato non è disponibile.');
        const stored = localPrices();
        const created_at = stored.quotes.find(item => item.id === quote.id)?.created_at ?? new Date().toISOString();
        const value = { ...quote, created_at };
        localStorage.setItem(localKey, JSON.stringify({ ...stored, quotes: [value, ...stored.quotes.filter(item => item.id !== quote.id)] }));
        summary = { id: value.id, site_id: value.site_id, title: value.title, source_name: value.source_name, created_at };
      } else summary = await remote(new URLSearchParams(), { action: 'save_quote', quote });
      const prices = new Map(included.map(row => [row.index, row.line?.price]));
      const saved = { ...draft, items: draft.items.map((item, index) => {
        const price = prices.get(index);
        return price === undefined ? item : { ...item, manualPrice: price, saved: true };
      }) };
      setDraft(current => current === draft ? saved : current);
      setSavedDraft(saved);
      setQuotes(current => [summary, ...current.filter(item => item.id !== quote.id)]);
      setSavedPage(1);
      setNotice('Preventivo salvato.');
    });
  }

  async function openQuote(id: string, site?: string) {
    if (dirty && !window.confirm(discardDraftMessage)) return;
    await transact(async () => {
      const quote: EstimateQuote | undefined = identity.demo ? localPrices().quotes.find(item => item.id === id)
        : await remote(new URLSearchParams({ id }));
      if (!quote || (site && quote.site_id !== site)) throw new Error('Preventivo non disponibile.');
      const saved = { id: quote.id, site: quote.site_id, title: quote.title, fileName: quote.source_name,
        regionalRegion: quote.region_code ?? undefined, regionalEdition: quote.regional_catalog_id ?? undefined,
        warnings: [], warningsReviewed: true,
        items: quote.lines.map(line => ({ ...line, manualPrice: line.price, selected: true, saved: true, sourceChecked: true })) };
      setDraft(saved); setSavedDraft(saved);
      setDraftFilter('all'); setFocusedRow(null); setPage(1);
    });
  }

  const openRequestedQuote = useEffectEvent((id: string) => {
    const match = quotes.find(quote => quote.id === id && (!requestedSite || quote.site_id === requestedSite));
    if (match) void openQuote(match.id, match.site_id);
    else setError('Il preventivo collegato non è più disponibile.');
  });

  useEffect(() => {
    if (!requestedQuote || !quotesReady || busy || archive.saving || requestedQuoteOpened.current) return;
    requestedQuoteOpened.current = true;
    openRequestedQuote(requestedQuote);
  }, [requestedQuote, quotesReady, busy, archive.saving]);

  function requestQuoteRemoval(quote: QuoteSummary, trigger?: HTMLElement) {
    const detail = dirty && draft?.id === quote.id ? 'Le modifiche non salvate al preventivo aperto verranno perse.' : undefined;
    removedQuotes.current.set(quote.id, quote);
    trash.request(quote.id, quote.title, trigger, detail);
  }

  function ruleFor(item: DraftItem) {
    const scope = itemBilling(item);
    const kind = scope.kind === 'unknown' ? 'standard' : scope.kind;
    return { ...newRate(), label: item.title.slice(0, 120), code: item.code.slice(0, 80), phrase: (item.sourceTitle ?? item.title).slice(0, 200),
      unit: item.unit, kind, months: kind === 'rental' ? scope.months : null };
  }

  const operationReady = interactive && !busy && !archive.saving
    && (!requestedQuote || draft?.id === requestedQuote) && (!requestedPdf || archive.state === 'ready');
  return <>
    <div className={styles.screen} data-performance-ready={operationReady ? 'preventivi-computo' : undefined}>
      <Link className="button text-button back-link" href={orgLink('/gestione/computi-metrici' + (stableSite ? '?cantiere=' + stableSite : ''), identity)}>
        <ArrowLeft size={16}/> Computi metrici
      </Link>
      <header className="page-header"><div><h1 tabIndex={-1} ref={pageHeading}>Preventivi da PDF</h1>
        <p>Applica il tuo listino al computo e verifica le voci prima di salvare.</p></div>
        <Link className="button secondary" href={orgLink(documentIntakeHref('quote', stableSite || undefined), identity)}>
          <FileUp size={18} aria-hidden="true"/> Importa un preventivo esistente
        </Link>
      </header>
      <PdfImportPanel busy={busy || archive.saving} replacing={Boolean(draft)} onFile={file => void loadPdf(file)} onError={setError}/>
      {!draft && identity.demo && <button className={`button text-button ${styles.example}`} disabled={busy} onClick={() => {
        setDraft(makeDraft([demonstration], 'Esempio ponteggio.pdf', stableSite || availableSites[0]?.id || ''));
        setSavedDraft(null); setPage(1); setDraftFilter('all'); setFocusedRow(null); setError('');
      }}>Prova l’esempio da 1.900 m²</button>}
      {progress && <div className={styles.archiveActions}><p role="status" className={styles.notice}>{progress}</p>
        <button type="button" className="button secondary" onClick={() => pdfRead.current?.abort()}>Annulla lettura</button>
      </div>}
      <StatusToast text={notice} onClose={() => setNotice('')}/>
      {error && <p role="alert" className="form-error">{error}</p>}
      <EstimatePdfArchive identity={identity} archive={archive} sites={availableSites}
        requestedPdf={requestedSite && !stableSite ? undefined : requestedPdf}/>
      <CompanyPriceList listino={listino} openRate={openRate}/>
      {quotes.length > 0 && <details className={`panel ${styles.details}`}><summary ref={savedQuotesHeading}><Save size={18}/> Preventivi salvati <span>{quotes.length}</span></summary>
        <ul className={styles.entries} role="list">{quotes.slice((visibleSavedPage - 1) * rowsPerPage, visibleSavedPage * rowsPerPage).map(quote => {
          const disabled = busy || archive.saving;
          const actions: ContextAction[] = [
            { label: 'Apri preventivo', icon: FolderOpen, disabled, onSelect: () => void openQuote(quote.id) },
            { label: 'Elimina preventivo', icon: Trash2, tone: 'danger', disabled, onSelect: () => requestQuoteRemoval(quote) },
          ];
          return <ContextActions key={quote.id} label={'preventivo ' + quote.title} actions={actions}>
            {({ surface, trigger }) => <li {...surface}>
              <div><strong>{quote.title}</strong><small>{availableSites.find(site => site.id === quote.site_id)?.name ?? quote.source_name}</small></div>
              <div className={styles.entryActions}>
                <button type="button" className="button secondary" disabled={disabled} data-context-primary
                  aria-label={'Apri preventivo ' + quote.title} onClick={() => void openQuote(quote.id)}>Apri</button>
                <button type="button" className="button text-button" disabled={disabled} aria-haspopup="dialog"
                  aria-label={'Elimina preventivo ' + quote.title} onClick={event => requestQuoteRemoval(quote, event.currentTarget)}><Trash2 size={16} aria-hidden="true"/> Elimina</button>
                {trigger}
              </div>
            </li>}
          </ContextActions>;
        })}</ul>
        {quotes.length > rowsPerPage && <div className={styles.historyPages}>
          <button className="button secondary" disabled={visibleSavedPage === 1} onClick={() => setSavedPage(visibleSavedPage - 1)}>Precedenti</button>
          <button className="button secondary" disabled={visibleSavedPage === savedPageCount} onClick={() => setSavedPage(visibleSavedPage + 1)}>Successivi</button>
        </div>}
      </details>}
      {draft && <section className={`panel ${styles.work}`} aria-labelledby="draft-heading" aria-busy={busy}>
        <div className={styles.workHead}><div><h2 id="draft-heading" tabIndex={-1} ref={draftHeading}>{draft.importIssue ? 'Dati del cantiere' : 'Revisione del preventivo'}</h2>
          <p>{draft.fileName}{!draft.importIssue && ` · ${review.length} ${review.length === 1 ? 'voce importata' : 'voci importate'}`}</p>
          {!draft.importIssue && rates.length > 0 && <p role="status">{appliedRates} {appliedRates === 1 ? 'prezzo da listino applicato' : 'prezzi da listino applicati'}</p>}
        </div>
          {!draft.importIssue && <div className={styles.grandTotal}><span>{pending.length ? 'Totale parziale' : 'Totale lavori'}</span><strong>{formatEuro(total)}</strong><small>IVA esclusa</small></div>}
        </div>
        {draft.importIssue && <p className={styles.warning}>{draft.importIssue} Puoi comunque archiviare il PDF originale nel cantiere.</p>}
        {rateLoadWarning && !draft.importIssue && <p role="alert" className={styles.warning}>
          Aggiornamento del listino non riuscito. Verifica i prezzi già caricati oppure importa di nuovo il PDF.
        </p>}
        {draft.warnings.length > 0 && <div className={styles.warning}>
          {draft.warnings.map(warning => <p key={warning}>{warning}</p>)}
          {!draft.importIssue && <label><input type="checkbox" checked={draft.warningsReviewed} disabled={busy} onChange={event => setDraft({ ...draft, warningsReviewed: event.target.checked })}/>
            Ho verificato che le voci importate coprono il preventivo.</label>}
        </div>}
        <div className={`form-grid ${styles.draftFields}`}>
          {!draft.importIssue && <label className={styles.draftTitle}>Titolo preventivo
            <input maxLength={160} value={draft.title} disabled={busy} onChange={event => setDraft({ ...draft, title: event.target.value })}/>
          </label>}
          <label>Cliente
            <select aria-label="Cliente" value={selectedClient} disabled={busy || archive.saving} onChange={event => chooseClient(event.target.value)}>
              <option value="">Tutti i clienti</option>
              {sortedClients.map(client => <option key={client.id} value={client.id}>{client.name}</option>)}
            </select>
          </label>
          <label>Cantiere<select id="estimate-site" aria-label="Cantiere" value={draft.site} disabled={busy || archive.saving} onChange={event => setDraft({ ...draft, site: event.target.value })}>
            <option value="">{draft.clientFilter && !sitesForClient.length ? 'Nessun cantiere per questo cliente' : 'Seleziona il cantiere'}</option>
            {sitesForClient.map(site => <option key={site.id} value={site.id}>{site.name} · {site.city}</option>)}
          </select></label>
        </div>
        <div className={styles.siteActions}>
          <button type="button" className="button secondary" disabled={busy || archive.saving} onClick={event => {
            focusBack.current = event.currentTarget;
            setNotice('');
            setClientEditor(true);
          }}><Plus size={17}/> Nuovo cliente</button>
          {canManageSites(identity.org.role) && (draft.createdSite && draft.createdSite === draft.site ? <Link className="button text-button" href={orgLink('/cantieri/' + draft.createdSite, identity)}>
            Apri il cantiere creato <ArrowUpRight size={16}/>
          </Link> : <button type="button" className="button secondary" disabled={busy || archive.saving} onClick={event => {
            focusBack.current = event.currentTarget;
            setNotice('');
            setSiteEditor(true);
          }}><HardHat size={17}/> Crea cantiere dal computo</button>)}
        </div>
        {draft.originalFile && <div className={styles.archiveActions}>
          {originalUrl && <a className="button secondary" href={originalUrl} target="_blank" rel="noopener noreferrer">Apri PDF originale</a>}
          {archivedOriginal ? <>
            <span role="status">PDF originale salvato nel cantiere.</span>
            <DownloadEstimatePdf identity={identity} file={archivedOriginal} label="Scarica PDF originale"/>
          </> : <button type="button" className="button secondary" disabled={busy || archive.saving || archive.state !== 'ready' || !draftSite}
            onClick={() => { if (draft.originalFile && draftSite) void archive.save(draft.id, draftSite.id, draft.originalFile, draft.documentExtraction); }}>
            <Save size={17} aria-hidden="true"/>{archive.saving ? 'Salvataggio PDF…' : 'Salva PDF originale'}
          </button>}
          {!draftSite && <p>Seleziona o crea un cantiere per archiviare il PDF.</p>}
          {archive.state === 'migration' && <p>Attiva il salvataggio seguendo le istruzioni in Archivio computi PDF.</p>}
          {archive.state === 'error' && <p>Ricarica l’Archivio computi PDF per riprovare.</p>}
          {archiveError && <p role="alert" className="form-error">{archiveError}</p>}
        </div>}
        {!draft.importIssue && <>{regional.enabled && <RegionalEstimateSettings region={regionalRegion} catalog={regional.catalog}
          catalogs={regional.catalogs} edition={draft.regionalEdition} disabled={busy} lookupError={regional.lookupError}
          demo={identity.demo} loading={regional.loading} onRegion={region => changeRegionalContext(region)}
          onEdition={edition => changeRegionalContext(regionalRegion, edition)}/>}
        <div className={styles.toolbar}>
          <button className="button secondary" aria-pressed={draftFilter === 'all'} onClick={() => { setDraftFilter('all'); setPage(1); }}>Tutte ({review.length})</button>
          <button className="button secondary" aria-pressed={draftFilter === 'review'} onClick={() => { setDraftFilter('review'); setPage(1); }}>Da verificare ({pending.length})</button>
          {pending.length > 0 && lines.length > 0 && <button type="button" className="button text-button" disabled={busy} onClick={() => {
            const excluded = new Set(pending.map(row => row.index));
            setDraft(current => current && { ...current, items: current.items.map((item, index) => excluded.has(index) ? { ...item, selected: false } : item) });
          }}>Escludi voci da verificare</button>}
          <span>{included.length} {included.length === 1 ? 'voce inclusa' : 'voci incluse'}</span>
        </div>
        <div className={styles.review}>
          {filtered.slice((currentPage - 1) * rowsPerPage, currentPage * rowsPerPage).map(row => {
            const { item, index } = row;
            const regionalOffer = !row.ocrUnchecked && !item.regionalReference && !row.repeatedCode ? regional.suggestion(item) : null;
            const scope = itemBilling(item);
            const term = scope.kind === 'rental' ? (scope.months === 1 ? '1 mese incluso' : scope.months + ' mesi inclusi')
              : scope.kind === 'extension' ? 'Mese aggiuntivo' : scope.kind === 'unknown' ? 'Durata da verificare' : '';
            return <article key={index} className={styles.row} data-included={item.selected}
              onFocusCapture={() => setFocusedRow(index)} onBlurCapture={event => {
                if (!event.relatedTarget || !event.currentTarget.contains(event.relatedTarget)) {
                  setFocusedRow(current => current === index ? null : current);
                }
              }}>
              <div className={styles.rowIntro}><label className={styles.include}><input type="checkbox" checked={item.selected}
                disabled={busy} aria-label={'Includi voce ' + item.reference} onChange={event => setItem(index, { selected: event.target.checked })}/></label>
                <div><small>Voce {item.reference} · Pag. {item.page}{item.code && ' · ' + item.code}{item.ocr && ' · OCR'}</small>
                  <h3>{item.title}</h3>{term && <span className={styles.term}>{term}</span>}
                  {item.description && item.description !== item.title && <details className={styles.original}><summary>Descrizione della voce</summary><p>{item.description}</p></details>}
                </div></div>
              <div className={styles.rowFields}>
                <label>Quantità<input aria-label={'Quantità voce ' + item.reference} inputMode="decimal" maxLength={14} disabled={busy} value={item.quantity}
                  onChange={event => setItem(index, { quantity: event.target.value, sourceChecked: false })}/></label>
                <label>Unità<input aria-label={'Unità voce ' + item.reference} maxLength={40} disabled={busy} value={item.unit}
                  onChange={event => setItem(index, { unit: event.target.value, regionalReference: undefined, saved: false,
                    sourceChecked: item.ocr ? false : item.sourceChecked })}/></label>
                <label>Prezzo tuo (€)<input aria-label={'Prezzo voce ' + item.reference} inputMode="decimal" maxLength={12} disabled={busy} value={row.price}
                  placeholder="Da inserire" onChange={event => setItem(index, { manualPrice: event.target.value, regionalReference: undefined, saved: false })}/></label>
                <div className={styles.rowAmount}><small>Importo</small><strong>{row.total === null ? '—' : formatEuro(row.total)}</strong></div>
              </div>
              <div className={styles.rowFoot}>
                <span className={item.selected && !row.line ? styles.unmatched : styles.matched}>{item.selected ? row.reason : 'Esclusa'}</span>
                {row.appliedRate && <small>{row.appliedRate.label}</small>}
                {item.sourcePrice && <small>Prezzo unitario PDF {euroOrDash(item.sourcePrice)}</small>}
                {item.regionalReference && <small>{italianRegions[item.regionalReference.region_code]} {item.regionalReference.edition} · {item.regionalReference.code}</small>}
                {regionalOffer && <small>Prezzo {regionalCatalogName} {formatEuro(BigInt(regionalOffer.price_cents))} / {regionalOffer.unit}</small>}
                {item.sourceTotal && (!item.sourcePrice || row.sourceMismatch) && <small>Importo PDF {euroOrDash(item.sourceTotal)}</small>}
                {(row.sourceMismatch || row.ocrUnchecked) && <button className="button text-button" type="button"
                  disabled={busy || Boolean(row.ocrUnchecked && (!row.validQuantity || !item.unit.trim()))}
                  onClick={() => setItem(index, { sourceChecked: true })}>{row.ocrUnchecked ? 'Conferma quantità e unità' : 'Conferma quantità'}</button>}
                {item.manualPrice !== null && <button className="button text-button" type="button" disabled={busy} onClick={() => setItem(index, { manualPrice: null, regionalReference: undefined, saved: false })}>Usa listino</button>}
                {regionalCatalogName && <button className="button text-button" type="button" disabled={busy || row.ocrUnchecked}
                  aria-label={`Confronta prezzo ${regionalCatalogName} per voce ${item.reference}`}
                  onClick={event => { focusBack.current = event.currentTarget; setRegionalEditor(index); }}>
                  Confronta prezzo {regionalCatalogName}
                </button>}
                <button className="button text-button" type="button" disabled={busy} aria-label={'Modifica testo voce ' + item.reference}
                  onClick={event => { focusBack.current = event.currentTarget; setTextEditor(index); }}><Pencil size={15}/> Modifica testo</button>
                <button className="button text-button" type="button" disabled={busy || row.ocrUnchecked}
                  aria-label={(row.appliedRate ? 'Apri prezzo di listino per voce ' : 'Crea prezzo per voce ') + item.reference} onClick={event => {
                  const rate = row.appliedRate ?? { ...ruleFor(item), price: row.price };
                  openRate(rate, event.currentTarget);
                }}>{row.appliedRate ? 'Apri prezzo di listino' : 'Aggiungi al listino'}</button>
              </div>
            </article>;
          })}
          {!filtered.length && included.length > 0 && <p className={styles.complete}><Check size={18}/> Tutte le voci incluse hanno un prezzo.</p>}
        </div>
        {pages > 1 && <div className={styles.pagination}><span>Pagina {currentPage} di {pages}</span>
          <button className="button secondary" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>Indietro</button>
          <button className="button secondary" disabled={currentPage >= pages} onClick={() => setPage(currentPage + 1)}>Avanti</button></div>}
        <footer className={styles.actions}>
          {dirty && <p>Preventivo in revisione. Salva per ritrovarlo nei preventivi salvati.</p>}
          {pending.length > 0 && <p>Verifica i dati e i prezzi delle voci incluse.</p>}
          {!draftSite && <p>Seleziona il cantiere per salvare.</p>}
          {!included.length && <p>Includi almeno una voce nel preventivo.</p>}
          <button type="button" className="button secondary" disabled={!ready || busy} onClick={() => window.print()}><Printer size={17}/> Stampa o salva PDF</button>
          <button type="button" className="button primary" disabled={!ready || busy || archive.saving
            || (Boolean(draft.originalFile) && !archivedOriginal && archive.state === 'loading')}
            onClick={() => void saveQuote()}><Save size={17}/> Salva preventivo</button>
        </footer></>}
      </section>}
      {canManageSites(identity.org.role) && siteEditor && draft && <SiteFromEstimate prefill={draft.siteDetails ?? { name: draft.title, city: '', address: '', clientName: '' }}
        clientId={selectedClient || undefined} identity={identity} today={today} onClose={closeSite} onCreated={siteCreated}/>}
      {clientEditor && <EstimateClientEditor identity={identity} today={today} initialName={suggestedName} onClose={closeClient} onCreated={clientCreated}/>}
      {textEditor !== null && editingItem && <LineTextEditor item={editingItem} onClose={closeText} onApply={updated => {
        setItem(textEditor, reviseQuoteLineText(editingItem, updated));
        closeText();
      }}/>}
      {regionalRow && regional.catalog && <RegionalEstimateDrawer identity={identity} catalog={regional.catalog} item={regionalRow.item}
        suggestion={regionalRow.repeatedCode ? null : regional.suggestion(regionalRow.item)}
        companyPrice={regionalRow.match.rate?.price ?? ''} currentPrice={regionalRow.price}
        onApply={applyRegional} onClose={closeRegional}/>}
      {rateEditor && <RateEditor key={rateEditor.id} rate={rateEditor} existing={rates.some(rate => rate.id === rateEditor.id)} onClose={closeRate}
        onSave={saveRate} onRemove={removeRate}/>}
    </div>
    {draft && ready && draftSite && <PrintQuote draft={draft} site={draftSite} org={identity.org.name} lines={lines} total={total}/>}
    {trash.feedback}
  </>;
}

const CompanyPriceList = memo(function CompanyPriceList({ listino, openRate }: {
  listino: EstimateRate[]; openRate: (rate: EstimateRate, trigger: HTMLElement) => void;
}) {
  return <details className={`panel ${styles.details}`}>
    <summary><ClipboardList size={18}/> Listino aziendale <span>{listino.length} {listino.length === 1 ? 'prezzo' : 'prezzi'}</span></summary>
    <div className={styles.panelContent}>
      <p>Il listino compila il prezzo delle voci compatibili per codice o testo, unità e durata del noleggio. Per le righe lette da scansione, conferma prima quantità e unità.</p>
      <button className="button secondary" onClick={event => openRate(newRate(), event.currentTarget)}><Plus size={17}/> Aggiungi prezzo</button>
      {listino.length > 0 && <ul className={styles.entries}>{listino.map(rate =>
        <li key={rate.id}><div><strong>{rate.label}</strong><small>{[rate.code, rate.phrase, priceKindLabels[rate.kind], rate.months ? rate.months + (rate.months === 1 ? ' mese' : ' mesi') : ''].filter(Boolean).join(' · ')}</small></div>
          <b>{euroOrDash(rate.price)} / {rate.unit}</b>
          <button className="button text-button" aria-label={'Modifica prezzo ' + rate.label} onClick={event => openRate(rate, event.currentTarget)}><Pencil size={15}/><span>Modifica</span></button></li>)}</ul>}
    </div>
  </details>;
});

function PdfImportPanel({ busy, replacing, onFile, onError }: {
  busy: boolean; replacing: boolean; onFile: (file: File) => void; onError: (message: string) => void;
}) {
  const titleId = useId();
  const hintsId = useId();
  const fileDragDepth = useRef(0);
  const [dragging, setDragging] = useState(false);

  function drop(event: DragEvent<HTMLElement>) {
    const files = event.dataTransfer.files;
    if (!files.length) return;
    event.preventDefault();
    fileDragDepth.current = 0;
    setDragging(false);
    if (busy) return;
    if (files.length > 1) {
      onError('Importa un PDF alla volta.');
      return;
    }
    onFile(files[0]);
  }

  return <section className={styles.dropZone} aria-labelledby={titleId} data-dragging={dragging && !busy}
    onDragEnter={event => {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      fileDragDepth.current += 1;
      setDragging(true);
    }}
    onDragOver={event => {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = busy ? 'none' : 'copy';
    }}
    onDragLeave={() => {
      fileDragDepth.current = Math.max(0, fileDragDepth.current - 1);
      if (fileDragDepth.current === 0) setDragging(false);
    }}
    onDrop={drop}>
    <div className={styles.dropContent}>
      <span className={styles.dropIcon}><FileUp size={25} aria-hidden="true"/></span>
      <div>
        <h2 id={titleId}>{replacing ? 'Importa un altro computo PDF' : 'Trascina qui il computo PDF'}</h2>
        <p id={hintsId}>PDF fino a 25 MB. Il browser legge il testo e riconosce fino a 4 pagine scansionate per file.</p>
      </div>
    </div>
    <label className={`button primary ${styles.upload}`}>Importa PDF
      <input aria-label="Importa PDF" aria-describedby={hintsId} type="file" accept=".pdf,application/pdf" disabled={busy} onChange={event => {
        const file = event.target.files?.[0];
        if (file) onFile(file);
        event.target.value = '';
      }}/></label>
  </section>;
}

function LineTextEditor({ item, onClose, onApply }: { item: DraftItem; onClose: () => void; onApply: (value: QuoteLineText) => void }) {
  const [error, setError] = useState('');
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = quoteLineTextSchema.safeParse(Object.fromEntries(new FormData(event.currentTarget)));
    if (!text.success) {
      setError('Inserisci un titolo per la voce e controlla la lunghezza dei testi.');
      return;
    }
    onApply(text.data);
  }
  return <Drawer title={`Modifica voce ${item.reference}`} onClose={onClose}>
    <form className="editor-form" onSubmit={submit}>
      <fieldset className="form-grid drawer-fields">
        <label>Titolo voce<input name="title" autoFocus required maxLength={quoteLineTextLimits.title}
          defaultValue={item.title.slice(0, quoteLineTextLimits.title)}/></label>
        <label>Descrizione voce<textarea name="description" rows={8} maxLength={quoteLineTextLimits.description}
          defaultValue={item.description.slice(0, quoteLineTextLimits.description)}/></label>
        <p className={styles.rateHint}>Il preventivo usa questi testi. Il listino continua a basarsi sulla voce originale.</p>
        {error && <p className="form-error" role="alert">{error}</p>}
      </fieldset>
      <footer className="drawer-footer">
        <button type="button" className="button secondary" onClick={onClose}>Annulla</button>
        <button type="submit" className="button primary">Applica modifiche</button>
      </footer>
    </form>
  </Drawer>;
}

function RateEditor({ rate, existing, onSave, onRemove, onClose }: {
  rate: EstimateRate; existing: boolean; onSave: (value: EstimateRate) => Promise<void>;
  onRemove: (value: EstimateRate) => Promise<void>; onClose: () => void;
}) {
  const [fields, setFields] = useState(rate);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = rateSchema.safeParse(fields);
    if (!parsed.success) {
      const detail = parsed.error.issues.find(issue => issue.code === 'custom' && !issue.path.length)?.message;
      setError(detail ?? 'Controlla nome, unità, durata e prezzo.');
      return;
    }
    await perform(() => onSave(parsed.data));
  }

  async function perform(fn: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setError('');
    try { await fn(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Salvataggio non riuscito.'); }
    finally { setBusy(false); inFlight.current = false; }
  }

  const entries = [
    { key: 'label', label: 'Nome lavorazione', required: true, max: 120 },
    { key: 'code', label: 'Codice nel computo', max: 80 },
    { key: 'phrase', label: 'Parole nel titolo o all’inizio della descrizione', max: 200 },
    { key: 'unit', label: 'Unità di misura', required: true, max: 40 },
  ] as const;
  return <Drawer title={existing ? 'Modifica prezzo' : 'Aggiungi prezzo al listino'} onClose={onClose} busy={busy}>
    <form className="editor-form" onSubmit={submit}>
      <fieldset className="form-grid drawer-fields" disabled={busy}>
        {entries.map(input => <label key={input.key}>{input.label}<input required={'required' in input} autoFocus={input.key === 'label'}
          maxLength={input.max} value={fields[input.key]} onChange={event => setFields({ ...fields, [input.key]: event.target.value })}/></label>)}
        <label>Tipo di prezzo<select aria-label="Tipo di prezzo" value={fields.kind} onChange={event => {
          const kind = event.target.value as EstimateRate['kind'];
          setFields({ ...fields, kind, months: kind === 'rental' ? 1 : null });
        }}>{priceKinds.map(kind => <option key={kind} value={kind}>{priceKindLabels[kind]}</option>)}</select></label>
        {fields.kind === 'rental' && <label>Mesi di noleggio inclusi<input type="number" min={1} max={120} step={1} required
          value={fields.months ?? ''} onChange={event => setFields({ ...fields, months: event.target.value ? Number(event.target.value) : null })}/></label>}
        <label>Prezzo unitario (€)<input inputMode="decimal" maxLength={12} required value={fields.price}
          onChange={event => setFields({ ...fields, price: event.target.value })}/></label>
        <p className={styles.rateHint}>Inserisci un codice o le parole da cercare. Compila entrambi se il codice si ripete in più lavorazioni.</p>
        {error && <p className="form-error" role="alert">{error}</p>}
      </fieldset>
      <footer className="drawer-footer">
        {existing && <button className="button text-button" type="button" disabled={busy} onClick={() => void perform(() => onRemove(rate))}><Trash2 size={17}/> Rimuovi prezzo</button>}
        <button className="button secondary" type="button" disabled={busy} onClick={onClose}>Annulla</button>
        <button className="button primary" disabled={busy}>Salva prezzo</button>
      </footer>
    </form>
  </Drawer>;
}

function PrintQuote({ draft, site, org, lines, total }: { draft: Draft; site: SiteOption; org: string; lines: QuoteLine[]; total: bigint }) {
  return <section className={styles.print}>
    <header><p>{org}</p><h1>{draft.title}</h1><p>{site.name} · {site.city}{site.client && ' · ' + site.client}</p>
      <small>Computo di partenza {draft.fileName}</small></header>
    <table><thead><tr><th>Voce</th><th>Descrizione</th><th>U.M.</th><th>Quantità</th><th>Prezzo</th><th>Importo</th></tr></thead>
      <PrintLines lines={lines}/></table>
    <p className={styles.printTotal}><b>Totale lavori {formatEuro(total)}</b> · IVA esclusa</p>
  </section>;
}

const PrintLines = memo(function PrintLines({ lines }: { lines: QuoteLine[] }) {
  return <tbody>{lines.map((line, index) => <PrintLine key={index} line={line}/>)}</tbody>;
});

const PrintLine = memo(function PrintLine({ line }: { line: QuoteLine }) {
  return <tr><td>{line.reference}{line.code && <small>{line.code}</small>}</td>
    <td><b>{line.title}</b>{line.description && line.description !== line.title && <small className={styles.printDescription}>{line.description}</small>}</td><td>{line.unit}</td>
    <td>{line.quantity.replace('.', ',')}</td><td>{euroOrDash(line.price)}</td><td>{formatEuro(quoteTotal(line)!)}</td></tr>;
});
