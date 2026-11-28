'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { pwaConnection as connection, type PwaHealth } from '@/lib/pwa-connection';
import type { Identity } from '@/lib/domain';
import { clearOfflineFiles, offlineFiles, offlineFilesClearedEvent, offlineFileScope, openOfflineFile, type OfflineFile } from '@/lib/pwa-files';
import { applyCopyAccess, statusParams, offlineRequest, OfflineRequestError, vaultModule, type OfflineAccess } from '@/lib/pwa-offline-client';
import { SessionFilePreview } from './session-file-preview';
import styles from './pwa-workspace.module.css';

let lastScope = '';

async function revalidateVaults(accountId: string, org: string, signal: AbortSignal) {
  const vault = await vaultModule().catch(() => null);
  if (!vault) return;
  const copies = await vault.listVaults().catch(() => []);
  await Promise.all(copies.map(async copy => {
    signal.throwIfAborted();
    if (copy.accountId !== accountId) {
      await vault.deleteVault(copy.id, copy.updatedAt);
    } else {
      let authorized = false;
      try {
        const validationSignal = typeof AbortSignal.any === 'function' && typeof AbortSignal.timeout === 'function'
          ? AbortSignal.any([signal, AbortSignal.timeout(3500)]) : signal;
        const access = await offlineRequest<OfflineAccess>(copy.orgId, statusParams(copy), { signal: validationSignal });
        signal.throwIfAborted();
        authorized = await applyCopyAccess(vault, copy, access);
      } catch (error) {
        if (!(error instanceof OfflineRequestError) || ![401, 403, 404].includes(error.status)) {
          signal.throwIfAborted();
          return;
        }
        signal.throwIfAborted();
        await vault.deleteVault(copy.id, copy.updatedAt);
      }
      if (!authorized && copy.orgId === org && !signal.aborted) clearOfflineFiles();
    }
  }));
}

