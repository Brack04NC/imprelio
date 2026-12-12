'use client';

import { useActionState, useState } from 'react';
import { Info, Mail } from 'lucide-react';
import tones from '@/components/notice-tones.module.css';
import { requestPasswordReset, type RecoveryRequestState } from './actions';

export function PasswordRequestForm() {
  const [state, submit, pending] = useActionState<RecoveryRequestState, FormData>(requestPasswordReset, { status: 'ready' });
  const [email, setEmail] = useState('');
  if (state.status === 'sent') return <>
    <p className={`login-feedback ${tones.info}`} role="status">
      <Info size={19} aria-hidden="true"/>Se l’indirizzo è associato a un account, riceverai un’email con il link per scegliere una nuova password. Controlla anche la cartella spam.
    </p>
    <a className="button text-button" href="/auth/password-dimenticata">Invia un’altra richiesta</a>
  </>;

  const invalid = state.status === 'invalid';
  return <>
    <p>Inserisci l’email che usi per accedere a Imprelio.</p>
    <form className="form-grid" action={submit} aria-busy={pending}>
      <label>Email aziendale
        <input type="email" name="email" required maxLength={254} autoComplete="email" autoCapitalize="none" spellCheck={false}
          value={email} onChange={event => setEmail(event.target.value)} readOnly={pending}
          aria-invalid={invalid || undefined} aria-describedby={invalid ? 'recovery-email-error' : undefined}/>
      </label>
      {invalid && <p id="recovery-email-error" className="form-error" role="alert">Inserisci un indirizzo email valido.</p>}
      {state.status === 'unavailable' && <p className="form-error" role="alert">Il recupero della password è temporaneamente indisponibile. Riprova tra poco.</p>}
      <button className="button primary" disabled={pending}><Mail size={17} aria-hidden="true"/>{pending ? 'Invio in corso…' : 'Invia link di recupero'}</button>
    </form>
  </>;
}
