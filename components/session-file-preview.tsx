'use client';

import { X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import type { Identity } from '@/lib/domain';
import { loadOfflineFile, offlineFilesClearedEvent, openOfflineFile, type OfflineFile } from '@/lib/pwa-files';
import styles from './session-file-preview.module.css';

type PreviewState = { status: 'loading' } | { status: 'ready'; file: OfflineFile } | { status: 'error'; message: string };

function PreviewDialog({ name, state, openOnlineHref, onClose }: {
  name: string; state: PreviewState; openOnlineHref?: string; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const file = state.status === 'ready' ? state.file : null;
  const [attachment, setAttachment] = useState<{ file: OfflineFile; url: string } | null>(null);
  const url = attachment?.file === file ? attachment?.url : undefined;

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    element.showModal();
    return () => { if (element.open) element.close(); };
  }, []);
  useEffect(() => {
    if (!file) return;
    const fileUrl = URL.createObjectURL(file.blob);
    setAttachment({ file, url: fileUrl });
    return () => URL.revokeObjectURL(fileUrl);
  }, [file]);
  useEffect(() => {
    function clear() {
      if (!file || !openOfflineFile(file.scope, file.source, file.id)) onClose();
    }
    window.addEventListener(offlineFilesClearedEvent, clear);
    return () => window.removeEventListener(offlineFilesClearedEvent, clear);
  }, [file, onClose]);

  return createPortal(<dialog className={styles.dialog} ref={dialog} aria-labelledby={heading} onCancel={event => {
    event.preventDefault(); onClose();
  }}>
    <header className={styles.header}>
      <h2 id={heading}>{name}</h2>
      <button className="icon-button" type="button" aria-label="Chiudi anteprima" onClick={onClose}>
        <X size={21} aria-hidden="true"/>
      </button>
    </header>
    {state.status === 'error' ? <div className={styles.message}>
      <p role="alert">{state.message}</p>
      {openOnlineHref && <a className="button secondary" href={openOnlineHref} target="_blank" rel="noopener noreferrer">Apri nel browser</a>}
    </div> : file && url ? file.mime === 'application/pdf'
      ? <iframe className={styles.pdf} title={`Anteprima di ${name}`} src={url + '#toolbar=0'}/>
      // The bounded object URL is session memory and is revoked on close.
      // eslint-disable-next-line @next/next/no-img-element
      : <div className={styles.image}><img src={url} alt={name} width={1200} height={900}/></div>
      : <p className={styles.message} role="status">Apertura in corso…</p>}
  </dialog>, document.body);
}

export function SessionFilePreview({ file, onClose }: { file: OfflineFile; onClose: () => void }) {
  return <PreviewDialog name={file.name} state={{ status: 'ready', file }} onClose={onClose}/>;
}

export function useArchiveFilePreview(identity: Identity, file: Parameters<typeof loadOfflineFile>[1], href: string) {
  const [state, setState] = useState<PreviewState | null>(null);
  const request = useRef(0);
  const trigger = useRef<HTMLAnchorElement>(null);

  function close() {
    request.current += 1;
    setState(null);
    requestAnimationFrame(() => {
      if (trigger.current?.isConnected) trigger.current.focus({ preventScroll: true });
    });
  }

  function open(event: MouseEvent<HTMLAnchorElement>) {
    if (event.detail > 1) { event.preventDefault(); return; }
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    if (state?.status === 'loading') return;
    trigger.current = event.currentTarget;
    const id = ++request.current;
    setState({ status: 'loading' });
    void loadOfflineFile(identity, file).then(result => {
      if (id === request.current && openOfflineFile(result.scope, result.source, result.id) === result) {
        setState({ status: 'ready', file: result });
      }
    }).catch((failure: unknown) => {
      if (id !== request.current) return;
      const message = failure instanceof Error && !(failure instanceof TypeError) && failure.name !== 'AbortError'
        ? failure.message : 'Caricamento interrotto. Verifica la connessione e riprova.';
      setState({ status: 'error', message });
    });
  }

  return { open, preview: state && <PreviewDialog name={file.file_name} state={state} openOnlineHref={href} onClose={close}/> };
}
