import { ArrowUpRight, Download, FileImage, FileText } from 'lucide-react';
import type { ReactNode } from 'react';
import { PrintOriginalButton } from './original-print';
import styles from '@/app/condivisi/[token]/shared-file.module.css';

export type SharedDocumentFile = { file_name: string; mime_type: string; size_bytes: number };
const size = new Intl.NumberFormat('it-IT', { maximumFractionDigits: 1 });
const format: Record<string, string> = { 'application/pdf': 'PDF', 'image/jpeg': 'JPEG', 'image/png': 'PNG', 'image/webp': 'WebP' };

export function SharedDocument({ file, subtitle, children, preview }: {
  file: SharedDocumentFile; subtitle: ReactNode; children: ReactNode; preview?: boolean;
}) {
  const Icon = file.mime_type === 'application/pdf' ? FileText : FileImage;
  const units = file.size_bytes >= 1024 * 1024 ? 'MB' : 'KB';
  const amount = units === 'MB' ? file.size_bytes / (1024 * 1024) : Math.max(1, file.size_bytes / 1024);
  return <main className={`${styles.page} ${preview ? styles.restricted : ''}`}>
    <section className={`panel ${styles.card} ${preview ? styles.previewCard : ''}`} aria-labelledby="shared-file-title">
      <p className={styles.brand}>Imprelio</p>
      <div className={styles.document}>
        <span className={styles.icon}><Icon size={23} aria-hidden="true"/></span>
        <div><h1 id="shared-file-title">{file.file_name}</h1><p>{format[file.mime_type]} · {size.format(amount)} {units}</p></div>
      </div>
      {subtitle}
      {children}
    </section>
  </main>;
}

export function SharedDocumentActions({ file, href, downloadHref }: {
  file: SharedDocumentFile; href: string; downloadHref: string;
}) {
  return <div className={styles.actions}>
    <a className="button primary" href={href} target="_blank" rel="noopener noreferrer" aria-label="Apri file in una nuova scheda">
      <ArrowUpRight size={16} aria-hidden="true"/> Apri file
    </a>
    <a className="button secondary" href={downloadHref} download={file.file_name}><Download size={16} aria-hidden="true"/> Scarica</a>
    <PrintOriginalButton file={{ fileName: file.file_name, mime: file.mime_type, size: file.size_bytes, href }}/>
  </div>;
}

export function SharedDocumentMessage({ title, children }: { title: string; children: ReactNode }) {
  return <main className={styles.page}><section className={`panel ${styles.card}`}>
    <p className={styles.brand}>Imprelio</p><h1>{title}</h1>{children}
  </section></main>;
}
