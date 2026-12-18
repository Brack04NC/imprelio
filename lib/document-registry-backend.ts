import 'server-only';

import { z } from 'zod';
import { database, session } from './backend';
import { canPreviewDocument } from './document-intake';
import { kindLabels, type Identity } from './domain';
import { canAccessSection } from './organization-roles';
import { DocumentRegistryError, invalidDocumentRequest } from './document-registry-http';
import { draftFrom, extractionOf, metadataSuggestions } from './document-registry-prefill';
import {
  documentContent, documentDetail, documentIdentifier, documentIndexStatus,
  documentRegistryEntry, documentSearchInput, documentSearchPage, documentSearchResponseBytes, documentTargetType,
  type DocumentSearchInput, type DocumentTarget, type DocumentTargetType, type RegistryDocument,
} from './document-registry';

type Database = Awaited<ReturnType<typeof database>>;
const registryColumns = 'id,organization_id,source,source_id,kind,site_id,file_name,mime_type,size_bytes,page_count,' +
  'uploaded_by,uploaded_at,created_at,updated_at,record_date,archived,base_title,title,description,author,notes,tags,' +
  'structured,extracted,status,operational_status,processing_error,search_excluded,checksum,extractor_version';
const contentColumns = 'page_number,native_text,ocr_text,truncated';
const targetLimit = 30;
const linkPageSize = 100;

function documentNotFound() {
  return new DocumentRegistryError(404, 'not_found', 'Documento non disponibile.');
}

export async function documentSession(url: URL, admin = false) {
  const org = documentIdentifier.safeParse(url.searchParams.get('azienda'));
  if (!org.success) throw invalidDocumentRequest();
  const { db, identity, signedIn } = await session(org.data);
  if (!signedIn) throw new DocumentRegistryError(401, 'unauthenticated', 'Accedi per continuare.');
  if (!identity || identity.org.id !== org.data || (admin && identity.org.role !== 'admin')) {
    throw new DocumentRegistryError(403, 'forbidden', 'Azienda o operazione non accessibile.');
  }
  if (!db) throw new DocumentRegistryError(503, 'unavailable', 'L’indice documentale richiede il collegamento al database.');
  return { db, identity, org: org.data };
}

function workspaceUrl(identity: Identity, section: string, path: string, params: Record<string, string> = {}) {
  if (!canAccessSection(identity.org.role, section)) return null;
  return path + '?' + new URLSearchParams({ ...params, azienda: identity.org.id });
}

function linkedHref(identity: Identity, type: DocumentTargetType, id: string, kind?: string, date?: string) {
  switch (type) {
    case 'client': return workspaceUrl(identity, 'clienti', '/clienti', { cliente: id });
    case 'site': return workspaceUrl(identity, 'cantieri', '/cantieri/' + id);
    case 'intervention': return workspaceUrl(identity, 'agenda', '/agenda', { intervento: id, ...(date ? { data: date } : {}) });
    case 'operation': {
      const section = kind === 'estimate' ? 'computi-metrici' : 'amministrazione';
      return workspaceUrl(identity, section, '/gestione/' + section, { scheda: id, ...(kind ? { tipo: kind } : {}) });
    }
  }
}

export async function searchDocumentRegistry(db: Database, identity: Identity, input: DocumentSearchInput) {
  const { term, filters, page } = documentSearchInput.parse(input);
  const { data, error } = await db.rpc('imprelio_search_documents', { org: identity.org.id, term, filters, page });
  if (error) throw error;
  const result = documentSearchPage.parse(data);
  for (const match of result.results) {
    if (match.source === 'client' || match.source === 'site' || match.source === 'intervention') {
      match.href = linkedHref(identity, match.source, match.source_id);
    }
  }
  if (new TextEncoder().encode(JSON.stringify(result)).byteLength > documentSearchResponseBytes) {
    throw new DocumentRegistryError(503, 'page_too_large', 'Riduci i risultati con un filtro di ricerca.');
  }
  return result;
}

export async function readRegistryEntry(db: Database, org: string, id: string): Promise<RegistryDocument> {
  const { data, error } = await db.from('document_registry').select(registryColumns)
    .eq('organization_id', org).eq('id', id).maybeSingle();
  if (error) throw error;
  if (!data) throw documentNotFound();
  return documentRegistryEntry.parse(data);
}

async function canEdit(db: Database, org: string, id: string) {
  const { data, error } = await db.rpc('imprelio_document_can_edit', { org, document_id: id });
  if (error) throw error;
  return data === true;
}

type NamedTarget = {
  id: string; name?: string; title?: string; zone?: string; kind?: string; due_date?: string;
};

function literalLike(term: string) {
  return term.replace(/[\\%_*]/g, match => match === '*' ? '' : '\\' + match);
}

async function readTargets(db: Database, identity: Identity, type: DocumentTargetType, needle: string, ids?: string[]) {
  if (ids?.length === 0) return [];
  const org = identity.org.id;
  const tables = {
    client: { table: 'clients', columns: 'id,name', field: 'name', idField: 'id' },
    site: { table: 'sites', columns: 'id,name', field: 'name', idField: 'id' },
    intervention: { table: 'interventions', columns: 'id,zone,kind,due_date', field: 'zone', idField: 'id' },
    operation: { table: 'document_registry', columns: 'id:source_id,title:base_title,kind', field: 'base_title', idField: 'source_id' },
  } as const;
  const { table, columns, field, idField } = tables[type];
  let query = db.from(table).select(columns).eq('organization_id', org);
  if (type === 'operation') {
    query = query.eq('source', 'operation');
    if (!ids) query = query.eq('search_excluded', false);
  }
  if (ids) query = query.in(idField, ids);
  if (needle) {
    const literal = literalLike(needle);
    if (literal) query = query.ilike(field, '%' + literal + '%');
  }
  const { data, error } = await query.order(field).order(idField).limit(ids?.length ?? targetLimit)
    .overrideTypes<NamedTarget[], { merge: false }>();
  if (error) throw error;
  return data.map(({ id, name, title, zone, kind, due_date }): DocumentTarget => ({
    id, type, title: title ?? name ?? [kindLabels[kind as keyof typeof kindLabels] ?? 'Intervento', zone, due_date].filter(Boolean).join(' · '),
    href: linkedHref(identity, type, id, kind, due_date),
  }));
}

