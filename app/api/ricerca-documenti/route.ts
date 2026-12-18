import { documentSearchInput } from '@/lib/document-registry';
import { documentSession, searchDocumentRegistry } from '@/lib/document-registry-backend';
import { documentApiError, documentJson, invalidDocumentRequest, readDocumentJson } from '@/lib/document-registry-http';

export async function POST(request: Request) {
  try {
    const parsed = documentSearchInput.safeParse(await readDocumentJson(request, 4096));
    if (!parsed.success) throw invalidDocumentRequest();
    const { db, identity } = await documentSession(new URL(request.url));
    return documentJson(await searchDocumentRegistry(db, identity, parsed.data));
  } catch (error) { return documentApiError(error); }
}
