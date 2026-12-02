import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { InternalDemoDocument } from '@/components/internal-demo-document';
import { SharedDocument, SharedDocumentActions, SharedDocumentMessage } from '@/components/shared-document';
import { pageSession } from '@/lib/backend';
import { internalDocumentPath, internalDocumentQuery } from '@/lib/document-share';
import { getInternalDocument } from '@/lib/document-share-backend';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Documento interno', referrer: 'no-referrer', robots: { index: false, follow: false, noarchive: true } };

export default async function InternalDocumentPage({ searchParams }: { searchParams: Promise<{ azienda?: string | string[]; fonte?: string; id?: string }> }) {
  const parsed = internalDocumentQuery.safeParse(await searchParams);
  if (!parsed.success) notFound();
  const target = parsed.data;
  const { db, identity, signedIn } = await pageSession(target.azienda, 'archivio-documenti');
  if (!signedIn) redirect(`/login?${new URLSearchParams({ documento: internalDocumentPath(target) })}`);
  if (!identity || identity.org.id !== target.azienda) notFound();
  if (identity.demo) return <InternalDemoDocument identity={identity} target={target}/>;
  if (!db) notFound();
  const file = await getInternalDocument(db, target).catch(() => null);
  if (!file) return <SharedDocumentMessage title="Documento non disponibile">
    <p>Verifica il link con chi ha condiviso il documento.</p>
  </SharedDocumentMessage>;
  const path = internalDocumentPath(target, true);
  return <SharedDocument file={file} subtitle={<p>Documento interno · {identity.org.name}</p>}>
    <SharedDocumentActions file={file} href={path} downloadHref={path + '&download=1'}/>
  </SharedDocument>;
}
