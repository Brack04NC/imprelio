'use client';

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Search } from 'lucide-react';
import { Drawer } from './editor';
import { formatDate, romeDate, type Identity } from '@/lib/domain';
import type { ImportedItem } from '@/lib/estimate-import';
import { marcheCatalogSource, marcheRegionCode, regionalCatalogEntrySchema, regionalCodeKey, regionalPriceDecimal,
  type RegionalCatalogEdition, type RegionalCatalogEntry, type RegionalCatalogSearch } from '@/lib/regional-pricing';
import { compareRegionalWork } from '@/lib/regional-estimate-matching';
import { italianRegionOptions, italianRegions, type ItalianRegion } from '@/lib/italian-regions';
import { formatEuro } from '@/lib/operation-documents';
import styles from './regional-estimate.module.css';

const demoEdition: RegionalCatalogEdition = {
  id: 'c6d4cdd7-e900-4e92-8ee9-8db96ce5c12f', region_code: marcheRegionCode, edition: 'Esempio demo',
  title: 'Catalogo dimostrativo', decision: 'Voci fittizie', source_url: marcheCatalogSource,
  workbook_url: marcheCatalogSource, valid_from: '2026-01-01', valid_to: '2099-12-31', sha256: '0'.repeat(64),
};
const demoEntries: RegionalCatalogEntry[] = [
  { id: '8cf5cf4e-18bf-4ae6-ba9a-75527171b882', catalog_id: demoEdition.id, code: 'PON-PRIMO-MESE',
    description: 'Montaggio ponteggio con un mese di noleggio incluso.', unit: 'm²', price_cents: 1750 },
  { id: 'b2250c12-b194-479a-be69-97ddd1d98247', catalog_id: demoEdition.id, code: 'PON-MESE-AGGIUNTIVO',
    description: 'Noleggio ponteggio per ogni mese aggiuntivo.', unit: 'm²/mese', price_cents: 310 },
];

const empty: RegionalCatalogSearch = { enabled: false, catalogs: [], catalog: null, entries: [] };
const demoDirectory: RegionalCatalogSearch = { enabled: true, catalogs: [demoEdition], catalog: demoEdition, entries: [] };

async function requestRegional<T>(organization: string, region: ItalianRegion, filters: Record<string, string>, signal?: AbortSignal, payload?: unknown): Promise<T> {
  const params = new URLSearchParams({ azienda: organization, regione: region, ...filters });
  const response = await fetch('/api/prezzario-regionale?' + params, {
    cache: 'no-store', signal,
    ...(payload ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) } : {}),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new Error(result?.error || 'Prezzario temporaneamente non disponibile.');
  return result;
}

export function useRegionalEstimate(identity: Identity, region: ItalianRegion | null, edition: string | undefined, rows: { code: string }[]) {
  const [directory, setDirectory] = useState<{ org: string; key: string; value: RegionalCatalogSearch } | null>(null);
  const [lookup, setLookup] = useState<{ key: string; entries: RegionalCatalogEntry[]; failed: boolean } | null>(null);
  const org = identity.org.id;
  const requestedRegion = region ?? marcheRegionCode;
  const requestedEdition = region ? edition : undefined;
  const directoryKey = JSON.stringify([org, requestedRegion, requestedEdition]);
  useEffect(() => {
    if (identity.demo) return;
    const controller = new AbortController();
    requestRegional<RegionalCatalogSearch>(org, requestedRegion, requestedEdition ? { edizione: requestedEdition } : {}, controller.signal)
      .then(value => { if (!controller.signal.aborted) setDirectory({ org, key: directoryKey, value }); })
      .catch(() => { if (!controller.signal.aborted) setDirectory(current => ({ org, key: directoryKey,
        value: { ...empty, enabled: current?.org === org && current.value.enabled } })); });
    return () => controller.abort();
  }, [identity.demo, org, requestedRegion, requestedEdition, directoryKey]);

  const active = identity.demo ? demoDirectory : directory?.key === directoryKey ? directory.value : empty;
  const enabled = identity.demo || (directory?.org === org && directory.value.enabled);
  const loading = !identity.demo && directory?.key !== directoryKey;
  const catalogs = active.catalogs.filter(item => item.region_code === region);
  const catalog = active.catalog?.region_code === region && (!requestedEdition || active.catalog.id === requestedEdition)
    ? active.catalog : null;
  const catalogId = catalog?.id;
  const inputCodes = useMemo(() => JSON.stringify([...new Set(rows.map(row => row.code))]), [rows]);
  const codeKey = useMemo(() => {
    const codes: string[] = JSON.parse(inputCodes);
    return JSON.stringify([...new Set(codes.map(regionalCodeKey).filter(code => regionalCatalogEntrySchema.shape.code.safeParse(code).success))]);
  }, [inputCodes]);
  const lookupKey = JSON.stringify([org, catalogId, codeKey]);
  useEffect(() => {
    const codes: string[] = JSON.parse(codeKey);
    if (!catalogId || !codes.length || identity.demo) return;
    const controller = new AbortController();
    requestRegional<{ entries: RegionalCatalogEntry[] }>(org, requestedRegion, {}, controller.signal, { catalog_id: catalogId, codes })
      .then(result => { if (!controller.signal.aborted) setLookup({ key: lookupKey, entries: result.entries, failed: false }); })
      .catch(() => { if (!controller.signal.aborted) setLookup({ key: lookupKey, entries: [], failed: true }); });
    return () => controller.abort();
  }, [identity.demo, org, requestedRegion, catalogId, codeKey, lookupKey]);
  const activeLookup = lookup?.key === lookupKey ? lookup : null;
  const matches = identity.demo ? demoEntries : activeLookup?.entries;
  const byCode = useMemo(() => {
    const index = new Map<string, RegionalCatalogEntry | null>();
    for (const entry of matches ?? []) {
      const code = regionalCodeKey(entry.code);
      index.set(code, index.has(code) ? null : entry);
    }
    return index;
  }, [matches]);

  function suggestion(item: ImportedItem) {
    if (!catalog) return null;
    const code = regionalCodeKey(item.code);
    const entry = byCode.get(code);
    return entry && compareRegionalWork(item, entry).certainty === 'same' ? entry : null;
  }
  return { enabled, catalogs, catalog, suggestion, loading, lookupError: activeLookup?.failed ?? false };
}

