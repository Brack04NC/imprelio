'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Identity } from '@/lib/domain';
import { offlineRequest, prepareVault, vaultModule, type VaultMetadata } from '@/lib/pwa-offline-client';
import styles from './settings-page.module.css';

type Device = { id: string; label: string; state: 'pending' | 'approved'; current: boolean; member?: string };
type Settings = { enabled: boolean; devices: Device[] };
type Update = { action: 'enable' | 'disable' | 'request' | 'approve' | 'revoke'; id?: string; label?: string };
const dateTime = new Intl.DateTimeFormat('it-IT', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Rome' });
const number = new Intl.NumberFormat('it-IT', { maximumFractionDigits: 1 });

export function PwaOfflineSettings({ identity }: { identity: Identity }) {
  const org = identity.org.id;
  const admin = identity.org.role === 'admin';
  const [settings, setSettings] = useState<Settings | null>(null);
  const [local, setLocal] = useState<VaultMetadata | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const [confirmation, setConfirmation] = useState<Update | null>(null);
  const pending = useRef<AbortController | null>(null);
  const supported = typeof window !== 'undefined' && window.isSecureContext && 'indexedDB' in window
    && 'serviceWorker' in navigator && !!window.crypto.subtle;
  const device = settings?.devices.find(item => item.current);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    const latest = await offlineRequest<Settings>(org, {}, { signal });
    const vault = await vaultModule();
    const copies = await vault.listVaults().catch(() => []);
    const current = latest.devices.find(item => item.current && item.state === 'approved');
    const activeCopy = copies.find(copy => !copy.blocked && copy.id === current?.id && copy.accountId === identity.accountId);
    for (const copy of copies) {
      if (copy.orgId === org && copy.accountId === identity.accountId && (!latest.enabled || copy.id !== current?.id)) {
        await vault.deleteVault(copy.id);
      }
    }
    setSettings(latest);
    setLocal(activeCopy ?? null);
  }, [org, identity.accountId]);

  useEffect(() => {
    if (identity.demo) return;
    const request = new AbortController();
    void refresh(request.signal).catch(cause => { if (!request.signal.aborted) setError(cause.message); });
    return () => { request.abort(); pending.current?.abort(); };
  }, [identity.demo, refresh]);

  async function update(input: Update) {
    setBusy(true);
    setError('');
    setProgress('');
    setConfirmation(null);
    try {
      await offlineRequest(org, {}, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
      });
      await refresh();
      setProgress(input.action === 'request' ? 'Richiesta inviata all’amministratore.' : 'Impostazioni aggiornate.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Impossibile salvare. Riprova.');
    } finally { setBusy(false); }
  }

  async function sync(form: HTMLFormElement) {
    if (!device || !identity.accountId || pending.current) return;
    const secret = String(new FormData(form).get('passphrase') ?? '');
    if (secret.trim().length < 12) { setError('Scegli una passphrase di almeno 12 caratteri.'); return; }
    form.reset();
    const request = new AbortController();
    pending.current = request;
    setBusy(true);
    setError('');
    setProgress('Preparazione della copia…');
    try {
      const registration = await navigator.serviceWorker.getRegistration();
      if (!registration?.active) throw new Error('L’avvio offline è ancora in preparazione. Ricarica Imprelio e riprova.');
      await navigator.storage?.persist?.().catch(() => false);
      const result = await prepareVault(org, identity.org.name, device.id, identity.accountId, secret, value => {
        setProgress(`Sincronizzazione · ${number.format(value.total)} elementi · ${number.format(value.bytes / 1048576)} MB…`);
      }, request.signal);
      if (request.signal.aborted) return;
      setProgress(`Copia pronta · ${number.format(result.total)} elementi · ${number.format(result.bytes / 1048576)} MB.`);
      await refresh(request.signal).catch(() => {});
    } catch (cause) {
      setError(request.signal.aborted ? 'Sincronizzazione annullata.' :
        cause instanceof DOMException && cause.name === 'QuotaExceededError' ? 'Spazio insufficiente. Libera spazio e riprova.' :
        cause instanceof Error ? cause.message : 'Sincronizzazione non riuscita. Riprova.');
      setProgress('');
    } finally {
      pending.current = null;
      setBusy(false);
    }
  }

  return <section className={styles.panel} aria-labelledby="offline-title">
    <header className={styles.panelHead}>
      <h2 id="offline-title">Consultazione offline</h2>
      <p>Su un dispositivo personale autorizzato puoi consultare una copia cifrata dei dati aziendali per 24 ore. Le modifiche richiedono Internet.</p>
    </header>
    <div className={styles.editor}>
      {identity.demo ? <p>Collega un’azienda per autorizzare un dispositivo e sincronizzare i dati.</p> : <>
        {!settings && !error && <p role="status">Caricamento dispositivi…</p>}
        {!settings && error && <button type="button" className="button secondary" onClick={() => {
          setError('');
          void refresh().catch(cause => setError(cause.message));
        }}>Riprova</button>}
        {settings && admin && <div><button type="button" className="button secondary" disabled={busy}
          onClick={() => settings.enabled ? setConfirmation({ action: 'disable' }) : void update({ action: 'enable' })}>
          {settings.enabled ? 'Disattiva per l’azienda' : 'Abilita per l’azienda'}
        </button></div>}
        {settings && !settings.enabled && <p>La consultazione offline è disattivata per questa azienda.</p>}
        {settings?.enabled && <>
          {!supported && <p>Apri Imprelio in un browser aggiornato per preparare una copia offline.</p>}
          {supported && !device && <form className="form-grid" onSubmit={event => {
            event.preventDefault();
            void update({ action: 'request', label: String(new FormData(event.currentTarget).get('nome-dispositivo') ?? '') });
          }}>
            <label>Nome di questo dispositivo<input name="nome-dispositivo" autoComplete="off" required maxLength={80} placeholder="Es. Telefono di cantiere…"/></label>
            <div><button type="submit" className="button primary" disabled={busy}>Richiedi autorizzazione</button></div>
          </form>}
          {device?.state === 'pending' && <p>Questo dispositivo è in attesa di approvazione.</p>}
          {supported && device?.state === 'approved' && <form className="form-grid" onSubmit={event => {
            event.preventDefault();
            void sync(event.currentTarget);
          }}>
            <label>Passphrase per sbloccare la copia
              <input type="password" name="passphrase" minLength={12} maxLength={128} autoComplete="new-password" required aria-describedby="offline-passphrase-help"/>
            </label>
            <p id="offline-passphrase-help">Usa almeno 12 caratteri e una passphrase diversa dalla password di accesso. Conservala per quando sarai senza rete.</p>
            <div className={styles.actions}>
              <button type="submit" className="button primary" disabled={busy}>{local ? 'Aggiorna copia offline' : 'Prepara copia offline'}</button>
              {pending.current && <button type="button" className="button secondary" onClick={() => pending.current?.abort()}>Annulla preparazione</button>}
              {local && <a href="/offline.html" className="button secondary">Apri consultazione offline</a>}
            </div>
            {local && <p>Ultima copia: {dateTime.format(new Date(local.updatedAt))} · disponibile fino al {dateTime.format(new Date(local.expiresAt))}</p>}
          </form>}
          {!!settings.devices.length && <section aria-labelledby="offline-devices-title">
            <h3 id="offline-devices-title">{admin ? 'Dispositivi aziendali' : 'I tuoi dispositivi'}</h3>
            <ul className={styles.dockList}>
              {settings.devices.map(item => <li key={item.id}>
                <span>{item.label}{item.current ? ' · Questo dispositivo' : ''}{item.member ? ` · ${item.member}` : ''} · {item.state === 'approved' ? 'Approvato' : 'In attesa'}</span>
                <div className={styles.actions}>
                  {admin && item.state === 'pending' && <button type="button" className="button secondary" disabled={busy}
                    onClick={() => void update({ action: 'approve', id: item.id })}>Approva<span className="sr-only"> {item.label}</span></button>}
                  <button type="button" className="button secondary" disabled={busy}
                    onClick={() => setConfirmation({ action: 'revoke', id: item.id })}>Revoca<span className="sr-only"> {item.label}</span></button>
                </div>
              </li>)}
            </ul>
          </section>}
        </>}
      </>}
      {confirmation && <div role="group" aria-label="Conferma modifica ai dispositivi">
        <p>{confirmation.action === 'disable' ? 'Disattivare la consultazione offline e revocare tutti i dispositivi aziendali?'
          : 'Revocare l’autorizzazione di questo dispositivo?'}</p>
        <div className={styles.actions}>
          <button type="button" className="button secondary" onClick={() => setConfirmation(null)}>Annulla</button>
          <button type="button" className={`button ${styles.danger}`} onClick={() => void update(confirmation)}>Conferma {confirmation.action === 'disable' ? 'disattivazione' : 'revoca'}</button>
        </div>
      </div>}
      <p className={styles.status} role="status">{progress}</p>
      {error && <p className="form-error" role="alert">{error}</p>}
    </div>
  </section>;
}
