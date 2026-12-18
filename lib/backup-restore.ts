import { z } from 'zod';
import { backupOriginalPath, backupOriginalSchema } from './backup.ts';
import { clientSchema } from './client-directory.ts';
import { actionSchema } from './domain.ts';
import { documentMaxBytes } from './document-intake.ts';
import { readBackupZip, type BackupZipEntry } from './read-backup-zip.ts';

export const restoreDataLimits = { rowsPerGroup: 1000, requestBytes: 2 * 1024 ** 2 };
const maxManifestBytes = 16 * 1024 ** 2;
const maxDataBytes = 64 * 1024 ** 2;
const datasetsSchema = z.record(z.string(), z.array(z.record(z.string(), z.unknown())));
const manifestSchema = z.object({
  app: z.literal('Imprelio'), version: z.literal(1), exported_at: z.iso.datetime({ offset: true }),
  organization: z.object({ id: z.uuid(), name: z.string().min(1).max(140) }),
  source: z.enum(['demo', 'supabase']), datasets: z.record(z.string(), z.number().int().nonnegative()),
  unavailable: z.array(z.object({ dataset: z.string(), fields: z.array(z.string()).optional() })),
  originals: z.array(backupOriginalSchema.extend({ path: z.string() })), missing_originals: z.array(backupOriginalSchema),
});

async function jsonEntry(entries: Map<string, BackupZipEntry>, path: string, maximumBytes: number, signal?: AbortSignal): Promise<unknown> {
  const entry = entries.get(path);
  if (!entry || !await entry.verify(maximumBytes, signal)) throw new Error(`Il file ${path} è assente o danneggiato.`);
  try { return JSON.parse(await (await entry.read(maximumBytes)).text()); }
  catch { throw new Error(`Il file ${path} è illeggibile.`); }
}

export async function inspectWorkspaceBackup(file: Blob, signal?: AbortSignal) {
  const entries = await readBackupZip(file);
  const parsed = manifestSchema.safeParse(await jsonEntry(entries, 'manifesto.json', maxManifestBytes, signal));
  if (!parsed.success) throw new Error('Il manifesto non corrisponde a un backup Imprelio supportato.');
  const manifest = parsed.data;
  const data = await jsonEntry(entries, 'dati.json', maxDataBytes, signal);
  const datasets = datasetsSchema.safeParse(data);
  if (!datasets.success || Object.keys(datasets.data).length !== Object.keys(manifest.datasets).length
    || Object.entries(datasets.data).some(([name, rows]) => manifest.datasets[name] !== rows.length)) {
    throw new Error('Il contenuto dei dati non corrisponde al manifesto.');
  }
  await jsonEntry(entries, 'impostazioni.json', 128 * 1024, signal);

  const seen = new Set<string>();
  const damaged: string[] = [];
  const checksums = new Map((datasets.data.document_registry ?? []).flatMap(row => {
    if (typeof row.checksum !== 'string' || !/^[0-9a-f]{64}$/.test(row.checksum)
      || (row.source !== 'intake' && row.source !== 'estimate-pdf') || typeof row.source_id !== 'string') return [];
    return [[`${row.source}/${row.source_id}`, row.checksum] as const];
  }));
  for (const original of manifest.originals) {
    const path = backupOriginalPath(original);
    if (path !== original.path || seen.has(path)) throw new Error('Il manifesto contiene allegati duplicati o non validi.');
    seen.add(path);
    const archived = entries.get(path);
    try {
      if (!archived || archived.size !== original.size_bytes || !await archived.verify(documentMaxBytes, signal)) {
        damaged.push(original.file_name);
        continue;
      }
      const checksum = checksums.get(`${original.source}/${original.id}`);
      if (checksum) {
        const bytes = await (await archived.read(documentMaxBytes)).arrayBuffer();
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
        signal?.throwIfAborted();
        const hex = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
        if (hex !== checksum) damaged.push(original.file_name);
      }
    } catch { signal?.throwIfAborted(); damaged.push(original.file_name); }
  }
  if ([...entries.keys()].some(path => path.startsWith('allegati/') && !seen.has(path))) {
    throw new Error('Lo ZIP contiene allegati estranei al manifesto.');
  }
  return { manifest, datasets: datasets.data, damaged };
}

