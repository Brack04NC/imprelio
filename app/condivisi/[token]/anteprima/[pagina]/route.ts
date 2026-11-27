import { DocumentIntakeError } from '@/lib/document-intake-backend';
import { getAuthorizedPreviewFile, privateDocumentHeaders } from '@/lib/document-share-backend';
import { documentShareToken } from '@/lib/document-share';
import { DocumentPreviewError, renderDocumentSharePreview } from '@/lib/document-share-preview';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 45;

function failure(error: string, status: number) {
  return Response.json({ error }, { status, headers: privateDocumentHeaders });
}

export async function GET(request: Request, { params }: { params: Promise<{ token: string; pagina: string }> }) {
  const { token, pagina } = await params;
  const page = Number(pagina);
  if (!documentShareToken.test(token) || !/^[1-9]\d*$/.test(pagina) || !Number.isSafeInteger(page)) {
    return failure('Pagina non disponibile.', 404);
  }
  try {
    const deadline = AbortSignal.any([request.signal, AbortSignal.timeout(40_000)]);
    const file = await getAuthorizedPreviewFile(new Request(request, { signal: deadline }), token);
    if (!file) return failure('Pagina non disponibile.', 404);
    const signal = AbortSignal.any([deadline, AbortSignal.timeout(22_000)]);
    const result = await renderDocumentSharePreview(file, page, signal);
    return new Response(result.bytes, { headers: {
      ...privateDocumentHeaders,
      'Content-Type': 'image/jpeg',
      'Content-Length': String(result.bytes.byteLength),
      'Content-Disposition': `inline; filename="pagina-${page}.jpg"`,
      'X-Imprelio-Preview-Pages': String(result.pages),
    } });
  } catch (error) {
    if (error instanceof DocumentPreviewError) return failure(error.message, error.status);
    if (error instanceof DocumentIntakeError && error.status === 404) return failure('Pagina non disponibile.', 404);
    if (error instanceof DocumentIntakeError && error.status === 422) {
      return failure('Il file non è valido per la visualizzazione.', 422);
    }
    return failure('Visualizzazione temporaneamente non disponibile. Riprova.', 503);
  }
}
