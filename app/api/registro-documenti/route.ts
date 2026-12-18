import { z } from 'zod';
import { documentDraftKind, documentIdentifier, documentMetadataInput, documentTargetType } from '@/lib/document-registry';
import { documentSession, listDocumentTargets, readDocumentDetail } from '@/lib/document-registry-backend';
import { documentApiError, documentJson, invalidDocumentRequest, readDocumentJson } from '@/lib/document-registry-http';
import { validateOperation } from '@/lib/operations';

const pageNumber = z.coerce.number().int().min(1).max(1000);
const targetSearch = z.string().trim().max(120).refine(value => !value.includes('\0'));
const mutation = z.discriminatedUnion('action', [
  documentMetadataInput.extend({ action: z.literal('metadata') }),
  z.strictObject({ action: z.enum(['link', 'unlink']), target_type: documentTargetType, target_id: documentIdentifier }),
  z.strictObject({ action: z.literal('create-draft'), operation: z.unknown() }),
]);

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const { db, identity } = await documentSession(url);
    if (url.searchParams.get('view') === 'targets') {
      const type = documentTargetType.safeParse(url.searchParams.get('type'));
      const needle = targetSearch.safeParse(url.searchParams.get('q') ?? '');
      if (!type.success || !needle.success) throw invalidDocumentRequest();
      return documentJson({ targets: await listDocumentTargets(db, identity, type.data, needle.data) });
    }
    const id = documentIdentifier.safeParse(url.searchParams.get('id'));
    const page = pageNumber.safeParse(url.searchParams.get('page') ?? 1);
    if (!id.success || !page.success) throw invalidDocumentRequest();
    return documentJson(await readDocumentDetail(db, identity, id.data, page.data));
  } catch (error) { return documentApiError(error); }
}

export async function POST(request: Request) {
  try {
    const url = new URL(request.url);
    const document = documentIdentifier.safeParse(url.searchParams.get('id'));
    const parsed = mutation.safeParse(await readDocumentJson(request));
    if (!document.success || !parsed.success) throw invalidDocumentRequest();
    const { db, org } = await documentSession(url);
    const operation = parsed.data;
    const key = { org, document_id: document.data };
    if (operation.action === 'create-draft') {
      let payload;
      try { payload = validateOperation(operation.operation); } catch { throw invalidDocumentRequest(); }
      if (payload.action !== 'save' || payload.status !== 'draft' || payload.expected_updated_at ||
        !documentDraftKind.safeParse(payload.kind).success) throw invalidDocumentRequest();
      const { data: record, error } = await db.rpc('imprelio_create_document_draft', { ...key, payload });
      if (error) throw error;
      return documentJson({ ok: true, record });
    }
    if (operation.action === 'metadata') {
      const { action: _action, ...metadata } = operation;
      if (Object.keys(metadata).length === 0) throw invalidDocumentRequest();
      const { error } = await db.rpc('imprelio_document_update', { ...key, metadata });
      if (error) throw error;
    } else {
      const { error } = await db.rpc('imprelio_document_link', {
        ...key, target_type: operation.target_type, target_id: operation.target_id, remove: operation.action === 'unlink',
      });
      if (error) throw error;
    }
    return documentJson({ ok: true });
  } catch (error) { return documentApiError(error); }
}
