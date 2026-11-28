'use client';

import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { decodeReportInvoice, type buildBusinessReport, type InvoiceWire, type ReportInvoice } from '@/lib/business-reports';

type Report = ReturnType<typeof buildBusinessReport>;
export type InvoiceList = 'issued' | 'settled';
type Pages = { basis: Report; issued: ReportInvoice[]; settled: ReportInvoice[] };
const changedMessage = 'Le fatture sono cambiate. Aggiorna il resoconto per continuare.';

export function useReportInvoices(org: string, report: Report) {
  const [pages, setPages] = useState<Pages | null>(null);
  // Print preview has its own snapshot. Closing it restores the user's expanded pages.
  const [paper, setPaper] = useState<Pages | null>(null);
  const [printFailure, setPrintFailure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  const current = pages?.basis === report ? pages : { basis: report, issued: report.invoices, settled: report.settledInvoices };

  useEffect(() => {
    setBusy(false); setError('');
    return () => { request.current?.abort(); request.current = null; };
  }, [org, report]);

  function pageUrl(list: InvoiceList, offset: number, limit: number) {
    if (report.invoiceRevision === null) throw new Error(changedMessage);
    const params = new URLSearchParams({ azienda: org, dal: report.filters.from, al: report.filters.to, elenco: list,
      offset: String(offset), limite: String(limit), revisione: report.invoiceRevision, riferimento: report.invoiceAsOf });
    if (report.filters.site) params.set('cantiere', report.filters.site);
    return '/api/resoconto-fatture?' + params;
  }

  async function load(list: InvoiceList, offset: number, limit: number, signal: AbortSignal) {
    const response = await fetch(pageUrl(list, offset, limit), { cache: 'no-store', signal });
    if (response.status === 409) throw new Error(changedMessage);
    if (!response.ok) throw new Error('Impossibile caricare le fatture. Riprova.');
    const { invoices } = await response.json() as { invoices: InvoiceWire[] };
    return invoices.map(decodeReportInvoice);
  }

  async function run(task: (signal: AbortSignal) => Promise<void>) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true); setError('');
    try {
      await task(controller.signal);
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : 'Impossibile caricare le fatture. Riprova.');
    } finally {
      if (request.current === controller) { request.current = null; setBusy(false); }
    }
  }

  function append(rows: ReportInvoice[], ids: Set<string>, next: ReportInvoice[], expected: number) {
    if (next.length !== expected) throw new Error(changedMessage);
    for (const row of next) {
      if (ids.has(row.id)) throw new Error(changedMessage);
      ids.add(row.id);
      rows.push(row);
    }
  }

  async function readUntil(list: InvoiceList, wanted: number, size: number, signal: AbortSignal) {
    const rows = [...current[list]];
    const ids = new Set(rows.map(row => row.id));
    while (rows.length < wanted) {
      const limit = Math.min(size, wanted - rows.length);
      const next = await load(list, rows.length, limit, signal);
      signal.throwIfAborted();
      append(rows, ids, next, limit);
    }
    return rows;
  }

  function more(list: InvoiceList) {
    if (!report.pagedInvoices) return;
    const total = list === 'issued' ? report.invoiceCount : report.settledCount;
    const wanted = Math.min(total, current[list].length + 12);
    if (wanted === current[list].length) return;
    void run(async signal => {
      const rows = await readUntil(list, wanted, 12, signal);
      setPages({ ...current, [list]: rows });
    });
  }

  function exportAll(download: (rows: ReportInvoice[]) => void) {
    if (!report.pagedInvoices) { download(current.issued); return; }
    void run(async signal => {
      const rows = await readUntil('issued', report.invoiceCount, 500, signal);
      signal.throwIfAborted();
      download(rows);
    });
  }

  function print() {
    if (!report.pagedInvoices) { window.print(); return; }
    void run(async signal => {
      const [issued, settled] = await Promise.all([
        readUntil('issued', report.invoiceCount, 500, signal), readUntil('settled', report.settledCount, 500, signal),
      ]);
      signal.throwIfAborted();
      flushSync(() => { setPrintFailure(false); setPaper({ basis: report, issued, settled }); });
      window.print();
    });
  }

  const beforeNativePrint = useEffectEvent((event: Event) => {
    if (!event.isTrusted || !report.pagedInvoices || paper?.basis === report ||
      (current.issued.length === report.invoiceCount && current.settled.length === report.settledCount)) return;
    // The native menu takes its snapshot immediately after this event. It cannot await a promise.
    // Synchronous same-origin reads are confined to this event. Buttons and shortcuts use fetch.
    function readForPaper(list: InvoiceList, wanted: number) {
      const rows = [...current[list]];
      const ids = new Set(rows.map(row => row.id));
      while (rows.length < wanted) {
        const limit = Math.min(500, wanted - rows.length);
        const xhr = new XMLHttpRequest();
        xhr.open('GET', pageUrl(list, rows.length, limit), false);
        xhr.send();
        if (xhr.status === 409) throw new Error(changedMessage);
        if (xhr.status !== 200) throw new Error('Impossibile caricare le fatture per la stampa.');
        const { invoices } = JSON.parse(xhr.responseText) as { invoices: InvoiceWire[] };
        append(rows, ids, invoices.map(decodeReportInvoice), limit);
      }
      return rows;
    }
    try {
      const issued = readForPaper('issued', report.invoiceCount);
      const settled = readForPaper('settled', report.settledCount);
      flushSync(() => { setPrintFailure(false); setPaper({ basis: report, issued, settled }); });
    } catch (failure) {
      flushSync(() => {
        setPaper(null); setPrintFailure(true);
        setError(failure instanceof Error && failure.message === changedMessage ? changedMessage : 'Impossibile completare la stampa. Riprova da «Stampa resoconto».');
      });
    }
  });

  useEffect(() => {
    if (!report.pagedInvoices) return;
    function afterNativePrint() { setPaper(null); setPrintFailure(false); }
    window.addEventListener('beforeprint', beforeNativePrint);
    window.addEventListener('afterprint', afterNativePrint);
    return () => {
      window.removeEventListener('beforeprint', beforeNativePrint);
      window.removeEventListener('afterprint', afterNativePrint);
    };
  }, [report.pagedInvoices]);

  useEffect(() => {
    if (!report.pagedInvoices) return;
    function onShortcut(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'p') {
        event.preventDefault();
        print();
      }
    }
    document.addEventListener('keydown', onShortcut);
    return () => document.removeEventListener('keydown', onShortcut);
  });

  const visible = paper?.basis === report ? paper : current;
  return { invoices: visible.issued, settledInvoices: visible.settled, more, exportAll, print, busy, error, changed: error === changedMessage, printFailure };
}
