import { Fragment } from 'react';

export const registerKindLabels: Record<string, string> = {
  invoice: 'Fattura', quote: 'Preventivo', estimate: 'Computo metrico', order: 'Ordine', ddt: 'DDT',
  other: 'Altro documento', client: 'Cliente', site: 'Cantiere', intervention: 'Intervento',
};
export const registerStatusLabels: Record<string, string> = {
  pending: 'In attesa', processing: 'In elaborazione', ready: 'Elaborato', error: 'Errore', review: 'Da verificare',
};
export const registerMatchLabels: Record<string, string> = {
  metadata: 'Metadati', native: 'Testo originale', ocr: 'Testo OCR', linked: 'Record collegato',
};
export const registerDateFormat = new Intl.DateTimeFormat('it-IT', { dateStyle: 'medium', timeZone: 'Europe/Rome' });
const byteFormat = new Intl.NumberFormat('it-IT', { maximumFractionDigits: 1 });

export function registerDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? '' : registerDateFormat.format(date);
}

export function registerSize(bytes: number) {
  if (bytes < 1024) return `${byteFormat.format(bytes)} B`;
  if (bytes < 1024 * 1024) return `${byteFormat.format(bytes / 1024)} KB`;
  return `${byteFormat.format(bytes / (1024 * 1024))} MB`;
}

export function DocumentMatch({ value, term }: { value: string; term: string }) {
  if (!term) return value;
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const matches = Array.from(value.matchAll(new RegExp(escaped, 'giu')));
  if (!matches.length) return value;
  const last = matches[matches.length - 1];
  return <>{matches.map((match, index) => {
    const previous = matches[index - 1];
    const start = previous ? previous.index + previous[0].length : 0;
    return <Fragment key={match.index}>{value.slice(start, match.index)}<mark>{match[0]}</mark></Fragment>;
  })}{value.slice(last.index + last[0].length)}</>;
}
