'use client';

import { KeyRound, Mail } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import styles from './share-recipient-verification.module.css';

type Action = 'send' | 'verify';

export function ShareRecipientVerification({ token }: { token: string }) {
  const router = useRouter();
  const hint = useId();
  const codeField = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController | null>(null);
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [cooldown, setCooldown] = useState(false);
  const [verified, setVerified] = useState(false);
  const [busy, setBusy] = useState<Action | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (!cooldown) return;
    const timer = window.setTimeout(() => setCooldown(false), 60_000);
    return () => window.clearTimeout(timer);
  }, [cooldown]);

  async function verify(action: Action) {
    if (request.current || verified || (action === 'send' ? cooldown : code.length !== 6)) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(action);
    setNotice('');
    setError('');
    try {
      const response = await fetch('/api/document-share-verification', {
        method: 'POST', cache: 'no-store', signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(action === 'send' ? { action, token } : { action, token, code }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || result?.ok !== true) {
        throw new Error(typeof result?.error === 'string' ? result.error : 'Verifica temporaneamente indisponibile. Riprova.');
      }
      if (controller.signal.aborted) return;
      if (action === 'send') {
        setCode('');
        setSent(true);
        setCooldown(true);
        setNotice('Se il link è attivo, controlla la posta e inserisci il codice ricevuto.');
        requestAnimationFrame(() => codeField.current?.focus());
      } else {
        setVerified(true);
        setNotice('Codice verificato. Apertura del documento…');
        router.refresh();
      }
    } catch (failure) {
      if (controller.signal.aborted) return;
      setError(failure instanceof Error ? failure.message : 'Verifica temporaneamente indisponibile. Riprova.');
      if (action === 'verify') requestAnimationFrame(() => codeField.current?.focus());
    } finally {
      if (request.current === controller) request.current = null;
      if (!controller.signal.aborted) setBusy(null);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void verify('verify');
  }

  return <div className={styles.verification}>
    <p>Per aprire il documento, richiedi un codice all’indirizzo email associato al link.</p>
    <button type="button" className="button secondary" disabled={verified || Boolean(busy) || cooldown} onClick={() => void verify('send')}>
      <Mail size={17} aria-hidden="true"/> {busy === 'send' ? 'Invio in corso…' : sent ? 'Richiedi un nuovo codice' : 'Invia codice'}
    </button>
    <form className={styles.form} onSubmit={submit}>
      <label>Codice di verifica
        <input ref={codeField} type="text" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" required
          value={code} aria-describedby={hint} disabled={verified || Boolean(busy)}
          onChange={event => { setCode(event.target.value.replace(/[^0-9]/g, '').slice(0, 6)); setError(''); }}/>
      </label>
      <button type="submit" className="button primary" disabled={verified || Boolean(busy) || code.length !== 6}>
        <KeyRound size={17} aria-hidden="true"/> {busy === 'verify' ? 'Verifica in corso…' : 'Verifica codice'}
      </button>
      <p id={hint} className={styles.hint}>{cooldown ? 'Puoi chiedere un nuovo codice tra un minuto.' : 'Inserisci le sei cifre ricevute per email.'}</p>
    </form>
    <p className={styles.notice} role="status">{notice}</p>
    {error && <p className="form-error" role="alert">{error}</p>}
  </div>;
}