export function PwaWorkspace({ identity, children }: { identity: Identity; children: ReactNode }) {
  const { accountId, demo } = identity;
  const { id: org, role } = identity.org;
  const scope = offlineFileScope(identity);
  const frame = useRef<HTMLIFrameElement>(null);
  const disconnected = useRef(false);
  const offlineDialog = useRef<HTMLDialogElement>(null);
  const resumeFocus = useRef<HTMLElement | null>(null);
  const optimized = useRef(false);
  const [offline, setOffline] = useState(false);
  const [file, setFile] = useState<OfflineFile | null>(null);

  useEffect(() => {
    if (lastScope && lastScope !== scope) clearOfflineFiles();
    lastScope = scope;
  }, [scope]);

  useEffect(() => {
    if (process.env.NODE_ENV !== 'production') return;
    let active = true;
    let attempt = 0;
    function goOffline() {
      attempt++;
      connection.invalidate();
      if (disconnected.current) return;
      disconnected.current = true;
      resumeFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setOffline(true);
    }

    async function check(fresh = false) {
      if (!active || document.visibilityState === 'hidden') return;
      if (!navigator.onLine) { goOffline(); return; }
      const current = ++attempt;
      try {
        const health = await connection.check(JSON.stringify([org, role, accountId, demo]), async signal => {
          const status = await offlineRequest<PwaHealth>(org, { mode: 'health' }, { signal });
          if (status.ok !== true) throw new Error('Servizio non raggiungibile.');
          if (accountId && status.accountId === accountId) {
            await revalidateVaults(accountId, org, signal);
          }
          return status;
        }, fresh);
        if (!active || current !== attempt || !navigator.onLine) return;
        optimized.current = Boolean(health.coalesceChecks);
        if (!demo && health.accountId !== accountId) {
          connection.invalidate();
          clearOfflineFiles();
          await vaultModule().then(vault => vault.deleteAllVaults()).catch(() => {});
          if (active) window.location.replace('/');
        } else if ((!demo && health.role !== role) || (disconnected.current && !optimized.current)) {
          connection.invalidate();
          clearOfflineFiles();
          window.location.reload();
        } else if (disconnected.current) {
          disconnected.current = false;
          setFile(null);
          setOffline(false);
        }
      } catch (error) {
        if (!active || current !== attempt || (error instanceof DOMException && error.name === 'AbortError' && disconnected.current)) return;
        if (error instanceof OfflineRequestError && [401, 403].includes(error.status)) {
          goOffline();
          clearOfflineFiles();
          await vaultModule().then(async vault => {
            if (error.status === 401) await vault.deleteAllVaults();
            else for (const copy of await vault.listVaults()) if (copy.orgId === org) await vault.deleteVault(copy.id);
          }).catch(() => {});
          if (active) window.location.replace(error.status === 401 ? '/login' : '/');
        } else goOffline();
      }
    }

    function onCheck() { void check(); }
    function onOnline() { void check(true); }
    function onPageShow(event: PageTransitionEvent) { void check(event.persisted); }
    function onVerified(event: MessageEvent) {
      if (event.origin !== window.location.origin || event.source !== frame.current?.contentWindow) return;
      if (['imprelio-verified-online', 'imprelio-offline-signin', 'imprelio-request-health'].includes(event.data?.type)) void check();
    }
    function onSignout() { goOffline(); window.location.replace('/login'); }
    void check();
    const timer = window.setInterval(onCheck, 60_000);
    window.addEventListener('offline', goOffline);
    window.addEventListener('online', onOnline);
    window.addEventListener('pageshow', onPageShow);
    window.addEventListener('message', onVerified);
    window.addEventListener('imprelio-remote-signout', onSignout);
    document.addEventListener('visibilitychange', onCheck);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener('offline', goOffline);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('pageshow', onPageShow);
      window.removeEventListener('message', onVerified);
      window.removeEventListener('imprelio-remote-signout', onSignout);
      document.removeEventListener('visibilitychange', onCheck);
    };
  }, [org, role, accountId, demo]);

  useEffect(() => {
    if (!offline) return;
    const dialog = offlineDialog.current;
    dialog?.showModal();
    return () => {
      if (dialog?.open) dialog.close();
      const trigger = resumeFocus.current;
      resumeFocus.current = null;
      requestAnimationFrame(() => { if (trigger?.isConnected) trigger.focus({ preventScroll: true }); });
    };
  }, [offline]);

  function sendContext() {
    frame.current?.contentWindow?.postMessage({ type: 'imprelio-offline-context', orgId: org, accountId, sharedHealth: optimized.current,
      path: window.location.pathname + window.location.search }, window.location.origin);
  }

  useEffect(() => {
    function sendFiles() {
      frame.current?.contentWindow?.postMessage({ type: 'imprelio-offline-files', files: offlineFiles(scope) }, window.location.origin);
    }
    function onMessage(event: MessageEvent) {
      if (!offline || event.origin !== window.location.origin || event.source !== frame.current?.contentWindow) return;
      if (event.data?.type === 'imprelio-offline-ready') {
        sendContext();
        sendFiles();
      } else if (event.data?.type === 'imprelio-offline-files') {
        sendFiles();
      } else if (event.data?.type === 'imprelio-open-offline-file') {
        const { source, id } = event.data;
        if ((source === 'intake' || source === 'estimate-pdf') && typeof id === 'string') setFile(openOfflineFile(scope, source, id));
      }
    }
    function onCleared() { setFile(null); sendFiles(); }
    window.addEventListener('message', onMessage);
    window.addEventListener(offlineFilesClearedEvent, onCleared);
    return () => {
      window.removeEventListener('message', onMessage);
      window.removeEventListener(offlineFilesClearedEvent, onCleared);
    };
  }, [accountId, offline, org, scope]);

  return <>
    <div hidden={offline} inert={offline}>{children}</div>
    {offline && <dialog ref={offlineDialog} aria-label="Consultazione offline" className={styles.overlay} onCancel={event => event.preventDefault()}>
      <iframe className={styles.offline} title="Imprelio in sola lettura" ref={frame}
      src="/offline.html#incorporato=1" onLoad={sendContext}/></dialog>}
    {offline && file && <SessionFilePreview file={file} onClose={() => setFile(null)}/>}
  </>;
}
