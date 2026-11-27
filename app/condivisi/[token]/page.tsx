import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ShareRecipientVerification } from '@/components/share-recipient-verification';
import { SharedDocument, SharedDocumentActions, SharedDocumentMessage } from '@/components/shared-document';
import { SharedDocumentPreview } from '@/components/shared-document-preview';
import { documentShareToken } from '@/lib/document-share';
import { documentSharingEnabled, getPublicDocumentShare } from '@/lib/document-share-backend';
import styles from './shared-file.module.css';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const metadata: Metadata = {
  title: 'File condiviso',
  referrer: 'no-referrer',
  robots: { index: false, follow: false, noarchive: true, nocache: true },
};

const date = new Intl.DateTimeFormat('it-IT', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Rome' });

export default async function SharedFile({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!documentShareToken.test(token) || !documentSharingEnabled()) notFound();
  let share;
  try { share = await getPublicDocumentShare(token); }
  catch {
    return <SharedDocumentMessage title="File temporaneamente non disponibile">
      <p>Ricarica questa pagina tra poco per riprovare.</p>
    </SharedDocumentMessage>;
  }
  if (!share) notFound();
  if (share.kind !== 'file') {
    return <SharedDocumentMessage title="Verifica destinatario">
      {share.kind === 'verify' ? <ShareRecipientVerification token={token}/>
        : <p>La verifica email è temporaneamente non disponibile. Contatta chi ti ha inviato il link.</p>}
    </SharedDocumentMessage>;
  }

  const { file } = share;
  const path = `/condivisi/${token}/file`;
  const preview = file.mode === 'preview';
  return <>
    <SharedDocument file={file} preview={preview} subtitle={file.expires_at
      ? <p>Link valido fino al <time dateTime={file.expires_at}>{date.format(new Date(file.expires_at))}</time>.</p>
      : <p>Link senza scadenza, valido fino alla revoca.</p>}>
      {preview ? <><h2 className={styles.previewTitle}>Solo visualizzazione</h2><SharedDocumentPreview token={token}/></>
        : <SharedDocumentActions file={file} href={path} downloadHref={path + '?download=1'}/>}
    </SharedDocument>
    {preview && <p className={styles.printNotice}>Il documento è condiviso in sola visualizzazione.</p>}
  </>;
}
