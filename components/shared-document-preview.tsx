'use client';

import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useState } from 'react';
import styles from '@/app/condivisi/[token]/shared-file.module.css';

type Page = { number: number; total: number; url: string };

export function SharedDocumentPreview({ token }: { token: string }) {
  const [number, setNumber] = useState(1);
  const [revision, setRevision] = useState(0);
  const [page, setPage] = useState<Page | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    let url: string | undefined;
    async function load() {
      setError('');
      setPage(null);
      try {
        const response = await fetch(`/condivisi/${token}/anteprima/${number}`, {
          cache: 'no-store', referrerPolicy: 'no-referrer', signal: controller.signal,
        });
        if (!response.ok) {
          const detail = response.status === 422 ? await response.json().catch(() => null) : null;
          if (typeof detail?.error === 'string') throw new Error(detail.error);
          throw new Error(response.status === 404
            ? 'Questa pagina non è disponibile. Se il link è ancora valido, ricarica la pagina del documento.'
            : 'Impossibile preparare l’anteprima. Riprova o chiedi a chi ha condiviso il documento di controllare il file.');
        }
        const count = Number(response.headers.get('x-imprelio-preview-pages'));
        if (!Number.isSafeInteger(count) || count < number || response.headers.get('content-type') !== 'image/jpeg') {
          throw new Error('L’anteprima ricevuta non è valida. Riprova.');
        }
        const blob = await response.blob();
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(blob);
        setPage({ number, total: count, url });
        setTotal(count);
      } catch (failure) {
        if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : 'Anteprima non disponibile.');
      }
    }
    void load();
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [number, revision, token]);

  const visible = page?.number === number ? page : null;
  return <section className={styles.preview} aria-label="Anteprima del documento">
    <div className={styles.pager}>
      <button type="button" className="icon-button" aria-label="Pagina precedente" disabled={number <= 1}
        onClick={() => setNumber(number - 1)}><ChevronLeft size={20} aria-hidden="true"/></button>
      <p role="status">{visible ? `Pagina ${visible.number} di ${visible.total}` : error ? `Pagina ${number}` : `Caricamento pagina ${number}…`}</p>
      <button type="button" className="icon-button" aria-label="Pagina successiva" disabled={number >= total}
        onClick={() => setNumber(number + 1)}><ChevronRight size={20} aria-hidden="true"/></button>
    </div>
    {visible && !error && <img src={visible.url} alt={`Anteprima della pagina ${visible.number} di ${visible.total}`} draggable={false}
      onError={() => setError('Impossibile mostrare questa pagina. Riprova.')}/>}
    {error && <div className={styles.previewError}>
      <p className="form-error" role="alert">{error}</p>
      <button type="button" className="button secondary" onClick={() => setRevision(value => value + 1)}>Riprova</button>
    </div>}
  </section>;
}
