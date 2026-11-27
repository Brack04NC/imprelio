'use client';

import { Download } from 'lucide-react';
import { useEffect, useState, useSyncExternalStore } from 'react';

type InstallPrompt = Event & {
  prompt(): Promise<unknown>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
};
type InstallState = { ready: boolean; standalone: boolean; ios: boolean; prompt: InstallPrompt | null };
const initial: InstallState = { ready: false, standalone: false, ios: false, prompt: null };
let state = initial;
const listeners = new Set<() => void>();

function update(next: Partial<InstallState>) {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function PwaRegister() {
  useEffect(() => {
    const display = window.matchMedia('(display-mode: standalone)');
    const iosNavigator = navigator as Navigator & { standalone?: boolean };
    const checkDisplay = () => update({ standalone: display.matches || iosNavigator.standalone === true });
    const prompt = (event: Event) => {
      event.preventDefault();
      update({ prompt: event as InstallPrompt });
    };
    const installed = () => update({ standalone: true, prompt: null });

    update({ ready: true, ios: /iPad|iPhone|iPod/i.test(navigator.userAgent)
      || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) });
    checkDisplay();
    display.addEventListener('change', checkDisplay);
    window.addEventListener('beforeinstallprompt', prompt);
    window.addEventListener('appinstalled', installed);

    if (process.env.NODE_ENV === 'production' && window.isSecureContext && 'serviceWorker' in navigator) {
      // The waiting worker activates once open sessions close, so an update cannot interrupt data entry.
      void navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' }).catch(() => {
        // Installation and the online app can still work when the browser blocks service workers.
      });
    }

    return () => {
      display.removeEventListener('change', checkDisplay);
      window.removeEventListener('beforeinstallprompt', prompt);
      window.removeEventListener('appinstalled', installed);
    };
  }, []);
  return null;
}

export function PwaInstall() {
  const { ready, standalone, ios, prompt } = useSyncExternalStore(subscribe, () => state, () => initial);
  const [feedback, setFeedback] = useState('');

  async function install() {
    if (!prompt || state.prompt !== prompt) return;
    update({ prompt: null });
    try {
      await prompt.prompt();
      if ((await prompt.userChoice).outcome === 'accepted') setFeedback('Imprelio è stata aggiunta al dispositivo.');
    } catch {
      setFeedback('Usa il menu del browser per installare Imprelio.');
    }
  }

  if (!ready) return null;
  if (standalone) return <p>Imprelio è installata su questo dispositivo.</p>;

  return <>
    {prompt ? <div><button type="button" className="button primary" onClick={install}>
      <Download size={17} aria-hidden="true"/> Installa Imprelio
    </button></div> : ios ? <p>Apri il menu Condividi e scegli «Aggiungi alla schermata Home».</p>
      : <p>Nel menu del browser cerca «Installa app» o «Aggiungi alla schermata Home». In Safari su Mac usa «File» → «Aggiungi al Dock».</p>}
    {feedback && <p role="status">{feedback}</p>}
  </>;
}
