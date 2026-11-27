'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Identity } from '@/lib/domain';
import { clearOfflineFiles, offlineFiles, offlineFilesClearedEvent, offlineFileScope, openOfflineFile, type OfflineFile } from '@/lib/pwa-files';
import { offlineRequest, OfflineRequestError, vaultModule, type OfflineAccess } from '@/lib/pwa-offline-client';
import { SessionFilePreview } from './session-file-preview';
import styles from './pwa-workspace.module.css';

let lastScope = '';

export function PwaSessionLifecycle() {
  useEffect(() => {
    const channel = 'BroadcastChannel' in window ? new BroadcastChannel('imprelio-offline-session') : null;
    function logout(event: SubmitEvent) {
      const form = event.target;
      if (!(form instanceof HTMLFormElement) || !form.hasAttribute('data-pwa-signout') || form.dataset.pwaSignout === 'ready') return;
      event.preventDefault();
      form.dataset.pwaSignout = 'ready';
      clearOfflineFiles();
      void vaultModule().then(vault => vault.deleteAllVaults()).catch(() => {}).finally(() => {
        channel?.postMessage('logout');
        form.requestSubmit();
      });
    }
    function onMessage(event: MessageEvent) {
      if (event.data !== 'logout') return;
      clearOfflineFiles();
      window.dispatchEvent(new Event('imprelio-remote-signout'));
    }
    document.addEventListener('submit', logout, true);
    window.addEventListener('pagehide', clearOfflineFiles);
    channel?.addEventListener('message', onMessage);
    return () => {
      document.removeEventListener('submit', logout, true);
      window.removeEventListener('pagehide', clearOfflineFiles);
      channel?.close();
    };
  }, []);
  return null;
}

async function revalidateVaults(accountId: string, org: string, signal: AbortSignal) {
  const vault = await vaultModule().catch(() => null);
  if (!vault) return;
  const copies = await vault.listVaults().catch(() => []);
  await Promise.all(copies.map(async copy => {
    signal.throwIfAborted();
    if (copy.accountId !== accountId) {
      await vault.deleteVault(copy.id);
    } else {
      let authorized = false;
      try {
        const access = await offlineRequest<OfflineAccess>(copy.orgId, { mode: 'status', vault: copy.id }, { signal });
        authorized = access.accountId === accountId && access.scopeRevision === copy.scopeRevision && access.role === copy.role;
      } catch (error) {
        if (!(error instanceof OfflineRequestError) || ![401, 403, 404].includes(error.status)) {
          if (copy.orgId === org) throw error;
          return;
        }
      }
      if (!authorized) {
        await vault.deleteVault(copy.id);
        if (copy.orgId === org) clearOfflineFiles();
      }
    }
  }));
}

export function PwaWorkspace({ identity, children }: { identity: Identity; children: ReactNode }) {
  const { accountId, demo } = identity;
  const { id: org, role } = identity.org;
  const scope = offlineFileScope(identity);
  const frame = useRef<HTMLIFrameElement>(null);
  const disconnected = useRef(false);
  const [offline, setOffline] = useState(false);
  const [file, setFile] = useState<OfflineFile | null>(null);

  useEffect(() => {
    if (lastScope && lastScope !== scope) clearOfflineFiles();
    lastScope = scope;
  }, [scope]);

  useEffect(() => {
    if (process.env.NODE_ENV !== 'production') return;
    let active = true;
    let request: AbortController | null = null;

    function goOffline() {
      if (disconnected.current) return;
      disconnected.current = true;
      for (const dialog of document.querySelectorAll<HTMLDialogElement>('dialog[open]')) dialog.close();
      setOffline(true);
    }

    async function check() {
      if (!active || request || document.visibilityState === 'hidden') return;
      if (!navigator.onLine) { goOffline(); return; }
      const controller = new AbortController();
      request = controller;
      const timer = window.setTimeout(() => controller.abort(), 8000);
      try {
        const { signal } = controller;
        const health = await offlineRequest<{ ok: boolean; accountId?: string; role?: string }>(org, { mode: 'health' }, { signal });
        if (!active) return;
        if (health.ok !== true) throw new Error('Servizio non raggiungibile.');
        if (!demo && health.accountId !== accountId) {
          clearOfflineFiles();
          await vaultModule().then(vault => vault.deleteAllVaults()).catch(() => {});
          window.location.replace('/');
          return;
        }
        if (accountId) await revalidateVaults(accountId, org, signal);
        if (active && navigator.onLine && (disconnected.current || (!demo && health.role !== role))) window.location.reload();
      } catch (error) {
        if (!active) return;
        if (error instanceof OfflineRequestError && [401, 403].includes(error.status)) {
          goOffline();
          clearOfflineFiles();
          await vaultModule().then(async vault => {
            if (error.status === 401) await vault.deleteAllVaults();
            else for (const copy of await vault.listVaults()) if (copy.orgId === org) await vault.deleteVault(copy.id);
          }).catch(() => {});
          window.location.replace(error.status === 401 ? '/login' : '/');
        } else goOffline();
      } finally {
        window.clearTimeout(timer);
        request = null;
      }
    }

    function onVerified(event: MessageEvent) {
      if (event.origin !== window.location.origin || event.source !== frame.current?.contentWindow) return;
      if (['imprelio-verified-online', 'imprelio-offline-signin'].includes(event.data?.type)) void check();
    }
    function onSignout() { goOffline(); window.location.replace('/login'); }
    void check();
    const timer = window.setInterval(check, 60_000);
    window.addEventListener('offline', goOffline);
    window.addEventListener('online', check);
    window.addEventListener('pageshow', check);
    window.addEventListener('message', onVerified);
    window.addEventListener('imprelio-remote-signout', onSignout);
    document.addEventListener('visibilitychange', check);
    return () => {
      active = false;
      request?.abort();
      window.clearInterval(timer);
      window.removeEventListener('offline', goOffline);
      window.removeEventListener('online', check);
      window.removeEventListener('pageshow', check);
      window.removeEventListener('message', onVerified);
      window.removeEventListener('imprelio-remote-signout', onSignout);
      document.removeEventListener('visibilitychange', check);
    };
  }, [org, role, accountId, demo]);

  function sendContext() {
    frame.current?.contentWindow?.postMessage({ type: 'imprelio-offline-context', orgId: org, accountId,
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
    {offline && <iframe className={styles.offline} title="Imprelio in sola lettura" ref={frame}
      src="/offline.html#incorporato=1" onLoad={sendContext}/>}
    {offline && file && <SessionFilePreview file={file} onClose={() => setFile(null)}/>}
  </>;
}
