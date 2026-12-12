'use client';

import { useActionState } from 'react';
import { changePassword } from '@/app/impostazioni/password-actions';
import type { PasswordChangeState } from '@/lib/password-change';
import styles from './settings-page.module.css';

export function AccountSettings({ demo = false }: { demo?: boolean }) {
  const [state, submit, pending] = useActionState<PasswordChangeState, FormData>(changePassword, {});
  const errorFor = (field: PasswordChangeState['field']) => ({
    'aria-invalid': state.field === field || undefined,
    'aria-describedby': state.field === field ? 'change-password-error' : undefined,
  });

  return <section className={styles.panel} aria-labelledby="account-password-title">
    <header className={styles.panelHead}>
      <h2 id="account-password-title">Cambia password</h2>
      <p>{demo ? 'Il cambio password è disponibile per gli account registrati.' :
        'Dopo la modifica, accedi di nuovo con la nuova password.'}</p>
    </header>
    {!demo && <form action={submit} className={`${styles.editor} ${styles.passwordForm} form-grid`} aria-busy={pending}>
      <fieldset disabled={pending}>
        <label>Password attuale
          <input name="current_password" type="password" autoComplete="current-password" maxLength={128}
            required {...errorFor('current_password')}/>
        </label>
        <label>Nuova password
          <input name="password" type="password" autoComplete="new-password" minLength={8} maxLength={128}
            required {...errorFor('password')} aria-describedby={state.field === 'password' ? 'change-password-error new-password-help' : 'new-password-help'}/>
        </label>
        <p id="new-password-help" className={styles.passwordHint}>Da 8 a 128 caratteri.</p>
        <label>Conferma nuova password
          <input name="confirmation" type="password" autoComplete="new-password" minLength={8} maxLength={128}
            required {...errorFor('confirmation')}/>
        </label>
      </fieldset>
      {state.error && <p className="form-error" id="change-password-error" role="alert">{state.error}</p>}
      <div className={styles.actions}><button className="button primary" disabled={pending}>
        {pending ? 'Aggiornamento…' : 'Aggiorna password'}
      </button></div>
    </form>}
  </section>;
}