export function RegionalEstimateSettings({ region, catalog, catalogs, edition, demo, loading, lookupError, disabled, onRegion, onEdition }: {
  region: ItalianRegion | null; catalog: RegionalCatalogEdition | null; catalogs: RegionalCatalogEdition[];
  edition?: string; demo: boolean; loading: boolean; lookupError: boolean; disabled: boolean;
  onRegion: (region: ItalianRegion | null) => void; onEdition: (edition: string | undefined) => void;
}) {
  const today = romeDate();
  const historic = catalog && !demo && (catalog.valid_from > today || catalog.valid_to < today);
  return <section className={styles.settings} aria-labelledby="regional-title">
    <h3 id="regional-title">Prezzario regionale <span className="badge badge-planned">BETA</span></h3>
    <div className={styles.filters}>
      <label>Regione del preventivo<select aria-label="Regione del preventivo" value={region ?? ''} disabled={disabled}
        onChange={event => onRegion((event.target.value || null) as ItalianRegion | null)}>
        <option value="">Seleziona regione</option>{italianRegionOptions.map(([code, name]) => <option value={code} key={code}>{name}</option>)}
      </select></label>
      {catalogs.length > 0 && <label>Edizione regionale<select aria-label="Edizione regionale" value={edition ?? catalog?.id ?? ''}
        disabled={disabled} onChange={event => onEdition(event.target.value || undefined)}>
        <option value="">Scegli edizione</option>
        {catalogs.map(item => <option value={item.id} key={item.id}>{item.title}{item.organization_id ? ' · Aziendale' : ''}</option>)}
      </select></label>}
    </div>
    {!region && <p>Indica la regione del preventivo per vedere il prezzario disponibile.</p>}
    {region && loading && <p role="status">Carico le edizioni per {italianRegions[region]}…</p>}
    {region && !loading && !catalog && <p>{catalogs.length ? 'Seleziona un’edizione disponibile.'
      : demo ? 'Seleziona Marche per provare il confronto nella demo.' : `Nessun prezzario disponibile per ${italianRegions[region]}.`}</p>}
    {catalog && <p>{demo ? 'Voci fittizie per provare il confronto.' : <>
      <a href={catalog.source_url} target="_blank" rel="noreferrer">
        {catalog.organization_id ? 'Importazione aziendale · Fonte indicata' : 'Fonte ufficiale'}</a>
      {' · '}{catalog.decision}
      {' · '}{historic ? 'Edizione fuori dal periodo di validità' : 'Validità'}{' '}
      {formatDate(catalog.valid_from, { dateStyle: 'short' })} – {formatDate(catalog.valid_to, { dateStyle: 'short' })}.
    </>} Seleziona una voce per confrontare e applicare il prezzo.</p>}
    {lookupError && <p role="status">Verifica dei codici non disponibile. Puoi cercare la voce manualmente.</p>}
  </section>;
}

