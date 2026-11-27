'use client';

import { Printer } from 'lucide-react';
import { useRef, useState } from 'react';

const maxInlinePdfBytes = 8 * 1024 * 1024;
const previewStyles = `
  :root { color-scheme: light; font-family: system-ui, sans-serif; color: #18253a; background: #f3f5f9; }
  * { box-sizing: border-box; }
  body { margin: 0; }
  .toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; padding: 16px; background: #fff; border-bottom: 1px solid #e3e8ef; }
  .toolbar div { flex: 1 1 220px; min-width: 0; }
  .toolbar h1 { margin: 0; font-size: 16px; overflow-wrap: anywhere; }
  .toolbar p { margin: 4px 0 0; color: #596983; font-size: 14px; line-height: 1.4; }
  .toolbar button, .toolbar a { display: inline-flex; align-items: center; justify-content: center; min-height: 44px; padding: 8px 14px; border: 0; border-radius: 8px; background: #2447af; color: #fff; font: inherit; font-weight: 650; text-decoration: none; cursor: pointer; }
  .toolbar :disabled { opacity: .55; cursor: default; }
  .toolbar [hidden] { display: none; }
  :focus-visible { outline: 2px solid #3667e8; outline-offset: 3px; }
  main { display: grid; gap: 12px; padding: 14px; }
  .paper { display: grid; place-items: center; width: min(100%, 210mm); margin-inline: auto; padding: 10px; background: #fff; }
  .paper img, .paper canvas { display: block; max-width: 100%; height: auto; object-fit: contain; }
  @page { size: A4; margin: 10mm; }
  @media print {
    :root { background: white; }
    .toolbar { display: none; }
    main, .paper { display: block; padding: 0; margin: 0; width: auto; }
    .paper { break-inside: avoid; print-color-adjust: exact; }
    .paper + .paper { break-before: page; }
    .paper img, .paper canvas { width: auto; max-width: 190mm; max-height: 276mm; height: auto; margin-inline: auto; }
  }
`;

export type OriginalPrintFile = {
  fileName: string;
  mime: string;
  size: number;
  href?: string;
  read?: () => Promise<Blob>;
};

async function readOriginal(file: OriginalPrintFile, signal: AbortSignal) {
  if (file.read) return file.read();
  if (!file.href) throw new Error('Il file originale non è disponibile.');
  const response = await fetch(file.href, { cache: 'no-store', referrerPolicy: 'no-referrer', signal });
  if (!response.ok) {
    const result = await response.json().catch(() => null);
    throw new Error(typeof result?.error === 'string' ? result.error : 'Non è stato possibile aprire il file.');
  }
  return response.blob();
}

export function useOriginalPrint(file: OriginalPrintFile) {
  const preview = useRef<Window | null>(null);
  const [error, setError] = useState('');

  function print() {
    if (preview.current && !preview.current.closed) { preview.current.focus(); return; }
    setError('');
    const tab = window.open('about:blank', '_blank');
    if (!tab) { setError('Consenti le finestre popup, quindi riprova a stampare.'); return; }
    preview.current = tab;
    tab.opener = null;
    void preparePrint(tab, file);
  }

  return { print, printFeedback: error ? <p className="form-error" role="alert">{error}</p> : null };
}

export function PrintOriginalButton({ file }: { file: OriginalPrintFile }) {
  const { print, printFeedback } = useOriginalPrint(file);
  return <>
    <button type="button" className="button secondary" onClick={print}>
      <Printer size={16} aria-hidden="true"/> Stampa
    </button>
    {printFeedback}
  </>;
}

async function preparePrint(tab: Window, file: OriginalPrintFile) {
  const doc = tab.document;
  doc.title = 'Stampa · ' + file.fileName;
  doc.documentElement.lang = 'it';
  const viewport = doc.createElement('meta');
  viewport.name = 'viewport';
  viewport.content = 'width=device-width, initial-scale=1';
  const style = doc.createElement('style');
  style.textContent = previewStyles;
  doc.head.append(viewport, style);

  const toolbar = doc.createElement('header');
  toolbar.className = 'toolbar';
  const information = doc.createElement('div');
  const heading = doc.createElement('h1');
  heading.textContent = file.fileName;
  const status = doc.createElement('p');
  status.setAttribute('role', 'status');
  status.textContent = 'Preparazione della stampa…';
  information.append(heading, status);
  const print = doc.createElement('button');
  print.type = 'button';
  print.textContent = 'Stampa';
  print.disabled = true;
  print.addEventListener('click', () => tab.print());
  const open = doc.createElement('a');
  open.textContent = 'Apri file originale';
  open.rel = 'noreferrer';
  open.hidden = true;
  toolbar.append(information, open, print);
  const area = doc.createElement('main');
  doc.body.replaceChildren(toolbar, area);

  let localUrl: string | undefined;
  const controller = new AbortController();
  tab.addEventListener('pagehide', () => {
    controller.abort();
    if (localUrl) URL.revokeObjectURL(localUrl);
  }, { once: true });
  const deadline = window.setTimeout(() => controller.abort(), 45_000);

  function fallback(blob?: Blob) {
    const url = file.href || (blob && (localUrl ??= URL.createObjectURL(blob)));
    if (!url) return false;
    area.replaceChildren();
    open.href = url;
    open.target = '_blank';
    open.rel = 'noopener noreferrer';
    open.hidden = false;
    print.hidden = true;
    status.textContent = 'Apri il file e usa il comando Stampa del visualizzatore.';
    open.focus();
    return true;
  }

  let blob: Blob | undefined;
  try {
    if (file.mime === 'application/pdf' && file.size > maxInlinePdfBytes && fallback()) return;
    blob = await readOriginal(file, controller.signal);
    if (tab.closed) return;
    if (file.mime === 'application/pdf') {
      if (blob.size > maxInlinePdfBytes && fallback(blob)) return;
      const { renderOriginalPdf } = await import('@/lib/original-pdf-print');
      await renderOriginalPdf(blob, area, controller.signal);
    } else {
      const image = doc.createElement('img');
      localUrl = URL.createObjectURL(blob);
      image.src = localUrl;
      image.alt = file.fileName;
      await image.decode();
      if (!image.naturalWidth || !image.naturalHeight) throw new Error('L’immagine non è disponibile.');
      image.width = image.naturalWidth;
      image.height = image.naturalHeight;
      const paper = doc.createElement('section');
      paper.className = 'paper';
      paper.append(image);
      area.append(paper);
    }

    if (!tab.closed) {
      print.disabled = false;
      status.textContent = 'Anteprima pronta.';
      print.focus();
      tab.focus();
      try { tab.print(); } catch { /* The manual print button stays available. */ }
    }
  } catch (failure) {
    if (!tab.closed && !fallback(blob)) {
      const message = failure instanceof Error && failure.name !== 'AbortError' ? failure.message : '';
      status.textContent = message || 'Stampa non riuscita. Chiudi questa scheda e riprova.';
      print.hidden = true;
    }
  } finally { window.clearTimeout(deadline); }
}
