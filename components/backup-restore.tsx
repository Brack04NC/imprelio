'use client';

import { useEffect, useRef, useState } from 'react';
import type { Identity } from '@/lib/domain';
import type { BackupInspection, RestoreResult, RestoreSubmission } from '@/lib/backup-restore';
import type { DocumentRestoreResult } from '@/lib/backup-document-restore';
import { Drawer, focusOnDialogOpen } from './editor';
import styles from './backup-settings.module.css';

type RestoreSummary = RestoreResult & DocumentRestoreResult;

async function submit(org: string, inspection: BackupInspection, operation: RestoreSubmission['operation'], signal: AbortSignal,
  onStep?: (message: string) => void): Promise<RestoreSummary> {
  const { buildRestoreSubmission, restoreDataLimits, restoreResultSchema } = await import('@/lib/backup-restore');
  const { buildDocumentRestoreBatches, documentRestoreResultSchema } = await import('@/lib/backup-document-restore');
  const body = JSON.stringify(buildRestoreSubmission(inspection, operation));
  if (new TextEncoder().encode(body).length > restoreDataLimits.requestBytes) throw new Error('I dati superano il limite di un singolo ripristino.');
  const path = '/api/backup/restore?' + new URLSearchParams({ azienda: org });
  async function send(batch: string) {
    const response = await fetch(path, {
      signal, method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: batch,
    });
    const result = await response.json().catch(() => null);
    if (!response.ok) throw new Error(result?.error || 'Ripristino non disponibile. Riprova.');
    return result;
  }
  // Validate all batches before applying the first transaction.
  const batches = [...buildDocumentRestoreBatches(inspection, operation)];
  const base = restoreResultSchema.parse(await send(body));
  const documentResults: DocumentRestoreResult = {};
  for (const [index, batch] of batches.entries()) {
    onStep?.(`Dati documentali · gruppo ${index + 1} di ${batches.length}`);
    try {
      const partial = documentRestoreResultSchema.parse(await send(batch));
      for (const key of ['document_registry', 'document_content', 'document_links'] as const) {
        const result = partial[key];
        if (!result) continue;
        const previous = documentResults[key];
        documentResults[key] = previous ? {
          ready: previous.ready + result.ready,
          duplicates: previous.duplicates + result.duplicates,
          blocked: previous.blocked + result.blocked,
        } : result;
      }
    } catch (failure) {
      if (operation === 'restore' && !signal.aborted) {
        const message = failure instanceof Error ? failure.message : 'Ripristino non disponibile.';
        throw new Error(`${message} I gruppi già completati sono salvati. Puoi riprendere dallo stesso ZIP.`);
      }
      throw failure;
    }
  }
  return { ...base, ...documentResults };
}