const linkRows = z.array(z.object({ target_type: documentTargetType, target_id: documentIdentifier }));
async function readLinks(db: Database, identity: Identity, documentId: string) {
  const links: DocumentTarget[] = [];
  for (let offset = 0; ; offset += linkPageSize) {
    const { data, error } = await db.from('document_links').select('target_type,target_id')
      .eq('organization_id', identity.org.id).eq('document_id', documentId)
      .order('target_type').order('target_id').range(offset, offset + linkPageSize - 1);
    if (error) throw error;
    const page = linkRows.parse(data);
    const targets = await Promise.all(documentTargetType.options.map(type =>
      readTargets(db, identity, type, '', page.filter(row => row.target_type === type).map(row => row.target_id))));
    links.push(...targets.flat());
    if (page.length < linkPageSize) break;
  }
  return links.map(({ id, type, title, href }) => ({ target_type: type, target_id: id, title, href }));
}

export async function listDocumentTargets(db: Database, identity: Identity, type: DocumentTargetType, term: string) {
  return readTargets(db, identity, type, term);
}

function documentOriginalHref(original: RegistryDocument, download: boolean) {
  if (!(original.source === 'intake' || original.source === 'estimate-pdf') || !original.uploaded_at) return null;
  if (!download && !canPreviewDocument(original.mime_type ?? '')) return null;
  return '/api/archivio-documenti?' + new URLSearchParams({
    azienda: original.organization_id, id: original.source_id, source: original.source, ...(download ? { download: '1' } : {}),
  });
}

async function suggestDocumentLinks(db: Database, identity: Identity, document: RegistryDocument,
  links: { target_type: DocumentTargetType; target_id: string }[]) {
  const { fields } = extractionOf(document);
  const parties = [...new Set([fields?.issuer?.trim(), fields?.recipient?.trim()].filter(
    (name): name is string => Boolean(name && name.length <= 140 && !name.includes('\0')),
  ))];
  const matches = await Promise.all(parties.map(async name => {
    const literal = literalLike(name);
    if (!literal) return null;
    const { data, error } = await db.from('clients').select('id,name')
      .eq('organization_id', identity.org.id).ilike('name', literal).limit(2)
      .overrideTypes<{ id: string; name: string }[], { merge: false }>();
    if (error) throw error;
    const row = data.find(client => client.name.toLocaleLowerCase('it') === name.toLocaleLowerCase('it'));
    return row && { id: row.id, type: 'client' as const, title: row.name, href: linkedHref(identity, 'client', row.id) };
  }));
  const suggested: DocumentTarget[] = matches.filter((item): item is DocumentTarget & { type: 'client' } => Boolean(item));
  if (document.site_id) suggested.push(...await readTargets(db, identity, 'site', '', [document.site_id]));
  const seen = new Set(links.map(link => link.target_type + ':' + link.target_id));
  return suggested.filter(target => {
    const key = target.type + ':' + target.id;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export async function readOperationDocumentDraft(db: Database, identity: Identity, documentId: string) {
  try {
    const document = await readRegistryEntry(db, identity.org.id, documentId);
    const draft = draftFrom(document);
    if (!draft || !await canEdit(db, identity.org.id, documentId)) return undefined;
    const links = await readLinks(db, identity, documentId);
    return links.some(link => link.target_type === 'operation') ? undefined : draft;
  } catch (error) {
    if (error instanceof DocumentRegistryError && error.status === 404) return undefined;
    throw error;
  }
}

export async function readDocumentDetail(db: Database, identity: Identity, id: string, page: number) {
  const org = identity.org.id;
  const document = await readRegistryEntry(db, org, id);
  const [content, links, editable] = await Promise.all([
    db.from('document_content').select(contentColumns).eq('organization_id', org).eq('document_id', id).eq('page_number', page).maybeSingle(),
    readLinks(db, identity, id),
    canEdit(db, org, id),
  ]);
  if (content.error) throw content.error;
  const draft = editable && !links.some(link => link.target_type === 'operation') ? draftFrom(document) : undefined;
  const suggestedLinks = editable && !document.search_excluded ? await suggestDocumentLinks(db, identity, document, links) : [];
  return documentDetail.parse({
    document, content: documentContent.nullable().parse(content.data), links, editable,
    original_url: documentOriginalHref(document, false),
    download_url: documentOriginalHref(document, true),
    source_url: document.source === 'operation' ? linkedHref(identity, 'operation', document.source_id, document.kind) :
      document.source === 'estimate-quote' ? workspaceUrl(identity, 'preventivi-computo', '/gestione/preventivi-computo', { preventivo: document.source_id }) : null,
    draft_url: draft ? workspaceUrl(identity, 'amministrazione', '/gestione/amministrazione', { documento: draft.documentId, tipo: draft.kind }) : null,
    suggested_links: suggestedLinks,
    suggestions: metadataSuggestions(document),
  });
}

export async function readDocumentIndexStatus(db: Database, org: string) {
  const { data, error } = await db.rpc('imprelio_document_index_status', { org });
  if (error) throw error;
  return documentIndexStatus.parse(data);
}
