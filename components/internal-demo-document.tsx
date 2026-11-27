'use client';

import { useEffect, useState } from 'react';
import { SharedDocument, SharedDocumentActions, SharedDocumentMessage, type SharedDocumentFile } from './shared-document';
import type { Identity } from '@/lib/domain';
import type { InternalDocument } from '@/lib/document-share';
import { listDocuments, readDemoDocument } from '@/lib/document-intake-client';

export function InternalDemoDocument({ identity, target }: { identity: Identity; target: InternalDocument }) {
  const [result, setResult] = useState<{ file: SharedDocumentFile; href: string } | 'missing' | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let href: string | undefined;
    async function load() {
      try {
        const entries = await listDocuments(identity, controller.signal);
        const file = entries.find(row => row.source === target.fonte && row.id === target.id);
        if (!file) throw new Error('Documento non disponibile.');
        const blob = await readDemoDocument(file);
        if (controller.signal.aborted) return;
        href = URL.createObjectURL(blob);
        setResult({ file, href });
      } catch {
        if (!controller.signal.aborted) setResult('missing');
      }
    }
    setResult(null);
    void load();
    return () => {
      controller.abort();
      if (href) URL.revokeObjectURL(href);
    };
  }, [identity, target]);

  if (result === 'missing') return <SharedDocumentMessage title="Documento non disponibile">
    <p>I file della demo sono disponibili nel browser in cui sono stati salvati.</p>
  </SharedDocumentMessage>;
  if (!result) return <SharedDocumentMessage title="Documento della demo"><p role="status">Apertura in corso…</p></SharedDocumentMessage>;
  return <SharedDocument file={result.file} subtitle={<p>Documento della demo conservato in questo browser.</p>}>
    <SharedDocumentActions file={result.file} href={result.href} downloadHref={result.href}/>
  </SharedDocument>;
}
