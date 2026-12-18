import 'server-only';

import type { database } from './backend';
import { backupOriginalSchema, type BackupSnapshot } from './backup';
import { companySettingsColumns, companySettingsLegacyColumns } from './company-settings';
import { scaffoldRecordColumns } from './site-scaffolds';

type Database = Awaited<ReturnType<typeof database>>;
type Rows = BackupSnapshot['datasets'][string];
type Table = { name: string; columns: string; order?: string | string[]; finalized?: boolean; legacy?: string | string[]; required?: boolean; batchSize?: number };
const pageSize = 300;

// Allowlist the fields so account data and future internal columns cannot enter the export.
const tables: Table[] = [
  { name: 'clients', columns: 'id,name,contact_name,email,phone,address,notes', legacy: 'id,name', required: true },
  { name: 'sites', columns: 'id,number,name,city,address,manager,status,client_id,region_code',
    legacy: 'id,number,name,city,address,manager,status,client_id', required: true },
  { name: 'interventions', columns: 'id,site_id,kind,zone,due_date,time,notes,status,end_time,assignee_ids,equipment_ids,vehicle_ids',
    legacy: ['id,site_id,kind,zone,due_date,time,notes,status,end_time,assignee_ids', 'id,site_id,kind,zone,due_date,time,notes,status'], required: true },
  { name: 'operation_records', columns: 'id,kind,site_id,title,status,record_date,fields,lines,archived,updated_at' },
  { name: 'vehicle_assignments', columns: 'id,vehicle_id,assignee_id,site_id,periods,updated_at,booked_by',
    legacy: ['id,vehicle_id,assignee_id,site_id,periods,updated_at', 'id,vehicle_id,assignee_id,periods,updated_at'] },
  { name: 'vehicle_log_entries', columns: 'id,vehicle_id,kind,state,title,start_date,end_date,operator_id,site_id,location,notes,operator_name,site_name,updated_at' },
  { name: 'site_staff_assignments', columns: 'id,site_id,assignee_id,periods,created_at,updated_at' },
  { name: 'crew_memberships', columns: 'id,crew_id,person_id,start_date,end_date,updated_at' },
  { name: 'site_scaffold_records', columns: scaffoldRecordColumns },
  { name: 'programme_equipment_assignments', columns: 'id,site_id,assignee_id,article_id,work_date,quantity,created_at,updated_at,start_time,end_time,time_slots',
    legacy: ['id,site_id,assignee_id,article_id,work_date,quantity,created_at,updated_at,start_time,end_time',
      'id,site_id,assignee_id,article_id,work_date,quantity,created_at,updated_at'] },
  { name: 'attendance_entries', columns: 'id,person_id,work_date,kind,start_time,end_time,workplace,site_id,updated_at' },
  { name: 'worker_deadlines', columns: 'id,worker_id,category,title,completed_on,due_on,archived,updated_at' },
  { name: 'estimate_rates', columns: 'id,label,code,phrase,unit,kind,months,price' },
  { name: 'estimate_quotes', columns: 'id,site_id,title,source_name,lines,created_at,region_code,regional_catalog_id',
    legacy: 'id,site_id,title,source_name,lines,created_at' },
  { name: 'financial_accounts', columns: 'id,name,opening_date,opening_cents,updated_at' },
  { name: 'financial_entries', columns: 'id,account_id,site_id,record_date,description,direction,amount_cents,reference,voided,updated_at' },
  { name: 'estimate_pdf_files', columns: 'id,site_id,file_name,size_bytes,created_at,uploaded_at,document_extraction',
    legacy: 'id,site_id,file_name,size_bytes,created_at,uploaded_at', finalized: true },
  { name: 'document_imports', columns: 'id,kind,file_name,mime_type,size_bytes,site_id,created_at,uploaded_at,extraction', finalized: true },
  { name: 'document_registry',
    columns: 'id,source,source_id,kind,site_id,title,description,author,notes,tags,checksum,extractor_version,extracted,search_excluded,file_name,mime_type,size_bytes,page_count,archived,created_at,updated_at,uploaded_at,record_date,status',
    batchSize: 50 },
  { name: 'document_content', columns: 'document_id,page_number,native_text,ocr_text,truncated',
    order: ['document_id', 'page_number'], batchSize: 50 },
  { name: 'document_links', columns: 'document_id,target_type,target_id',
    order: ['document_id', 'target_type', 'target_id'] },
  { name: 'company_settings', columns: 'organization_id,' + companySettingsColumns,
    legacy: 'organization_id,' + companySettingsLegacyColumns, order: 'organization_id' },
  { name: 'organization_branding', columns: 'organization_id,sidebar_name,sidebar_logo,updated_at', order: 'organization_id' },
];
const regionalTables = ['regional_catalog_sources', 'regional_catalogs', 'regional_catalog_entries', 'regional_pricing_beta'];
const controlTables = ['site_period_budgets', 'person_hourly_costs', 'attendance_reviews'];