export type BackupInspection = Awaited<ReturnType<typeof inspectWorkspaceBackup>>;
export const restoreGroupNames = ['clients', 'sites', 'interventions'] as const;
export const backupDatasetLabels: Record<string, string> = {
  clients: 'Clienti', sites: 'Cantieri', interventions: 'Interventi', crew_memberships: 'Componenti delle squadre',
  site_staff_assignments: 'Personale assegnato', operation_records: 'Schede operative', attendance_entries: 'Presenze',
  document_imports: 'Archivio documenti', estimate_pdf_files: 'Computi PDF', estimate_quotes: 'Preventivi da PDF',
  document_registry: 'Metadati documentali', document_content: 'Pagine e trascrizioni', document_links: 'Collegamenti documentali',
  estimate_rates: 'Listino lavorazioni', financial_accounts: 'Conti', financial_entries: 'Movimenti contabili',
  vehicle_assignments: 'Assegnazioni veicoli', vehicle_log_entries: 'Registro veicoli', site_scaffold_records: 'Registro ponteggi',
  programme_equipment_assignments: 'Attrezzature in programma', worker_deadlines: 'Scadenze operai',
  company_settings: 'Anagrafica aziendale', organization_branding: 'Aspetto aziendale', trash_summary: 'Riepilogo cestino',
  regional_catalog_sources: 'Fonti prezzari', regional_catalogs: 'Edizioni prezzari', regional_catalog_entries: 'Voci dei prezzari',
  regional_pricing_beta: 'Preferenze prezzari regionali',
  site_period_budgets: 'Budget per cantiere e periodo', person_hourly_costs: 'Costi orari del personale',
  attendance_reviews: 'Conferme e scarti delle proposte presenze',
};

const [siteSchema, interventionSchema] = actionSchema.options;
// Old exports include sites created before the customer was mandatory. The database previews them as blocked.
const backupSiteSchema = z.object(siteSchema.shape);
// Existing archives can contain an assignee on a reminder with no complete time window.
const backupInterventionSchema = z.object(interventionSchema.shape).omit({ confirm_conflicts: true })
  .refine(job => !job.end_time || Boolean(job.time && job.time < job.end_time));
const id = z.uuid().toLowerCase();
const submissionSchema = z.strictObject({
  source_org: id, operation: z.enum(['preview', 'restore']),
  clients: z.array(clientSchema).max(restoreDataLimits.rowsPerGroup), sites: z.array(backupSiteSchema).max(restoreDataLimits.rowsPerGroup),
  interventions: z.array(backupInterventionSchema).max(restoreDataLimits.rowsPerGroup),
});

export type RestoreSubmission = z.infer<typeof submissionSchema>;

export function parseRestoreSubmission(raw: unknown) {
  const parsed = submissionSchema.safeParse(raw);
  if (!parsed.success) throw new Error('Il ripristino contiene dati o identificativi non validi.');
  const { sites, clients, interventions } = parsed.data;
  if (sites.some(site => site.new_client)) throw new Error('Il collegamento del cantiere deve usare l’identificativo del cliente.');
  for (const rows of [clients, sites, interventions]) {
    if (new Set(rows.map(row => row.id.toLowerCase())).size !== rows.length) throw new Error('Lo ZIP contiene identificativi duplicati.');
  }
  return parsed.data;
}

export function buildRestoreSubmission(inspection: BackupInspection, operation: RestoreSubmission['operation']) {
  const { datasets } = inspection;
  if (restoreGroupNames.some(name => (datasets[name]?.length ?? 0) > restoreDataLimits.rowsPerGroup)) {
    throw new Error('Il ripristino supporta fino a 1.000 voci per categoria. L’anteprima dello ZIP resta disponibile.');
  }
  const value = {
    source_org: inspection.manifest.organization.id, operation,
    clients: (datasets.clients ?? []).map(row => ({ contact_name: '', email: '', phone: '', address: '', notes: '', ...row })),
    sites: (datasets.sites ?? []).map(row => ({ client_id: null, ...row, action: 'site', new_client: '' })),
    interventions: (datasets.interventions ?? []).map(row => ({ ...row, action: 'job',
      time: typeof row.time === 'string' ? row.time.slice(0, 5) : null,
      end_time: typeof row.end_time === 'string' ? row.end_time.slice(0, 5) : null,
      assignee_ids: row.assignee_ids ?? [], equipment_ids: row.equipment_ids ?? [], vehicle_ids: row.vehicle_ids ?? [] })),
  };
  return parseRestoreSubmission(value);
}

export const restoreCounts = z.object({ ready: z.number().int().nonnegative(), duplicates: z.number().int().nonnegative(),
  blocked: z.number().int().nonnegative(), availability_blocked: z.number().int().nonnegative().optional(),
}).refine(count => (count.availability_blocked ?? 0) <= count.blocked);
export const restoreResultSchema = z.object({ clients: restoreCounts, sites: restoreCounts, interventions: restoreCounts });
export type RestoreResult = z.infer<typeof restoreResultSchema>;
