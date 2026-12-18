import 'server-only';

import { createHash } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { documentMaxBytes } from './document-intake';
import { documentExtractorVersion, indexingWorkCount, openIndexDocument, summarizeIndexedDocument } from './document-index-extraction';
import { DocumentIndexInputError } from './document-index-formats';

const storageBuckets = z.enum(['document-originals', 'estimate-source-pdfs']);
const extractionBudgetMs = 42_000;
const databaseTimeoutMs = 7_000;
const maximumJobsPerInvocation = 4;
const maximumSampleLength = 36_000;
const samplePagesPerEdge = 3;

const claimSchema = z.object({
  id: z.uuid(),
  organization_id: z.uuid(),
  document_id: z.uuid(),
  lease_token: z.uuid(),
  attempts: z.number().int().nonnegative(),
  next_page: z.number().int().positive(),
  bucket: storageBuckets,
  object_key: z.string().regex(/^[\da-f-]{36}\/[\da-f-]{36}\.[a-z0-9]{1,6}$/),
  file_name: z.string().min(1).max(250),
  mime_type: z.string().max(150),
  size_bytes: z.number().int().min(1).max(documentMaxBytes),
});
type Claim = z.infer<typeof claimSchema>;

const beginSchema = z.object({ duplicate: z.boolean(), next_page: z.number().int().positive() });

type WorkerCredentials = { url: string; key: string };
export function documentIndexCredentials(): WorkerCredentials | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  return url && key ? { url, key } : null;
}

function indexDatabase({ url, key }: WorkerCredentials) {
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: (input, init) => {
      const timeout = AbortSignal.timeout(databaseTimeoutMs);
      return fetch(input, { ...init, cache: 'no-store', signal: init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout });
    } },
  });
}
type Database = ReturnType<typeof indexDatabase>;

class MissingOriginal extends Error {}

async function readOriginal(db: Database, claim: Claim, signal: AbortSignal) {
  if (!claim.object_key.startsWith(claim.organization_id.toLowerCase() + '/')) throw new Error('Invalid original reference');
  const { data, error } = await db.storage.from(claim.bucket).download(claim.object_key, {}, {
    signal, cache: 'no-store',
  }).asStream();
  if (error || !data) {
    const status = (error as { statusCode?: string | number; status?: string | number } | null);
    if (Number(status?.statusCode ?? status?.status) === 404) throw new MissingOriginal();
    throw new Error('Original read failed');
  }
  const reader = data.getReader();
  const original = Buffer.allocUnsafe(claim.size_bytes);
  let length = 0;
  try {
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      if (length + value.byteLength > original.length) throw new DocumentIndexInputError('invalid_format');
      original.set(value, length);
      length += value.byteLength;
    }
  } finally { await reader.cancel().catch(() => {}); }
  if (original.length !== length) throw new DocumentIndexInputError('invalid_format');
  return original;
}

async function indexedSample(db: Database, claim: Claim) {
  const select = () => db.from('document_content').select('page_number,native_text,ocr_text')
    .eq('organization_id', claim.organization_id).eq('document_id', claim.document_id);
  const [first, last, limit] = await Promise.all([
    select().order('page_number').limit(samplePagesPerEdge),
    select().order('page_number', { ascending: false }).limit(samplePagesPerEdge),
    db.from('document_content').select('page_number').eq('organization_id', claim.organization_id)
      .eq('document_id', claim.document_id).eq('truncated', true).limit(1),
  ]);
  if (first.error || last.error || limit.error) throw first.error ?? last.error ?? limit.error;
  const sortedLast = (last.data ?? []).reverse();
  function sample(rows: typeof first.data) {
    return (rows ?? []).map(row => [row.native_text, row.ocr_text].filter(Boolean).join('\n')).join('\n');
  }
  // Keep the first paragraphs and the final totals even on very long documents.
  const text = sample(first.data).slice(0, maximumSampleLength / 2) + '\n' +
    sample(sortedLast).slice(-maximumSampleLength / 2);
  return { text, truncated: Boolean(limit.data?.length) };
}

async function processClaim(db: Database, claim: Claim, until: number) {
  const lease = { job_id: claim.id, token: claim.lease_token };
  const working = AbortSignal.timeout(Math.max(1, until - Date.now()));
  let document: Awaited<ReturnType<typeof openIndexDocument>> | undefined;
  let sha256: string | null = null;
  let next = claim.next_page;
  async function rpc(name: string, args: Record<string, unknown> = {}) {
    const { error, data } = await db.rpc(name, { ...lease, ...args });
    if (error) throw error;
    return data;
  }
  async function finish(code: string | null, retryable: boolean, extracted = {}) {
    await rpc('imprelio_document_finish', { sha256, version: documentExtractorVersion, page_count: document?.pageCount ?? null,
      extracted, error_code: code, retryable });
  }
  async function pause() {
    await rpc('imprelio_document_yield');
    return 'paused' as const;
  }
  try {
    const bytes = await readOriginal(db, claim, working);
    sha256 = createHash('sha256').update(bytes).digest('hex');
    const begin = beginSchema.parse(await rpc('imprelio_document_duplicate', { sha256, version: documentExtractorVersion }));
    if (begin.duplicate) return 'deduplicated' as const;
    next = begin.next_page;
    document = await openIndexDocument(bytes, claim.file_name, claim.mime_type, working);
    const pageCount = indexingWorkCount(document);
    while (next <= pageCount) {
      if (Date.now() + 2000 > until) return await pause();
      const result = await document.readPage(next, working);
      await rpc('imprelio_document_checkpoint', { page_number: next,
        native_text: result.nativeText, ocr_text: result.ocrText, truncated: result.truncated });
      next++;
    }
    const sample = await indexedSample(db, claim);
    const incomplete = document.limited || sample.truncated || document.pageCount > pageCount || document.structured?.partial;
    const empty = !sample.text.trim() && document.pageCount <= 2;
    const extracted = summarizeIndexedDocument(document, claim.file_name, sample.text);
    await finish(incomplete ? 'extraction_limit' : empty ? 'empty_content' : null, false, extracted);
    return incomplete || empty ? 'review' as const : 'completed' as const;
  } catch (error) {
    if ((error as { code?: string } | null)?.code === '42501') return 'paused' as const;
    if (working.aborted && next > claim.next_page) return await pause();
    const permanent = error instanceof DocumentIndexInputError || error instanceof MissingOriginal;
    await finish(error instanceof DocumentIndexInputError ? error.code : error instanceof MissingOriginal ? 'original_missing' : 'temporary_failure',
      !permanent);
    return permanent ? 'review' as const : 'retry' as const;
  } finally { if (document) await document.close(); }
}

export async function dispatchDocumentIndex(credentials: WorkerCredentials) {
  const db = indexDatabase(credentials);
  const until = Date.now() + extractionBudgetMs;
  const totals = { completed: 0, deduplicated: 0, review: 0, paused: 0, retry: 0 };
  for (let invocation = 0; invocation < maximumJobsPerInvocation && until - Date.now() >= 9000; invocation++) {
    const { error, data } = await db.rpc('imprelio_document_claim');
    if (error) throw error;
    if (!data) break;
    const state = await processClaim(db, claimSchema.parse(data), until);
    totals[state]++;
    if (state === 'paused') break;
  }
  return totals;
}