function* jsonArray(rows: readonly unknown[]) {
  yield '[';
  for (let index = 0; index < rows.length; index++) {
    if (index) yield ',';
    yield JSON.stringify(rows[index]);
  }
  yield ']';
}

function* backupJson(snapshot: BackupSnapshot) {
  yield '{"datasets":{';
  for (const [index, [name, rows]] of Object.entries(snapshot.datasets).entries()) {
    if (index) yield ',';
    yield JSON.stringify(name) + ':';
    yield* jsonArray(rows);
  }
  yield '},"originals":';
  yield* jsonArray(snapshot.originals);
  yield ',"unavailable":' + JSON.stringify(snapshot.unavailable) + '}';
}

export function streamBackupSnapshot(snapshot: BackupSnapshot) {
  const json = backupJson(snapshot);
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      let chunk = '';
      while (chunk.length < 64 * 1024) {
        const next = json.next();
        if (next.done) {
          if (chunk) controller.enqueue(encoder.encode(chunk));
          controller.close();
          return;
        }
        chunk += next.value;
      }
      controller.enqueue(encoder.encode(chunk));
    },
    cancel() { json.return(); },
  });
}

// The staged export consumes one database page at a time. Only original metadata, visible IDs
// and counts survive the current page, so a long OCR archive does not become a single blob.
function partitions(db: Database, org: string, unavailable: BackupSnapshot['unavailable'], signal: AbortSignal, check?: () => Promise<void>) {
  async function* dataset(table: Table) {
    const columnVariants = [table.columns, ...(typeof table.legacy === 'string' ? [table.legacy] : table.legacy ?? [])];
    let variant = 0;
    const keys = [table.order ?? 'id'].flat();
    const size = table.batchSize ?? pageSize;
    let after: string[] | undefined;
    for (;;) {
      signal.throwIfAborted();
      await check?.();
      const columns = columnVariants[variant];
      const query = db.from(table.name).select(columns).eq('organization_id', org).limit(size);
      for (const key of keys) query.order(key);
      if (table.finalized) query.not('uploaded_at', 'is', null);
      if (after && keys.length === 1) query.gt(keys[0], after[0]);
      else if (after) {
        const cursor = after;
        const alternatives = keys.map((key, index) => {
          const greater = `${key}.gt.${cursor[index]}`;
          const prefix = keys.slice(0, index).map((prior, part) => `${prior}.eq.${cursor[part]}`);
          return prefix.length ? `and(${[...prefix, greater].join(',')})` : greater;
        });
        query.or(alternatives.join(','));
      }
      const { data, error } = await query.abortSignal(signal);
      if (error) {
        if (!after && variant + 1 < columnVariants.length && ['42703', 'PGRST204'].includes(error.code)) {
          variant++;
          continue;
        }
        if (!after && !table.required && ['42P01', 'PGRST205'].includes(error.code)) {
          unavailable.push({ dataset: table.name });
          return;
        }
        throw error;
      }
      if (!after && variant) {
        unavailable.push({ dataset: table.name, fields: table.columns.split(',').filter(column => !columns.split(',').includes(column)) });
      }
      const page = data as unknown as Rows;
      yield* page;
      if (page.length < size) return;
      const row = page.at(-1);
      const last = keys.map(key => row?.[key]);
      if (last.some(value => !['string', 'number'].includes(typeof value))) {
        throw new Error('Impossibile completare la lettura dei dati.');
      }
      const next = last.map(String);
      if (next.some(value => !/^[a-zA-Z0-9_-]+$/.test(value))
        || after?.every((value, index) => value === next[index])) {
        throw new Error('Impossibile completare la lettura dei dati.');
      }
      after = next;
    }
  }
  async function* privateDataset(name: string, type: 'regional' | 'control') {
    let after: string | undefined;
    for (;;) {
      signal.throwIfAborted();
      await check?.();
      const query = type === 'regional'
        ? db.rpc('imprelio_backup_regional_rows', { org, dataset: name }).order('key').limit(pageSize)
        : db.rpc('imprelio_backup_control_rows', { org, dataset: name, after_key: after ?? null }).order('key');
      if (after && type === 'regional') query.gt('key', after);
      const { data, error } = await query.abortSignal(signal);
      if (error) {
        if (!after && ['42883', 'PGRST202'].includes(error.code)) { unavailable.push({ dataset: name }); return; }
        throw error;
      }
      const page = data as { key: string; data: Rows[number] }[];
      for (const row of page) yield row.data;
      if (page.length < pageSize) return;
      const last = page.at(-1)?.key;
      if (!last || last === after) throw new Error('Lettura incompleta dei dati di backup.');
      after = last;
    }
  }
  async function* trash() {
    for (let offset = 0; ; offset += pageSize) {
      signal.throwIfAborted();
      await check?.();
      const { data, error } = await db.rpc('imprelio_trash_list', { org })
        .order('deleted_at', { ascending: false }).order('kind').order('id').range(offset, offset + pageSize - 1).abortSignal(signal);
      if (error) {
        if (!offset && ['42883', 'PGRST202'].includes(error.code)) { unavailable.push({ dataset: 'trash_summary' }); return; }
        throw error;
      }
      const page = data as Rows;
      yield* page;
      if (page.length < pageSize) return;
    }
  }
  return [...tables.map(table => ({ name: table.name, rows: dataset(table) })),
    ...regionalTables.map(name => ({ name, rows: privateDataset(name, 'regional') })),
    ...controlTables.map(name => ({ name, rows: privateDataset(name, 'control') })),
    { name: 'trash_summary', rows: trash() }];
}

