'use client';

import { Copy, Link2, Printer, Settings2, ShieldOff } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { documentShareRecipientEmail, documentShareSchema, documentShareToken, type DocumentShare, type DocumentShareDuration, type DocumentShareSource } from '@/lib/document-share';
import { documentOpenHref } from '@/lib/document-intake-client';
import { canPreviewDocument } from '@/lib/document-intake';
import type { Identity } from '@/lib/domain';
import type { ContextAction } from './context-actions';
import { Drawer } from './editor';
import { StatusToast } from './feedback-toast';
import { useOriginalPrint } from './original-print';
import styles from './archive-file-actions.module.css';

type ArchiveFile = {
  id: string;
  source: DocumentShareSource;
  file_name: string;
  mime_type: string;
  size_bytes: number;
};

const dates = new Intl.DateTimeFormat('it-IT', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Rome' });
const simpleCopyMessage = 'Link copiato. Chiunque abbia il link può aprire il file.';

function publicFileUrl(value: unknown) {
  let url: URL | null = null;
  if (typeof value === 'string' && URL.canParse(value)) url = new URL(value);
  if (!url || !['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash
    || !url.pathname.startsWith('/condivisi/') || !documentShareToken.test(url.pathname.slice('/condivisi/'.length))) {
    throw new Error('Il link ricevuto non è valido. Controlla i link attivi in Condivisione avanzata.');
  }
  return url.href;
}

async function copyIssuedLink(link: Promise<string>) {
  try {
    // Safari requires the clipboard request during the original click, before the server returns the URL.
    if (navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
      const text = link.then(url => new Blob([url], { type: 'text/plain' }));
      void text.catch(() => {}); // The browser can refuse the item before consuming its promise.
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': text })]);
    } else {
      await navigator.clipboard.writeText(await link);
    }
    return true;
  } catch {
    return false;
  }
}

export function useArchiveFileActions(identity: Identity, file: ArchiveFile, readDemo: () => Promise<Blob>) {
  const [sharing, setSharing] = useState(false);
  const [manualUrl, setManualUrl] = useState('');
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState<{ text: string; inline: boolean; error?: boolean } | null>(null);
  const pendingSimple = useRef<AbortController | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const { print, printFeedback } = useOriginalPrint({
    fileName: file.file_name, mime: file.mime_type, size: file.size_bytes,
    ...(identity.demo ? { read: readDemo } : { href: documentOpenHref(identity.org.id, file) }),
  });

  useEffect(() => {
    if (!notice?.inline || notice.error) return;
    const timer = window.setTimeout(() => setNotice(null), 4500);
    return () => window.clearTimeout(timer);
  }, [notice]);
  useEffect(() => () => pendingSimple.current?.abort(), []);

  function rememberTrigger(trigger?: HTMLElement) {
    opener.current = trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
  }

  async function shareSimple(trigger?: HTMLElement) {
    if (pendingSimple.current) return;
    rememberTrigger(trigger);
    const inline = Boolean(opener.current?.closest('dialog[open]'));
    if (identity.demo) {
      setNotice({ text: 'I file della demo sono salvati in questo browser. Accedi alla tua azienda per condividere il file.', inline });
      return;
    }
    const controller = new AbortController();
    pendingSimple.current = controller;
    setCreating(true);
    setNotice(null);
    const timeout = window.setTimeout(() => controller.abort('timeout'), 20_000);
    try {
      const request = shareRequest(new URLSearchParams({ azienda: identity.org.id }), {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
        body: JSON.stringify({ action: 'create_simple', source: file.source, id: file.id }),
      }).then(result => publicFileUrl(result.url)).finally(() => window.clearTimeout(timeout));
      const [url, copied] = await Promise.all([request, copyIssuedLink(request)]);
      if (controller.signal.aborted) return;
      if (copied) setNotice({ text: simpleCopyMessage, inline });
      else setManualUrl(url);
    } catch (failure) {
      if (!controller.signal.aborted || controller.signal.reason === 'timeout') {
        const text = failure instanceof Error && !(failure instanceof TypeError) && !controller.signal.aborted ? failure.message
          : 'Il server non ha confermato la creazione. Controlla i link attivi in Condivisione avanzata prima di riprovare.';
        setNotice({ text, inline, error: true });
      }
    } finally {
      window.clearTimeout(timeout);
      pendingSimple.current = null;
      setCreating(false);
    }
  }

  function openShare(trigger?: HTMLElement) {
    rememberTrigger(trigger);
    setSharing(true);
  }

  function closeShare() {
    setSharing(false);
    setManualUrl('');
    requestAnimationFrame(() => { if (opener.current?.isConnected) opener.current.focus({ preventScroll: true }); });
  }

  const printControl = <button type="button" className="button secondary" aria-label={`Stampa ${file.file_name}`} onClick={print}>
    <Printer size={16} aria-hidden="true"/> Stampa
  </button>;
  const shareControl = <>
    <button type="button" className="button secondary" aria-label={`${creating ? 'Creazione…' : 'Condividi'} link pubblico per ${file.file_name}`}
      title="Crea e copia un link che chiunque possa aprire" aria-disabled={creating || undefined} aria-busy={creating || undefined}
      onClick={event => { void shareSimple(event.currentTarget); }}><Link2 size={16} aria-hidden="true"/>
      <span className={styles.simpleLabel}>{creating ? 'Creazione…' : 'Condividi'}<small>Link pubblico</small></span></button>
    <button type="button" className="button secondary" disabled={creating} aria-haspopup="dialog" aria-label={`Condivisione avanzata per ${file.file_name}`}
      onClick={event => openShare(event.currentTarget)}><Settings2 size={16} aria-hidden="true"/> Condivisione avanzata</button>
  </>;
  const actions: ContextAction[] = [
    { label: 'Stampa', icon: Printer, onSelect: print },
    { label: 'Condividi', disabled: creating, icon: Link2, onSelect: () => { void shareSimple(); } },
    { label: 'Condivisione avanzata', disabled: creating, icon: Settings2, onSelect: () => openShare() },
  ];
  const shareDialog = sharing || manualUrl ? createPortal(sharing
    ? <ShareFileDialog identity={identity} file={file} onClose={closeShare}/>
    : <CopyPublicDialog fileName={file.file_name} url={manualUrl} onClose={closeShare}/>, document.body) : null;
  const feedback = <>{printFeedback}
    <span className={notice?.inline ? (notice.error ? 'form-error' : styles.copyStatus) : 'sr-only'} role={notice?.inline && notice.error ? 'alert' : 'status'}>
      {notice?.inline && notice.text}
    </span>
    {notice && !notice.inline && <StatusToast text={notice.text} error={notice.error} onClose={() => setNotice(null)}/>}
  </>;
  const previewable = canPreviewDocument(file.mime_type);
  return { actions: previewable ? actions : [], printControl: previewable && printControl,
    shareControl: previewable && shareControl, printFeedback: feedback, shareDialog };
}

function CopyPublicDialog({ fileName, url, onClose }: { fileName: string; url: string; onClose: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [feedback, setFeedback] = useState('');
  useEffect(() => { input.current?.focus(); input.current?.select(); }, []);
  async function retryCopy() {
    try {
      await navigator.clipboard.writeText(url);
      setFeedback(simpleCopyMessage);
    } catch {
      input.current?.focus();
      input.current?.select();
      setFeedback('Testo selezionato. Usa il comando Copia del browser.');
    }
  }
  return <Drawer title="Copia il link pubblico" onClose={onClose}><div className={`drawer-fields ${styles.shareBody}`}>
    <p className={styles.filename}>{fileName}</p><p>Il browser richiede la copia manuale. Copia il testo selezionato dal campo.</p>
    <label className={styles.manual}>Link pubblico al documento<input type="url" value={url} ref={input} readOnly spellCheck={false} onFocus={event => event.currentTarget.select()}/></label>
    <p>Chiunque abbia il link può aprire il file. Puoi revocarlo da Condivisione avanzata. Anche spostare il file o il cantiere nel Cestino revoca il link.</p>
    <p role="status">{feedback}</p>
    </div><footer className="drawer-footer"><button className="button secondary" type="button" onClick={onClose}>Chiudi</button>
      <button className="button primary" type="button" onClick={() => { void retryCopy(); }}><Copy size={16} aria-hidden="true"/> Copia link</button></footer>
  </Drawer>;
}

async function shareRequest(query: URLSearchParams, options?: RequestInit) {
  const response = await fetch('/api/document-shares?' + query, { ...options, cache: 'no-store' });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new Error(typeof result?.error === 'string' ? result.error : 'Condivisione non disponibile. Riprova.');
  return result;
}

function ShareFileDialog({ identity, file, onClose }: { identity: Identity; file: ArchiveFile; onClose: () => void }) {
  const [duration, setDuration] = useState<DocumentShareDuration>('24h');
  const [mode, setMode] = useState<DocumentShare['mode']>('preview');
  const [recipient, setRecipient] = useState('');
  const [reviewing, setReviewing] = useState(false);
  const [revision, setRevision] = useState(0);
  const [list, setList] = useState<DocumentShare[] | null>(null);
  const [listError, setListError] = useState('');
  const [error, setError] = useState('');
  const [operation, setOperation] = useState<'create' | 'revoke' | null>(null);
  const [created, setCreated] = useState<{ share: DocumentShare; url: string } | null>(null);
  const [feedback, setFeedback] = useState('');
  const [confirming, setConfirming] = useState<string | null>(null);
  const linkInput = useRef<HTMLInputElement>(null);
  const createButton = useRef<HTMLButtonElement>(null);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const revokeButton = useRef<HTMLButtonElement>(null);
  const cancelRevoke = useRef<HTMLButtonElement>(null);
  const inFlight = useRef(false);
  const sharesHeading = useId();
  const reviewError = useId();
  const org = identity.org.id;
  const restrictedTo = recipient.trim();
  const expiryLabels = { '24h': '24 ore', '7d': '7 giorni', permanent: 'Senza scadenza' } as const;

  useEffect(() => {
    if (identity.demo) return;
    const controller = new AbortController();
    const deadline = window.setTimeout(() => controller.abort('timeout'), 15_000);
    const params = new URLSearchParams({ azienda: org, source: file.source, id: file.id });
    void shareRequest(params, { signal: controller.signal }).then(result => {
      if (controller.signal.aborted) return;
      const rows = documentShareSchema.array().safeParse(result.shares);
      if (!rows.success) throw new Error('Non è stato possibile leggere i link. Riprova.');
      setList(rows.data);
    }).catch(failure => {
      if (controller.signal.aborted && controller.signal.reason !== 'timeout') return;
      setListError(controller.signal.aborted ? 'Il caricamento ha richiesto troppo tempo. Riprova.' :
        failure instanceof Error ? failure.message : 'Non è stato possibile caricare i link. Riprova.');
    }).finally(() => window.clearTimeout(deadline));
    return () => { window.clearTimeout(deadline); controller.abort(); };
  }, [identity.demo, org, file.source, file.id, revision]);

  async function change(action: 'create' | 'revoke', id?: string) {
    if (inFlight.current || !list || identity.demo || (action === 'revoke' && !id)) return;
    inFlight.current = true;
    setOperation(action);
    setError('');
    setFeedback('');
    try {
      const result = await shareRequest(new URLSearchParams({ azienda: org }), {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(20_000),
        body: JSON.stringify(action === 'create' ? { action, source: file.source, id: file.id, duration, mode, recipient_email: restrictedTo || null } : { action, share_id: id }),
      });
      const parsed = documentShareSchema.safeParse(result.share);
      if (!parsed.success) throw new Error('Non è stato possibile aggiornare il link. Ricarica l’elenco e riprova.');
      const share = parsed.data;
      if (action === 'create') {
        const path = typeof result.path === 'string' ? result.path : '';
        if (!path.startsWith('/condivisi/') || !documentShareToken.test(path.slice('/condivisi/'.length))) {
          throw new Error('Il link ricevuto non è valido. Riprova.');
        }
        setCreated({ share, url: new URL(path, window.location.origin).href });
        setReviewing(false);
        setList(previous => [share, ...(previous ?? []).filter(item => item.id !== share.id)]);
        setFeedback('Link esterno creato. Copialo per inviarlo.');
        requestAnimationFrame(() => linkInput.current?.focus());
      } else {
        setList(previous => previous?.filter(item => item.id !== share.id) ?? []);
        setCreated(previous => previous?.share.id === share.id ? null : previous);
        setConfirming(null);
        setFeedback('Link revocato.');
        requestAnimationFrame(() => createButton.current?.focus({ preventScroll: true }));
      }
    } catch (failure) {
      setError(failure instanceof Error && !(failure instanceof TypeError) && failure.name !== 'TimeoutError' ? failure.message
        : 'Il server non ha confermato l’operazione. Controlla i link attivi prima di riprovare.');
      setList(null);
      setListError('');
      setRevision(value => value + 1);
    } finally {
      setOperation(null);
      inFlight.current = false;
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!list || inFlight.current) return;
    if ((duration === 'permanent' || restrictedTo) && !documentShareRecipientEmail.safeParse(restrictedTo).success) {
      setError('Inserisci un indirizzo email valido per il destinatario.');
      (event.currentTarget.elements.namedItem('recipient_email') as HTMLInputElement | null)?.focus();
      return;
    }
    setError('');
    setFeedback('');
    setConfirming(null);
    setReviewing(true);
    requestAnimationFrame(() => reviewHeading.current?.focus());
  }

  async function copy() {
    if (!created) return;
    try {
      await navigator.clipboard.writeText(created.url);
      setFeedback('Link copiato.');
    } catch {
      linkInput.current?.focus();
      linkInput.current?.select();
      setFeedback('Link selezionato. Copialo dal campo.');
    }
  }

  const active = list?.filter(item => !item.revoked_at && (item.expires_at === null || Date.parse(item.expires_at) > Date.now()));
  return <Drawer title="Condivisione avanzata" busy={Boolean(operation)} onClose={onClose}>
    <div className={`drawer-fields ${styles.shareBody}`}>
      <p className={styles.filename}>{file.file_name}</p>
      {identity.demo ? <p>I file della demo sono salvati in questo browser. Accedi alla tua azienda per creare un link esterno.</p> : <>
        <p>Crea un link esterno al documento. Puoi revocarlo dall’elenco dei link attivi.</p>
        {listError ? <div className={styles.retry}>
          <p className="form-error" role="alert">{listError}</p>
          <button className="button secondary" type="button" onClick={() => { setRevision(value => value + 1); setListError(''); }}>Riprova</button>
        </div> : !list && <p role="status">Caricamento dei link…</p>}
        {list && !reviewing && <form className={styles.creation} onSubmit={submit} aria-describedby={error ? reviewError : undefined}>
          <label>Scadenza del link <select name="duration" value={duration} onChange={event => setDuration(event.currentTarget.value as DocumentShareDuration)} disabled={Boolean(operation)}>
            <option value="24h">24 ore</option><option value="7d">7 giorni</option><option value="permanent">Senza scadenza</option>
          </select></label>
          <label>Accesso al file<select name="mode" value={mode} onChange={event => setMode(event.currentTarget.value as DocumentShare['mode'])} disabled={Boolean(operation)}>
            <option value="preview">Solo anteprima</option><option value="original">File originale</option>
          </select></label>
          <label className={styles.recipient}>Email del destinatario {duration === 'permanent' ? '(obbligatoria)' : '(facoltativa)'}
            <input name="recipient_email" type="email" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={254}
              value={recipient} required={duration === 'permanent'} onChange={event => setRecipient(event.currentTarget.value)} disabled={Boolean(operation)}/>
          </label>
          <p className={styles.hint}>{duration === 'permanent' ? 'Per i link senza scadenza il destinatario deve verificare la propria email.'
            : 'Inserisci un indirizzo per richiedere la verifica dell’email. Se lo lasci vuoto, chiunque riceva il link può aprirlo.'}</p>
          <button type="submit" className="button primary" ref={createButton} disabled={Boolean(operation)}>Crea link esterno</button>
        </form>}
        {list && reviewing && <div className={styles.review}>
          <h3 className={styles.sectionTitle} ref={reviewHeading} tabIndex={-1}>Conferma condivisione</h3>
          <dl><div><dt>Durata</dt><dd>{expiryLabels[duration]}</dd></div>
            <div><dt>Accesso</dt><dd>{mode === 'preview' ? 'Solo anteprima' : 'File originale'}</dd></div>
            <div><dt>Destinatario</dt><dd>{restrictedTo || 'Chiunque abbia il link'}</dd></div></dl>
          <p>{mode === 'original' ? 'Chi apre il link potrà scaricare e stampare il file originale. Le copie già salvate resteranno disponibili dopo la revoca.'
            : 'Il destinatario vedrà l’anteprima senza i comandi per scaricare o stampare l’originale. Potrà comunque acquisire ciò che vede sullo schermo.'}</p>
          <div className={styles.reviewActions}><button type="button" className="button secondary" disabled={Boolean(operation)} onClick={() => {
            setReviewing(false); requestAnimationFrame(() => createButton.current?.focus());
          }}>Modifica opzioni</button>
            <button type="button" className="button primary" disabled={Boolean(operation)} onClick={() => { void change('create'); }}>
              {operation === 'create' ? 'Creazione…' : 'Conferma e crea link'}
            </button></div>
        </div>}
        {created && !reviewing && (created.share.expires_at === null || Date.parse(created.share.expires_at) > Date.now()) && <div className={styles.created}>
          <label>Link esterno al documento <input name="share-link" type="url" ref={linkInput} readOnly value={created.url} spellCheck={false} onFocus={event => event.currentTarget.select()}/></label>
          <button type="button" className="button secondary" onClick={() => { void copy(); }}>
            <Copy size={16} aria-hidden="true"/> Copia link</button>
          <small className={styles.linkPolicy}>{created.share.mode === 'preview' ? 'Solo anteprima' : 'File originale'} · {created.share.recipient_email || 'Chiunque abbia il link'} · {created.share.expires_at ? 'Scade il ' + dates.format(new Date(created.share.expires_at)) : 'Senza scadenza'}</small>
        </div>}
        <p className={feedback ? styles.feedback : 'sr-only'} role="status">{feedback}</p>
        {error && <p id={reviewError} className="form-error" role="alert">{error}</p>}
        {active && <section aria-labelledby={sharesHeading}>
          <h3 className={styles.sectionTitle} id={sharesHeading}>Link attivi</h3>
          {active.length ? <ul className={styles.shares} role="list">{active.map(item => <li key={item.id}>
            <div><strong>{item.expires_at ? <>Scade il <time dateTime={item.expires_at}>{dates.format(new Date(item.expires_at))}</time></>
              : item.recipient_email === null ? 'Link semplice · Senza scadenza' : 'Senza scadenza'}</strong>
              <small>{item.mode === 'preview' ? 'Solo anteprima' : 'File originale'} · {item.recipient_email || 'Chiunque abbia il link'}</small>
              <small>Creato il <time dateTime={item.created_at}>{dates.format(new Date(item.created_at))}</time></small></div>
            {confirming === item.id ? <div className={styles.revokeConfirm}>
              <p>Revocare questo link? Chi lo possiede perderà l’accesso.</p>
              <button type="button" className="button secondary" ref={cancelRevoke} disabled={Boolean(operation)} onClick={() => {
                setConfirming(null);
                requestAnimationFrame(() => revokeButton.current?.focus({ preventScroll: true }));
              }}>Annulla</button>
              <button type="button" className={`button secondary ${styles.revoke}`} disabled={Boolean(operation)}
                onClick={() => { void change('revoke', item.id); }}>{operation === 'revoke' ? 'Revoca…' : 'Conferma revoca'}</button>
            </div> : <button type="button" className={`button secondary ${styles.revoke}`} disabled={Boolean(operation)}
              ref={element => { if (element && revokeButton.current?.dataset.share === item.id) revokeButton.current = element; }} data-share={item.id}
              aria-label={'Revoca link ' + (item.expires_at ? 'in scadenza il ' + dates.format(new Date(item.expires_at)) : 'senza scadenza') + (item.recipient_email ? ' per ' + item.recipient_email : '')}
              onClick={event => {
                setReviewing(false);
                revokeButton.current = event.currentTarget;
                setConfirming(item.id);
                requestAnimationFrame(() => cancelRevoke.current?.focus({ preventScroll: true }));
              }}><ShieldOff size={16} aria-hidden="true"/> Revoca link</button>}
          </li>)}</ul> : <p>Nessun link attivo per questo file.</p>}
          {active.length > 0 && <p className={styles.note}>Per condividere di nuovo il file, crea un nuovo link.</p>}
        </section>}
      </>}
    </div>
    <footer className="drawer-footer"><button type="button" className="button secondary" disabled={Boolean(operation)} onClick={onClose}>Chiudi</button></footer>
  </Drawer>;
}
