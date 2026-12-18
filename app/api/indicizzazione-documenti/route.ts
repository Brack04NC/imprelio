import { documentIndexControl } from '@/lib/document-registry';
import { documentSession, readDocumentIndexStatus } from '@/lib/document-registry-backend';
import { documentApiError, documentJson, invalidDocumentRequest, readDocumentJson } from '@/lib/document-registry-http';

export async function GET(request: Request) {
  try {
    const { db, org } = await documentSession(new URL(request.url), true);
    return documentJson(await readDocumentIndexStatus(db, org));
  } catch (error) { return documentApiError(error); }
}

export async function POST(request: Request) {
  try {
    const parsed = documentIndexControl.safeParse(await readDocumentJson(request, 4096));
    if (!parsed.success) throw invalidDocumentRequest();
    const { db, org } = await documentSession(new URL(request.url), true);
    const { action } = parsed.data;
    const { error } = await db.rpc('imprelio_document_index_control', {
      org, action, document_id: action === 'retry' ? parsed.data.document_id : null,
    });
    if (error) throw error;
    return documentJson(await readDocumentIndexStatus(db, org));
  } catch (error) { return documentApiError(error); }
}
