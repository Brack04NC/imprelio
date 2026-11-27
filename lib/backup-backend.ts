import 'server-only';

import type { database } from './backend';
import { backupOriginalSchema, type BackupSnapshot } from './backup';
import { readTrashEntries } from './trash-backend';

type Database = Awaited<ReturnType<typeof database>>;
type Rows = BackupSnapshot['datasets'][string];
type Table = { name: string; columns: string; order?: string; finalized?: boolean; legacy?: string; required?: boolean };
const pageSize = 300;

// Allowlist the fields so account data and future internal columns cannot enter the export.
const tables: Table[] = [
  { name: 'clients', columns: 'id,name,contact_name,email,phone,address,notes', legacy: 'id,name', required: true },
  { name: 'sites', columns: 'id,number,name,city,address,manager,status,client_id,region_code',
    legacy: 'id,number,name,city,address,manager,status,client_id', required: true },
  { name: 'interventions', columns: 'id,site_id,kind,zone,due_date,time,notes,status', required: true },
  { name: 'operation_records', columns: 'id,kind,site_id,title,status,record_date,fields,lines,archived,updated_at' },
  { name: 'vehicle_assignments', columns: 'id,vehicle_id,assignee_id,site_id,periods,updated_at', legacy: 'id,vehicle_id,assignee_id,periods,updated_at' },
  { name: 'vehicle_log_entries', columns: 'id,vehicle_id,kind,state,title,start_date,end_date,operator_id,site_id,location,notes,operator_name,site_name,updated_at' },
  { name: 'site_staff_assignments', columns: 'id,site_id,assignee_id,periods,created_at,updated_at' },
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
  { name: 'company_settings', columns: 'organization_id,legal_name,vat_number,tax_code,address,email,pec,phone,sdi_code,updated_at', order: 'organization_id' },
  { name: 'organization_branding', columns: 'organization_id,sidebar_name,sidebar_logo,updated_at', order: 'organization_id' },
];
const regionalTables = ['regional_catalog_sources', 'regional_catalogs', 'regional_catalog_entries', 'regional_pricing_beta'];

function errorCode(error: unknown) {
  return (error as { code?: string } | null)?.code;
}

async function readRows(db: Database, org: string, table: Table, columns: string) {
  const rows: Rows = [];
  const key = table.order ?? 'id';
  let after: string | undefined;
  for (;;) {
    const query = db.from(table.name).select(columns).eq('organization_id', org).order(key).limit(pageSize);
    if (table.finalized) query.not('uploaded_at', 'is', null);
    if (after) query.gt(key, after);
    const { data, error } = await query;
    if (error) throw error;
    const page = data as unknown as Rows;
    rows.push(...page);
    if (page.length < pageSize) return rows;
    const last = page.at(-1)?.[key];
    if (typeof last !== 'string' || last === after) throw new Error('Impossibile completare la lettura dei dati.');
    after = last;
  }
}

async function readTable(db: Database, org: string, table: Table) {
  const { name, columns, legacy } = table;
  try { return { name, rows: await readRows(db, org, table, columns) }; }
  catch (error) {
    const code = errorCode(error);
    if (!table.required && ['42P01', 'PGRST205'].includes(code ?? '')) return { name, rows: [], gap: { dataset: name } };
    if (!legacy || !['42703', 'PGRST204'].includes(code ?? '')) throw error;
    return { name, rows: await readRows(db, org, table, legacy),
      gap: { dataset: name, fields: columns.split(',').filter(column => !legacy.split(',').includes(column)) } };
  }
}

async function readRegionalTable(db: Database, org: string, name: string) {
  const rows: Rows = [];
  let after: string | undefined;
  for (;;) {
    const query = db.rpc('imprelio_backup_regional_rows', { org, dataset: name }).order('key').limit(pageSize);
    if (after) query.gt('key', after);
    const { data, error } = await query;
    if (error) {
      if (['42883', 'PGRST202'].includes(errorCode(error) ?? '')) return { name, rows: [], gap: { dataset: name } };
      throw error;
    }
    const page = data as { key: string; data: Rows[number] }[];
    rows.push(...page.map(row => row.data));
    if (page.length < pageSize) return { name, rows };
    const last = page.at(-1)?.key;
    if (typeof last !== 'string' || last === after) throw new Error('Impossibile completare la lettura del prezzario.');
    after = last;
  }
}

async function readTrash(db: Database, org: string) {
  const name = 'trash_summary';
  try { return { name, rows: await readTrashEntries(db, org) }; }
  catch (error) {
    if (['42883', 'PGRST202'].includes(errorCode(error) ?? '')) return { name, rows: [], gap: { dataset: name } };
    throw error;
  }
}

export async function readCloudBackup(db: Database, org: string): Promise<BackupSnapshot> {
  const partitions = await Promise.all([
    ...tables.map(table => readTable(db, org, table)),
    ...regionalTables.map(name => readRegionalTable(db, org, name)),
    readTrash(db, org),
  ]);
  const datasets = Object.fromEntries(partitions.map(part => [part.name, part.rows]));
  const sites = new Set(datasets.sites.map(site => site.id));
  // Older PDF metadata policies hide the document tombstone but leave its worksite visibility to the archive.
  datasets.estimate_pdf_files = datasets.estimate_pdf_files.filter(file => sites.has(file.site_id));
  datasets.document_imports = datasets.document_imports.filter(file => file.site_id === null || sites.has(file.site_id));
  const originals = backupOriginalSchema.array().parse([
    ...datasets.document_imports.map(file => ({ ...file, source: 'intake' })),
    ...datasets.estimate_pdf_files.map(file => ({ ...file, source: 'estimate-pdf', mime_type: 'application/pdf' })),
  ]);
  return { datasets, originals, unavailable: partitions.flatMap(part => part.gap ? [part.gap] : []) };
}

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
