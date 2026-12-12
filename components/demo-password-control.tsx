'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Copy, KeyRound } from 'lucide-react';
import { prepareDemoPasswordLink } from '@/app/accessi/aziende/password-actions';
import type { DemoPasswordTarget } from '@/lib/platform-overview';
import styles from './platform-overview.module.css';

type Props = { companyId: string; companyName: string; target: DemoPasswordTarget };

export function DemoPasswordControl(props: Props) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const label = props.target.password_configured ? 'Reimposta password' : 'Crea primo accesso';

  return <>
    <button ref={trigger} type="button" className="button secondary" aria-haspopup="dialog"
      aria-label={label + ' per ' + props.target.email} onClick={() => setOpen(true)}>
      <KeyRound size={16} aria-hidden="true"/>{label}
    </button>
    {open && <PasswordDialog {...props} title={label} onClose={() => {
      setOpen(false);
      trigger.current?.focus();
    }}/>}
  </>;
}

function PasswordDialog({ companyId, companyName, target, title, onClose }: Props & { title: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const submitting = useRef(false);
  const [pending, setPending] = useState(false);
  const [link, setLink] = useState('');
  const [error, setError] = useState('');
  const [copyStatus, setCopyStatus] = useState('');
  const id = useId();

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    cancel.current?.focus();
    const dismiss = () => element.close();
    window.addEventListener('pagehide', dismiss);
    return () => window.removeEventListener('pagehide', dismiss);
  }, []);

  useEffect(() => {
    if (link) field.current?.focus();
  }, [link]);

  async function generate() {
    if (submitting.current) return;
    submitting.current = true;
    setPending(true);
    setError('');
    try {
      const result = await prepareDemoPasswordLink(companyId, target.user_id);
      if ('error' in result) setError(result.error);
      else setLink(result.link);
    } catch {
      setError('Impossibile preparare il link. Riprova.');
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setCopyStatus('Link copiato.');
    } catch {
      field.current?.focus();
      field.current?.select();
      setCopyStatus('Il link è selezionato. Usa il comando Copia del dispositivo.');
    }
  }

  return <dialog ref={dialog} className={styles.passwordDialog} aria-labelledby={id + '-title'}
    aria-describedby={id + '-account'} onCancel={event => {
      if (submitting.current) event.preventDefault();
    }} onClose={onClose}>
    <div className={styles.passwordContent}>
      <h2 id={id + '-title'}>{link ? 'Link monouso pronto' : title}</h2>
      <p id={id + '-account'}><strong>{target.email}</strong><br/>{companyName}</p>
      {link ? <>
        <p>Consegna il link alla persona che deve scegliere la password. Scade dopo 30 minuti dalla creazione.</p>
        <label>Link monouso
          <input ref={field} type="text" readOnly value={link} autoComplete="off" spellCheck={false} onFocus={event => event.currentTarget.select()}/>
        </label>
      </> : <p>{target.password_configured
        ? 'Vuoi generare un link valido per 30 minuti per cambiare la password? La password attuale resta valida fino al salvataggio della nuova.'
        : 'Vuoi generare un link di primo accesso valido per 30 minuti? Chi lo riceve potrà scegliere la propria password.'}</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
      {copyStatus && <p role="status">{copyStatus}</p>}
      <div className={styles.passwordActions}>
        <button ref={cancel} type="button" className="button secondary" disabled={pending} onClick={() => dialog.current?.close()}>
          {link ? 'Chiudi' : 'Annulla'}
        </button>
        {link ? <button type="button" className="button primary" onClick={copy}><Copy size={16} aria-hidden="true"/>Copia link</button>
          : <button type="button" className="button primary" disabled={pending} onClick={generate}>{pending ? 'Generazione…' : 'Genera link monouso'}</button>}
      </div>
    </div>
  </dialog>;
}
