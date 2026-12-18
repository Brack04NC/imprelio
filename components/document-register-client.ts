'use client';

import { useEffect, useState } from 'react';

export function documentEndpoint(path: string, organization: string, params: Record<string, string> = {}) {
  return `${path}?${new URLSearchParams({ azienda: organization, ...params })}`;
}

export async function documentRequest<T>(url: string, signal: AbortSignal, payload?: object): Promise<T> {
  const response = await fetch(url, {
    signal,
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
    ...(payload ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) } : {}),
  });
  const result = await response.json().catch(() => null);
  signal.throwIfAborted();
  if (!response.ok || !result) {
    throw new Error(typeof result?.error === 'string' ? result.error : 'Dati non disponibili. Riprova.');
  }
  return result as T;
}

type Connection = 'online' | 'offline' | 'signed-out';

export function useDocumentConnection() {
  const [connection, setConnection] = useState<Connection>('online');

  useEffect(() => {
    function update() {
      setConnection(current => current === 'signed-out' ? current : navigator.onLine ? 'online' : 'offline');
    }
    function signOut() { setConnection('signed-out'); }
    function onLocalSignOut(event: SubmitEvent) {
      if (event.target instanceof HTMLFormElement && event.target.hasAttribute('data-pwa-signout')) signOut();
    }
    function onPageHide(event: PageTransitionEvent) {
      if (event.persisted) setConnection(current => current === 'signed-out' ? current : 'offline');
    }
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('pageshow', update);
    window.addEventListener('imprelio-remote-signout', signOut);
    document.addEventListener('submit', onLocalSignOut, true);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pageshow', update);
      window.removeEventListener('imprelio-remote-signout', signOut);
      document.removeEventListener('submit', onLocalSignOut, true);
    };
  }, []);
  return connection;
}

export function documentConnectionMessage(connection: Exclude<Connection, 'online'>) {
  return connection === 'offline' ? 'Riconnettiti per consultare i documenti aziendali.' : 'Accedi di nuovo per consultare i documenti aziendali.';
}
