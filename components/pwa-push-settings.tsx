'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, BellOff } from 'lucide-react';
import type { Identity } from '@/lib/domain';
import { pwaPushCategories, pwaPushCategoryLabels, pwaPushStatus, type PwaPushCategory, type PwaPushStatus } from '@/lib/pwa-push';
import styles from './settings-page.module.css';

function deviceSupport() {
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone;
  if (ios && !standalone) return 'installa Imprelio sulla schermata Home e aprilo dall’icona.';
  if (!('serviceWorker' in navigator) || !('Notification' in window) || !('PushManager' in window)) {
    return 'il browser o la versione del sistema non supportano le notifiche push.';
  }
  return '';
}

function applicationKey(publicKey: string) {
  const base64 = publicKey.replace(/-/g, '+').replace(/_/g, '/') + '=';
  return Uint8Array.from(atob(base64), value => value.charCodeAt(0)).buffer;
}

const reminderStates = {
  waiting: 'Il server non ha ancora registrato una verifica dei promemoria.',
  working: 'Il server ha verificato i promemoria negli ultimi cinque minuti.',
  delayed: 'Il server non verifica i promemoria da più di cinque minuti.',
  failed: 'L’ultima verifica dei promemoria ha riscontrato un errore.',
};
const reminderTime = new Intl.DateTimeFormat('it-IT', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Rome' });
const reminderUnavailable = 'Stato del servizio non disponibile.';
const reminderRefreshError = 'Impossibile aggiornare lo stato del servizio.';

export function PwaPushSettings({ identity }: { identity: Identity }) {
  const endpoint = '/api/pwa/push?' + new URLSearchParams({ azienda: identity.org.id });
  const [status, setStatus] = useState<PwaPushStatus | null>(null);
  const [categories, setCategories] = useState<PwaPushCategory[]>([...pwaPushCategories]);
  const [unsupported, setUnsupported] = useState('');
  const [localSubscription, setLocalSubscription] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [failure, setFailure] = useState('');
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [reminderRefresh, setReminderRefresh] = useState<'idle' | 'loading' | 'failed'>('idle');
  const [reminderAnnouncement, setReminderAnnouncement] = useState('');
  const reminderRequest = useRef<AbortController | null>(null);
  const showReminderStatus = Boolean(status?.enabled && status.publicKey);

  function preferences(value: PwaPushStatus) {
    setStatus(value);
    setCategories(value.categories);
  }

  useEffect(() => {
    const support = deviceSupport();
    setUnsupported(support);
    if (identity.demo) return;
    const controller = new AbortController();
    void readStatus(endpoint, { signal: controller.signal }).then(preferences).catch(error => {
      if (!controller.signal.aborted) setFailure(error instanceof Error ? error.message : 'Verifica la connessione e riprova.');
    });
    if (!support) void navigator.serviceWorker.getRegistration().then(async registration => {
      const existing = await registration?.pushManager.getSubscription();
      if (!controller.signal.aborted) setLocalSubscription(Boolean(existing) && Notification.permission === 'granted');
    }).catch(() => undefined);
    return () => controller.abort();
  }, [endpoint, identity.demo, loadAttempt]);

  const refreshReminders = useCallback(async (announce = false) => {
    if (!showReminderStatus || busy || reminderRequest.current || document.hidden) return;
    const request = new AbortController();
    reminderRequest.current = request;
    setReminderRefresh('loading');
    setReminderAnnouncement(announce ? 'Verifica dei promemoria in corso.' : '');
    try {
      const current = await readStatus(endpoint, { signal: request.signal });
      if (request.signal.aborted) return;
      setStatus(previous => previous && { ...previous, agendaReminders: current.agendaReminders });
      setReminderRefresh('idle');
      if (announce) setReminderAnnouncement(current.agendaReminders ? reminderStates[current.agendaReminders.state] : reminderUnavailable);
    } catch {
      if (request.signal.aborted) return;
      setReminderRefresh('failed');
      if (announce) setReminderAnnouncement(reminderRefreshError);
    } finally {
      if (reminderRequest.current === request) reminderRequest.current = null;
    }
  }, [busy, endpoint, showReminderStatus]);

  useEffect(() => {
    if (!showReminderStatus) return;
    const refresh = () => void refreshReminders();
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [refreshReminders, showReminderStatus]);

  useEffect(() => () => reminderRequest.current?.abort(), []);

  async function update(action: object, success: string) {
    preferences(await readStatus(endpoint, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(action),
    }));
    setFeedback(success);
  }

  async function run(operation: () => Promise<void>) {
    reminderRequest.current?.abort();
    reminderRequest.current = null;
    setReminderRefresh('idle');
    setReminderAnnouncement('');
    setBusy(true);
    setFeedback('');
    setFailure('');
    try { await operation(); }
    catch (error) { setFailure(error instanceof Error ? error.message : 'Impossibile completare l’operazione.'); }
    finally { setBusy(false); }
  }

  function subscribe() {
    const publicKey = status?.publicKey;
    if (!publicKey || unsupported || !categories.length) return;
    void run(async () => {
      const permission = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission;
      if (permission !== 'granted') {
        setLocalSubscription(false);
        throw new Error('Consenti le notifiche nelle impostazioni del browser o del dispositivo e riprova.');
      }
      const registration = await navigator.serviceWorker.getRegistration();
      if (!registration?.active) throw new Error('Attendi che Imprelio sia pronto, poi ricarica la pagina e riprova.');
      const key = applicationKey(publicKey);
      let subscription = await registration.pushManager.getSubscription();
      if (subscription?.options.applicationServerKey) {
        const current = new Uint8Array(subscription.options.applicationServerKey);
        const wanted = new Uint8Array(key);
        if (current.length !== wanted.length || current.some((byte, index) => byte !== wanted[index])) {
          await subscription.unsubscribe();
          subscription = null;
        }
      }
      subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      setLocalSubscription(true);
      await update({ action: 'subscribe', subscription: subscription.toJSON(), categories }, 'Iscrizione registrata su questo dispositivo.');
    });
  }

  const canAdmin = identity.org.role === 'admin';
  const active = Boolean(status?.subscribed && localSubscription && status.enabled && status.publicKey);
  const sameCategories = status?.categories.length === categories.length && categories.every(category => status.categories.includes(category));
  return <section aria-labelledby="pwa-push-title" className={styles.panel}>
    <header className={styles.panelHead}><h2 id="pwa-push-title">Notifiche push</h2>
      <p>Ricevi gli avvisi urgenti su questo dispositivo anche a Imprelio chiusa.</p></header>
    <div className={styles.editor} aria-busy={busy || (!status && !failure && !identity.demo)}>
      {identity.demo ? <p>Disponibili dopo l’accesso a un’azienda configurata.</p> : <>
        {!status && !failure && <p role="status">Caricamento preferenze…</p>}
        {!status && failure && <div className={styles.actions}><button type="button" className="button secondary"
          onClick={() => { setFailure(''); setLoadAttempt(value => value + 1); }}>Riprova</button></div>}
        {status && canAdmin && <div className={styles.actions}>
          <button type="button" className="button secondary" disabled={busy || (!status.publicKey && !status.enabled)}
            onClick={() => void run(() => update({ action: 'configure', enabled: !status.enabled },
              status.enabled ? 'Invii sospesi per l’azienda.' : 'Avvisi push abilitati per l’azienda.'))}>
            {status.enabled ? 'Sospendi per l’azienda' : 'Abilita per l’azienda'}
          </button>
        </div>}
        {status && !status.publicKey && <p>Il server delle notifiche deve essere configurato.</p>}
        {status?.publicKey && !status.enabled && <p>Gli invii push sono sospesi per l’azienda.</p>}
        {status?.enabled && status.publicKey && unsupported && <p>Su questo dispositivo {unsupported}</p>}
        {status?.enabled && status.publicKey && !unsupported && <>
          <div role="group" aria-label="Categorie degli avvisi urgenti">
            {pwaPushCategories.map(category => <label className={styles.check} key={category}>
              <input type="checkbox" checked={categories.includes(category)} disabled={busy}
                onChange={event => setCategories(event.target.checked
                  ? [...categories, category] : categories.filter(value => value !== category))}/>
              {pwaPushCategoryLabels[category]}
            </label>)}
          </div>
          <div className={styles.actions}><button type="button" className="button" onClick={subscribe}
            disabled={busy || !categories.length || (active && sameCategories)}>
            <Bell size={17} aria-hidden="true"/> {active ? 'Salva categorie' : 'Attiva su questo dispositivo'}
          </button></div>
        </>}
        {active && <p>Dispositivo iscritto alle notifiche di {identity.org.name}.</p>}
        {showReminderStatus && <div>
          <p>
            <strong>Promemoria degli interventi.</strong>{' '}
            {reminderRefresh === 'failed' ? reminderRefreshError :
              status?.agendaReminders ? reminderStates[status.agendaReminders.state] : reminderUnavailable}
            {status?.agendaReminders?.lastSuccessAt && <>
              {' '}Ultima verifica riuscita il{' '}
              <time dateTime={status.agendaReminders.lastSuccessAt}>{reminderTime.format(new Date(status.agendaReminders.lastSuccessAt))}</time>.
            </>}
          </p>
          <div className={styles.actions}><button type="button" className="button secondary"
            aria-disabled={busy || reminderRefresh === 'loading'} onClick={() => void refreshReminders(true)}>
            {reminderRefresh === 'loading' ? 'Aggiornamento stato…' : 'Aggiorna stato dei promemoria'}
          </button></div>
          <p className="sr-only" aria-live="polite">{reminderAnnouncement}</p>
        </div>}
        {status?.subscribed && <div className={styles.actions}><button type="button" className="button secondary" disabled={busy}
          onClick={() => void run(() => update({ action: 'unsubscribe' }, 'Notifiche disattivate su questo dispositivo per l’azienda.'))}>
          <BellOff size={17} aria-hidden="true"/> Disattiva su questo dispositivo
        </button></div>}
        {failure && <p role="alert">{failure}</p>}
        {feedback && <p role="status">{feedback}</p>}
      </>}
    </div>
  </section>;
}

async function readStatus(endpoint: string, init: RequestInit) {
  let response: Response;
  try { response = await fetch(endpoint, { ...init, cache: 'no-store' }); }
  catch { throw new Error('Server irraggiungibile. Verifica la connessione e riprova.'); }
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(typeof body?.error === 'string' ? body.error : 'Preferenze non disponibili.');
  return pwaPushStatus.parse(body);
}