function priceCents(value: string) {
  if (!value.trim()) return null;
  const amount = Number(value.replace(',', '.'));
  return Number.isFinite(amount) ? Math.round(amount * 100) : null;
}

function money(value: string) {
  const cents = priceCents(value);
  return cents === null ? '—' : formatEuro(BigInt(cents));
}

export function RegionalEstimateDrawer({ identity, catalog, item, suggestion, companyPrice, currentPrice, onApply, onClose }: {
  identity: Identity; catalog: RegionalCatalogEdition; item: ImportedItem; suggestion: RegionalCatalogEntry | null;
  companyPrice: string; currentPrice: string; onApply: (entry: RegionalCatalogEntry) => void; onClose: () => void;
}) {
  const [query, setQuery] = useState(item.code || item.title.slice(0, 110));
  const [results, setResults] = useState<RegionalCatalogEntry[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const entries = results ?? (suggestion ? [suggestion] : []);
  const candidate = entries.find(entry => entry.id === (selected ?? suggestion?.id));
  const compatibility = candidate && compareRegionalWork(item, candidate);
  const current = priceCents(currentPrice);
  const difference = candidate && current !== null ? BigInt(candidate.price_cents - current) : null;
  const regionName = italianRegions[catalog.region_code];

  async function search(event: FormEvent) {
    event.preventDefault();
    if (!query.trim() || busy) return;
    setBusy(true); setNotice('');
    try {
      const term = query.trim().toLocaleLowerCase('it');
      const result = identity.demo
        ? demoEntries.filter(entry => (entry.code + ' ' + entry.description).toLocaleLowerCase('it').includes(term))
        : (await requestRegional<RegionalCatalogSearch>(identity.org.id, catalog.region_code, { edizione: catalog.id, q: query.trim() })).entries;
      setResults(result); setSelected('');
      if (!result.length) setNotice('Nessuna voce trovata. Prova un altro codice o una descrizione più breve.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Ricerca non disponibile.');
    } finally { setBusy(false); }
  }

  return <Drawer title={'Confronta con il prezzario ' + regionName} onClose={onClose} busy={busy}>
    <div className={`drawer-fields form-grid ${styles.drawer}`}>
      <p className="editor-context">{item.title} · {item.unit || 'Unità da definire'}</p>
      <form className={styles.search} role="search" onSubmit={search}>
        <label>Cerca per codice o descrizione<input type="search" value={query} maxLength={120} onChange={event => setQuery(event.target.value)}/></label>
        <button type="submit" className="button secondary" disabled={busy || !query.trim()}><Search size={16} aria-hidden="true"/> Cerca</button>
      </form>
      {notice && <p role="status">{notice}</p>}
      {entries.length > 0 && <fieldset className={styles.matches}><legend>Voci del prezzario</legend>
        {entries.map(entry => <label key={entry.id} className={styles.match}>
          <input type="radio" name="regional-price" value={entry.id} checked={candidate?.id === entry.id}
            onChange={() => setSelected(entry.id)}/>
          <span><strong>{entry.code} · {formatEuro(BigInt(entry.price_cents))} / {entry.unit}</strong>
            <small>{entry.description}</small></span>
        </label>)}
      </fieldset>}
      <dl className={styles.comparison}>
        <div><dt>Prezzo PDF</dt><dd>{money(item.sourcePrice)}</dd></div>
        <div><dt>Listino aziendale</dt><dd>{money(companyPrice)}</dd></div>
        <div><dt>Prezzo preventivo</dt><dd>{money(currentPrice)}</dd></div>
        <div><dt>Prezzo {regionName}</dt><dd>{candidate ? money(regionalPriceDecimal(candidate.price_cents)) : '—'}</dd></div>
        <div><dt>Differenza dal preventivo</dt><dd>{difference === null ? '—' : formatEuro(difference)}</dd></div>
      </dl>
      {compatibility && <p className={compatibility.certainty === 'different' ? 'form-error' : undefined}>{compatibility.label}</p>}
    </div>
    <footer className="drawer-footer">
      <button type="button" className="button secondary" disabled={busy} onClick={onClose}>Chiudi</button>
      <button type="button" className="button primary" disabled={busy || !candidate || compatibility?.certainty === 'different'}
        onClick={() => { if (candidate) onApply(candidate); }}>Applica prezzo regionale</button>
    </footer>
  </Drawer>;
}