type Included = { sites: Set<unknown>; documents: Set<unknown>; originals: BackupSnapshot['originals'] };

function includeBackupRow(name: string, row: Rows[number], included: Included) {
  const { sites, documents, originals } = included;
  if (name === 'sites') sites.add(row.id);
  if (name === 'document_registry') documents.add(row.id);
  if (name === 'document_content' || name === 'document_links') return documents.has(row.document_id);
  if (name !== 'document_imports' && name !== 'estimate_pdf_files') return true;
  const pdf = name === 'estimate_pdf_files';
  if ((pdf || row.site_id !== null) && !sites.has(row.site_id)) return false;
  originals.push(backupOriginalSchema.parse(pdf ? { ...row, source: 'estimate-pdf', mime_type: 'application/pdf' }
    : { ...row, source: 'intake' }));
  return true;
}

export async function readCloudBackup(db: Database, org: string, signal: AbortSignal): Promise<BackupSnapshot> {
  const unavailable: BackupSnapshot['unavailable'] = [];
  const sets = await Promise.all(partitions(db, org, unavailable, signal).map(async ({ name, rows }) => {
    const collected: Rows = [];
    for await (const row of rows) collected.push(row);
    return { name, collected };
  }));
  const originals: BackupSnapshot['originals'] = [];
  const included = { sites: new Set(), documents: new Set(), originals };
  const datasets = Object.fromEntries(sets.map(({ name, collected }) => [name,
    collected.filter(row => includeBackupRow(name, row, included))]));
  const order = sets.map(set => set.name);
  unavailable.sort((a, b) => order.indexOf(a.dataset) - order.indexOf(b.dataset));
  originals.sort((a, b) => Number(a.source === 'estimate-pdf') - Number(b.source === 'estimate-pdf'));
  return { datasets, originals, unavailable };
}

export function cloudBackupContents(db: Database, org: string, signal: AbortSignal, check?: () => Promise<void>) {
  const originals: BackupSnapshot['originals'] = [];
  const unavailable: BackupSnapshot['unavailable'] = [];
  const counts: Record<string, number> = {};
  const included = { sites: new Set(), documents: new Set(), originals };
  async function* exportData() {
    const sets = partitions(db, org, unavailable, signal, check);
    yield '{';
    for (const [index, { name, rows }] of sets.entries()) {
      counts[name] = 0;
      yield (index ? ',' : '') + JSON.stringify(name) + ':[';
      for await (const row of rows) {
        if (!includeBackupRow(name, row, included)) continue;
        yield (counts[name]++ ? ',' : '') + JSON.stringify(row);
      }
      yield ']';
    }
    originals.sort((a, b) => Number(a.source === 'estimate-pdf') - Number(b.source === 'estimate-pdf'));
    yield '}';
  }
  return { data: exportData(), counts, originals, unavailable };
}
