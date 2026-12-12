'use client';

import { useEffect } from 'react';
import { pwaConnection } from '@/lib/pwa-connection';
import { clearOfflineFiles } from '@/lib/pwa-file-session';
import { vaultModule } from '@/lib/pwa-offline-client';

async function clearLocalPwaSession() {
  pwaConnection.invalidate();
  clearOfflineFiles();
  await vaultModule().then(vault => vault.deleteAllVaults()).catch(() => {});
}

export function PwaPasswordChangeCleanup() {
  useEffect(() => {
    void clearLocalPwaSession().then(() => {
      if (!('BroadcastChannel' in window)) return;
      const channel = new BroadcastChannel('imprelio-offline-session');
      channel.postMessage('logout');
      channel.close();
    });
  }, []);
  return null;
}

export function PwaSessionLifecycle() {
  useEffect(() => {
    const channel = 'BroadcastChannel' in window ? new BroadcastChannel('imprelio-offline-session') : null;
    function logout(event: SubmitEvent) {
      const form = event.target;
      if (!(form instanceof HTMLFormElement) || !form.hasAttribute('data-pwa-signout') || form.dataset.pwaSignout === 'ready') return;
      event.preventDefault();
      form.dataset.pwaSignout = 'ready';
      void clearLocalPwaSession().finally(() => {
        channel?.postMessage('logout');
        form.requestSubmit();
      });
    }
    function onMessage(event: MessageEvent) {
      if (event.data !== 'logout') return;
      pwaConnection.invalidate();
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
