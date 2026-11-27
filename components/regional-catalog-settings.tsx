'use client';

import { Download, ExternalLink, FileSpreadsheet, RefreshCw, Save, Upload } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { formatDate, type Identity } from '@/lib/domain';
import { isItalianRegion, italianRegionOptions, italianRegions, type ItalianRegion } from '@/lib/italian-regions';
import { marcheCatalogSource } from '@/lib/regional-pricing';
import type { RegionalCatalogSettingsData } from '@/lib/regional-catalog-settings';
import styles from './regional-catalog-settings.module.css';

const romeTimestamp = new Intl.DateTimeFormat('it-IT', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Rome' });
const countFormat = new Intl.NumberFormat('it-IT');
const csvHeader = 'codice;descrizione;unita;prezzo';

type Source = RegionalCatalogSettingsData['sources'][number];
type MutationResult = { state: RegionalCatalogSettingsData; message: string };
type JsonAction = { action: 'source'; region_code: ItalianRegion; source_url: string }
  | { action: 'verify' } | { action: 'reload'; reuse_reference: string };
type Pending = 'source' | 'verify' | 'import';

async function catalogRequest<T>(organization: string, action?: JsonAction | FormData, signal?: AbortSignal): Promise<T> {
  const response = await fetch('/api/prezzario-regionale/impostazioni?' + new URLSearchParams({ azienda: organization }), {
    cache: 'no-store', signal,
    ...(action instanceof FormData ? { method: 'POST', body: action } : action ? {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(action),
    } : {}),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new Error(result?.error || 'Prezzari temporaneamente non disponibili. Riprova.');
  return result as T;
}

function OfficialMarcheSource({ status, checking, onVerify }: { status?: Source; checking?: boolean; onVerify?: () => void }) {
  const checkedAt = status?.last_checked_at ? romeTimestamp.format(new Date(status.last_checked_at)) : null;
  const matches = status?.last_checked_matches;
  return <section className={styles.official} aria-labelledby="official-marche-catalog-title">
    <div className={styles.officialCopy}>
      <h3 id="official-marche-catalog-title"><FileSpreadsheet size={19} aria-hidden="true"/> Fonte ufficiale Marche 2026</h3>
      <p>DGR 833 del 29 giugno 2026 · XLSX</p>
      {checkedAt && <p>
        <span className={`badge ${matches ? 'badge-done' : 'badge-late'}`}>{matches ? 'Impronta verificata' : 'Impronta diversa'}</span>
        {' '}Ultimo controllo <time dateTime={status?.last_checked_at ?? undefined}>{checkedAt}</time>
      </p>}
      {status?.last_checked_sha256 && <details className={styles.checksum}>
        <summary>Impronta SHA-256</summary><code>{status.last_checked_sha256}</code>
      </details>}
    </div>
    <div className={styles.actions}>
      <a className="button secondary" href={marcheCatalogSource} target="_blank" rel="noreferrer">
        <ExternalLink size={15} aria-hidden="true"/> Apri fonte ufficiale
      </a>
      {onVerify && <button type="button" className="button secondary" onClick={onVerify} disabled={checking}>
        <RefreshCw size={15} aria-hidden="true"/> Riscarica e verifica
      </button>}
    </div>
  </section>;
}

function RegionalCatalogManager({ organization }: { organization: string }) {
  const [data, setData] = useState<RegionalCatalogSettingsData | null>(null);
  const [loadError, setLoadError] = useState('');
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [pending, setPending] = useState<Pending | null>(null);
  const [sourceRegion, setSourceRegion] = useState<ItalianRegion>('11');
  const [sourceDraft, setSourceDraft] = useState<string | null>(null);
  const [importRegion, setImportRegion] = useState<ItalianRegion>('11');
  const [importMethod, setImportMethod] = useState<'file' | 'marche'>('file');
  const [fileName, setFileName] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const inFlight = useRef(false);
  const busy = pending !== null;
  const sourceUrl = sourceDraft ?? data?.sources.find(source => source.region_code === sourceRegion)?.source_url
    ?? (sourceRegion === '11' ? marcheCatalogSource : '');
  const fromOfficial = importRegion === '11' && importMethod === 'marche';
  const csv = !fromOfficial && (importRegion !== '11' || fileName.toLowerCase().endsWith('.csv'));
  const csvSourceReady = Boolean(data?.sources.some(source => source.region_code === importRegion));

  useEffect(() => {
    const controller = new AbortController();
    setLoadError('');
    catalogRequest<RegionalCatalogSettingsData>(organization, undefined, controller.signal)
      .then(result => { if (!controller.signal.aborted) setData(result); })
      .catch(failure => { if (!controller.signal.aborted) setLoadError(failure instanceof Error ? failure.message : 'Impossibile caricare i prezzari.'); });
    return () => controller.abort();
  }, [organization, revision]);

  async function mutate(action: JsonAction | FormData, operation: Pending) {
    if (inFlight.current) return false;
    inFlight.current = true;
    setNotice(''); setError(''); setPending(operation);
    try {
      const { state, message } = await catalogRequest<MutationResult>(organization, action);
      setData(state); setNotice(message);
      return true;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Operazione non riuscita. Riprova.');
      return false;
    } finally { inFlight.current = false; setPending(null); }
  }

  async function saveSource(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (await mutate({ action: 'source', region_code: sourceRegion, source_url: sourceUrl }, 'source')) setSourceDraft(null);
  }

  function clearFile() {
    setFileName('');
    if (fileInput.current) fileInput.current.value = '';
  }

  async function importCatalog(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    fields.set('region_code', importRegion);
    const ok = fromOfficial
      ? await mutate({ action: 'reload', reuse_reference: String(fields.get('reuse_reference') ?? '') }, 'import')
      : await mutate(fields, 'import');
    if (ok) { form.reset(); clearFile(); }
  }

  if (loadError) return <div className={styles.body}>
    <p className="form-error" role="alert">{loadError}</p>
    <button type="button" className="button secondary" onClick={() => setRevision(value => value + 1)}>Riprova</button>
  </div>;
  if (!data) return <p className={styles.body} role="status">Caricamento prezzari…</p>;
  if (!data.available) return <div className={styles.body}>
    <p>La gestione dei prezzari richiede la migrazione 028.</p>
    <OfficialMarcheSource/>
  </div>;

  return <div className={styles.body}>
    <div aria-live="polite" role="status" className={notice || pending ? styles.notice : undefined}>
      {pending === 'verify' ? 'Verifica del file ufficiale in corso…' : pending === 'import' ? 'Importazione del catalogo in corso…'
        : pending === 'source' ? 'Salvataggio fonte…' : notice}
    </div>
    {error && <p role="alert" className="form-error">{error}</p>}
    <OfficialMarcheSource status={data.sources.find(source => source.region_code === '11')} checking={busy}
      onVerify={() => void mutate({ action: 'verify' }, 'verify')}/>
    <section className={styles.block} aria-labelledby="regional-sources-title">
      <header>
        <h3 id="regional-sources-title">Fonti regionali</h3>
        <p>Associa la pagina di pubblicazione a una regione per importare un CSV.</p>
      </header>
      <form className={`form-grid ${styles.sourceForm}`} onSubmit={saveSource}>
        <div className={styles.field}>
          <label htmlFor="regional-source-region">Regione della fonte</label>
          <select id="regional-source-region" value={sourceRegion} disabled={busy} onChange={event => {
            if (isItalianRegion(event.target.value)) { setSourceRegion(event.target.value); setSourceDraft(null); }
          }}>
            {italianRegionOptions.map(([code, name]) => <option value={code} key={code}>{name}</option>)}
          </select>
        </div>
        <label>URL della fonte<input type="url" maxLength={500} required placeholder="https://" value={sourceUrl} disabled={busy}
          onChange={event => setSourceDraft(event.target.value)}/></label>
        <button className="button secondary" disabled={busy} type="submit"><Save size={16} aria-hidden="true"/> Salva fonte</button>
      </form>
      {data.sources.length > 0 && <ul className={styles.items} role="list">
        {data.sources.map(source => <li key={source.region_code}>
          <strong>{italianRegions[source.region_code]}</strong>
          <a href={source.source_url} target="_blank" rel="noreferrer" aria-label={`Apri fonte indicata per ${italianRegions[source.region_code]}`}>
            Apri fonte indicata <ExternalLink size={14} aria-hidden="true"/>
          </a>
        </li>)}
      </ul>}
    </section>
    <section className={styles.block} aria-labelledby="regional-import-title">
      <header>
        <h3 id="regional-import-title">Importa edizione aziendale</h3>
        <p>Le voci importate saranno disponibili nei preventivi dell’azienda.</p>
      </header>
      <form className="form-grid" onSubmit={importCatalog}>
        <div className={styles.fields}>
          <div className={styles.field}>
            <label htmlFor="regional-import-region">Regione del prezzario</label>
            <select id="regional-import-region" name="region_code" value={importRegion} disabled={busy} onChange={event => {
              if (isItalianRegion(event.target.value)) { setImportRegion(event.target.value); setImportMethod('file'); clearFile(); }
            }}>
              {italianRegionOptions.map(([code, name]) => <option value={code} key={code}>{name}</option>)}
            </select>
          </div>
          {importRegion === '11' && <div className={styles.field}>
            <label htmlFor="regional-import-method">Carica da</label>
            <select id="regional-import-method" value={importMethod} disabled={busy} onChange={event => {
              setImportMethod(event.target.value === 'marche' ? 'marche' : 'file'); clearFile();
            }}>
              <option value="file">File locale</option><option value="marche">Fonte ufficiale Marche</option>
            </select>
          </div>}
        </div>
        {!fromOfficial && <label>File del catalogo<input ref={fileInput} type="file" name="file" required disabled={busy}
          accept={importRegion === '11' ? '.xlsx,.csv' : '.csv'} onChange={event => setFileName(event.target.files?.[0]?.name ?? '')}/></label>}
        {csv ? <>
          <p className={styles.help}>CSV UTF-8 con intestazione <code>{csvHeader}</code> e prezzo con un massimo di due decimali.</p>
          {!csvSourceReady && <p className={styles.help}>Salva una fonte HTTPS per {italianRegions[importRegion]} prima di importare il CSV.</p>}
          <div className={styles.fields}>
            <label>Edizione<input name="edition" required maxLength={40} placeholder="2026" disabled={busy}/></label>
            <label>Valido dal<input type="date" name="valid_from" required disabled={busy}/></label>
            <label>Valido al<input type="date" name="valid_to" required disabled={busy}/></label>
          </div>
        </> : <p className={styles.help}>Per l’XLSX la verifica usa l’impronta del file ufficiale Marche 2026.</p>}
        <label>Riferimento di riutilizzo<input name="reuse_reference" required maxLength={700} disabled={busy}
          placeholder="Licenza, autorizzazione o riferimento al documento"/></label>
        <div className={styles.actions}>
          <button type="submit" className="button primary" disabled={busy || Boolean(csv && !csvSourceReady)}>
            {fromOfficial ? <Download size={16} aria-hidden="true"/> : <Upload size={16} aria-hidden="true"/>} {fromOfficial ? 'Riscarica e importa' : 'Importa il file'}
          </button>
        </div>
      </form>
    </section>
    <section className={styles.block} aria-labelledby="regional-editions-title">
      <header>
        <h3 id="regional-editions-title">Edizioni disponibili</h3>
        {data.catalogs.length === 0 && <p>Le edizioni disponibili compariranno qui dopo l’importazione o la pubblicazione.</p>}
      </header>
      {data.catalogs.length > 0 && <ul className={styles.items} role="list">
        {data.catalogs.map(catalog => <li className={styles.edition} key={catalog.id}>
          <div>
            <strong>{catalog.title}</strong>
            <p>{italianRegions[catalog.region_code]} · {countFormat.format(catalog.entries_count)} voci · {catalog.organization_id ? 'Aziendale' : 'Condivisa'}</p>
            <p>Validità <time dateTime={catalog.valid_from}>{formatDate(catalog.valid_from, { dateStyle: 'short' })}</time>
              {' – '}<time dateTime={catalog.valid_to}>{formatDate(catalog.valid_to, { dateStyle: 'short' })}</time></p>
          </div>
          <a href={catalog.source_url} target="_blank" rel="noreferrer" aria-label={`Apri fonte di ${catalog.title}`}>Apri fonte <ExternalLink size={14} aria-hidden="true"/></a>
        </li>)}
      </ul>}
    </section>
  </div>;
}

export function RegionalCatalogSettings({ identity }: { identity: Identity }) {
  return <section className="panel" aria-labelledby="regional-catalog-settings-title">
    <header className="panel-header"><div>
      <h2 id="regional-catalog-settings-title">Prezzari regionali</h2>
      <p>Fonti, verifiche ed edizioni per i preventivi.</p>
    </div></header>
    {identity.demo ? <div className={styles.body}>
      <OfficialMarcheSource/>
      <p>In azienda puoi verificare e importare il file Marche 2026 o un CSV con intestazione <code>{csvHeader}</code>.</p>
    </div> : identity.org.role === 'admin'
      ? <RegionalCatalogManager key={identity.org.id} organization={identity.org.id}/>
      : <p className={styles.body}>Gli amministratori dell’azienda gestiscono le fonti e le importazioni.</p>}
  </section>;
}
