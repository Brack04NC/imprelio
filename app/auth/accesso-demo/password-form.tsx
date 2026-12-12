'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { saveDemoPassword } from './actions';
import { invalidLink, passwordIssue, type PasswordIssue } from './redeem';

export function DemoPasswordForm() {
  const token = useRef('');
  const [ready, setReady] = useState(false);
  const [issue, setIssue] = useState<PasswordIssue | null>(null);
  const [pending, setPending] = useState(false);
  const submitting = useRef(false);
  const confirmationInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    function readLink() {
      const fragment = window.location.hash;
      if (fragment) {
        token.current = new URLSearchParams(fragment.slice(1)).get('token') ?? '';
        window.history.replaceState(window.history.state, '', window.location.pathname);
      }
      setIssue(token.current ? null : invalidLink);
      setReady(true);
    }
    readLink();
    window.addEventListener('hashchange', readLink);
    return () => window.removeEventListener('hashchange', readLink);
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || !token.current) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const problem = passwordIssue(data.get('password'), data.get('confirmation'));
    if (problem) {
      setIssue(problem);
      confirmationInput.current?.focus();
      return;
    }
    submitting.current = true;
    setPending(true);
    setIssue(null);
    try {
      data.set('token', token.current);
      const result = await saveDemoPassword(data);
      if (result) {
        setIssue(result);
        if (result.needsNewLink) { token.current = ''; form.reset(); }
        return;
      }
      token.current = '';
      form.reset();
      window.location.replace('/login?password=salvata');
    } catch {
      setIssue({ message: 'Connessione interrotta. Verifica la rete e riprova. Se hai già salvato la password puoi accedere.', needsNewLink: false });
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }

  return <>
    {!ready && <p role="status">Apertura del link…</p>}
    {issue && <p className="form-error" role="alert">{issue.message}</p>}
    {ready && !issue?.needsNewLink && <form className="form-grid" method="post" onSubmit={submit}>
      <label>Nuova password<input name="password" type="password" autoComplete="new-password" required
        minLength={8} maxLength={128} aria-describedby="demo-password-length"/></label>
      <small id="demo-password-length">Da 8 a 128 caratteri.</small>
      <label>Conferma password<input ref={confirmationInput} name="confirmation" type="password" autoComplete="new-password" required
        minLength={8} maxLength={128}/></label>
      <button className="button primary" disabled={pending}>{pending ? 'Salvataggio…' : 'Salva password'} <ArrowRight size={17} aria-hidden="true"/></button>
    </form>}
    <Link href="/login" prefetch={false}>Torna al login</Link>
  </>;
}