export function BackupRestore({ identity }: { identity: Identity }) {
  const [backup, setBackup] = useState<BackupInspection | null>(null);
  const [labels, setLabels] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<RestoreSummary | null>(null);
  const [applied, setApplied] = useState<RestoreSummary | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState(false);
  const operation = useRef<AbortController | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const resultHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => () => { operation.current?.abort(); operation.current = null; }, []);

  async function inspect(file: File) {
    operation.current?.abort();
    const controller = new AbortController();
    operation.current = controller;
    setBackup(null); setPreview(null); setApplied(null); setError(''); setBusy('Verifica dello ZIP e degli allegati…');
    try {
      const { inspectWorkspaceBackup, backupDatasetLabels } = await import('@/lib/backup-restore');
      const inspection = await inspectWorkspaceBackup(file, controller.signal);
      if (controller.signal.aborted) return;
      setBackup(inspection); setLabels(backupDatasetLabels);
      if (!identity.demo && inspection.manifest.source === 'supabase' && inspection.manifest.organization.id === identity.org.id) {
        setBusy('Confronto con i dati aziendali…');
        setPreview(await submit(identity.org.id, inspection, 'preview', controller.signal, setBusy));
      }
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : 'Impossibile leggere il backup.');
    } finally { if (operation.current === controller) { operation.current = null; setBusy(''); } }
  }

  async function restore() {
    if (!backup || !preview || operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    setError(''); setBusy('Ripristino in corso…');
    try {
      setApplied(await submit(identity.org.id, backup, 'restore', controller.signal, setBusy));
      setConfirm(false);
      requestAnimationFrame(() => resultHeading.current?.focus());
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : 'Ripristino non riuscito.');
    } finally { if (operation.current === controller) { operation.current = null; setBusy(''); } }
  }

  function close() {
    setConfirm(false);
    requestAnimationFrame(() => trigger.current?.focus());
  }

  const missingFiles = backup?.manifest.missing_originals ?? [];
  const damagedFiles = backup?.damaged ?? [];
  const datasetLabel = (name: string) => Object.hasOwn(labels, name) ? labels[name] : name;
  const restorable = preview ? Object.values(preview).reduce((total, item) => total + item.ready, 0) : 0;
  return <section className={styles.restore} aria-labelledby="restore-backup-title">
    <h3 id="restore-backup-title">Verifica e ripristina backup</h3>
    <p className={styles.info}>Lo ZIP viene verificato sul dispositivo. Il ripristino aggiunge clienti, cantieri e interventi assenti dell’azienda originale. Gli interventi richiedono i nominativi collegati già presenti in azienda.</p>
    <p className={styles.info}>Puoi recuperare metadati e collegamenti mancanti per i documenti già presenti. Pagine e trascrizioni richiedono un originale con la stessa impronta e versione di estrazione.</p>
    <p className={styles.info}>Gli altri archivi e gli allegati sono consultabili nello ZIP. Per recuperare un’azienda completa servono il backup del database e una copia degli originali di Supabase Storage.</p>
    <label className={styles.zipInput}>Seleziona il backup ZIP <input type="file" accept=".zip,application/zip" disabled={confirm || Boolean(busy)}
      onChange={event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (file) void inspect(file);
      }}/></label>
    {busy && !confirm && <button className="button secondary" type="button" onClick={() => operation.current?.abort()}>Annulla verifica</button>}
    <span className={styles.status} role="status">{busy}</span>
    {backup && <div className={styles.preview}>
      <h4>Anteprima per {backup.manifest.organization.name}</h4>
      <p className={styles.info}>Backup del {new Date(backup.manifest.exported_at).toLocaleString('it-IT', { timeZone: 'Europe/Rome' })}</p>
      <details>
        <summary>Dati inclusi nello ZIP</summary>
        <ul>{Object.entries(backup.manifest.datasets).map(([name, count]) => <li key={name}>{datasetLabel(name)} · {count}</li>)}</ul>
      </details>
      <p>{backup.manifest.originals.length - damagedFiles.length} allegati verificati · {missingFiles.length} mancanti · {damagedFiles.length} danneggiati</p>
      {(missingFiles.length > 0 || damagedFiles.length > 0) && <details>
        <summary>Allegati da recuperare</summary>
        <ul>{[...missingFiles.map(file => file.file_name), ...damagedFiles].map((name, index) => <li key={index}>{name}</li>)}</ul>
      </details>}
      {backup.manifest.unavailable.length > 0 && <p className={styles.info}>Dati non inclusi o parziali · {backup.manifest.unavailable.map(item => datasetLabel(item.dataset)).join(', ')}</p>}
      {!identity.demo && backup.manifest.organization.id !== identity.org.id && <p className={styles.info}>Per ripristinare, seleziona l’azienda indicata nel backup.</p>}
      {(identity.demo || backup.manifest.source === 'demo') && <p className={styles.info}>Per i backup demo è disponibile la verifica dell’archivio.</p>}
    </div>}
    {preview && <section className={styles.preview}>
      <h4 ref={resultHeading} tabIndex={-1}>{applied ? 'Esito del ripristino' : 'Confronto con l’azienda'}</h4>
      <ul>{Object.entries(applied ?? preview).map(([name, count]) => <li key={name}>
        <strong>{datasetLabel(name)}</strong> · {count.ready} {applied ? 'aggiunti' : 'da aggiungere'} · {count.duplicates} già presenti · {count.blocked - (count.availability_blocked ?? 0)} con collegamenti indisponibili
        {Boolean(count.availability_blocked) && <> · {count.availability_blocked} con risorse occupate o indisponibili</>}
      </li>)}</ul>
      {!applied && restorable > 0 && <button className="button primary" type="button" ref={trigger} aria-haspopup="dialog"
        onClick={() => setConfirm(true)}>Ripristina dati</button>}
    </section>}
    {!confirm && error && <p className="form-error" role="alert">{error}</p>}
    {confirm && <Drawer title="Conferma ripristino" onClose={close} busy={Boolean(busy)}>
      <div className="editor-form">
        <div className="form-grid drawer-fields">
          <p>Confermi di aggiungere le {restorable} voci disponibili a {identity.org.name}? Imprelio ricontrolla duplicati, collegamenti e disponibilità al momento del salvataggio.</p>
          {error && <p className="form-error" role="alert">{error}</p>}
        </div>
        <footer className="drawer-footer">
          <button ref={focusOnDialogOpen} type="button" className="button secondary" disabled={Boolean(busy)} onClick={close}>Annulla</button>
          <button type="button" className="button primary" disabled={Boolean(busy)} onClick={() => void restore()}>
            {busy || 'Conferma ripristino'}
          </button>
        </footer>
      </div>
    </Drawer>}
  </section>;
}
