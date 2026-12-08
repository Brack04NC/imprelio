import 'server-only';

import { z } from 'zod';
import { readAttendance, readAttendancePeople } from './attendance-backend';
import { buildAttendanceReport } from './attendance-report';
import { attendanceKindLabels, type AttendanceKind } from './attendance';
import type { database } from './backend';
import { buildBusinessReport, parseReportFilters } from './business-reports';
import { readBusinessReportData } from './business-reports-backend';
import { companySettingsColumns, companySettingsLegacyColumns, emptyCompanySettings } from './company-settings';
import { documentExtractionSchema } from './document-intake';
import { kindLabels, plusDays, romeDate, type Identity, type JobKind } from './domain';
import { quoteLineSchema } from './estimate-pricing';
import { readDashboard } from './home-dashboard-backend';
import { readNotificationPreview } from './notifications-backend';
import { offlineProgrammeDays, offlineProgrammeRows } from './offline-program';
import { formatStockQuantity, getWarehouseAvailability, isBelowMinimum, isStockArticle, stockMinimum } from './operation-resources';
import { areas, operationKinds, type OperationKind, type OperationRecord } from './operation-types';
import { operationDefinition } from './operations';
import { readOperations, operationSites } from './operations-backend';
import { canAccessSection, hasLegacyWorkspaceAccess } from './organization-roles';
import { hasPlatformAccess, readPlatformCompany, readPlatformDirectory } from './platform-overview-backend';
import { readRegionalCatalogSettings } from './regional-catalog-settings-backend';
import { trashKinds, trashLabels, type TrashKind } from './trash';
import { romeTime } from './vehicle-periods';
import { weeklyProgramData, weeklyProgramSelection, type WeeklyProgramData } from './weekly-program';

type Database = Awaited<ReturnType<typeof database>>;
type RawRow = Record<string, unknown>;
type Page = { rows: OfflineRow[]; nextCursor: string | null };
type FileRef = { source: 'intake' | 'estimate-pdf'; id: string };
type Scope = 'admin' | 'platform' | 'regional' | 'programme';
type Context = { db: Database; identity: Identity; org: string; cursor: string | null };
type Table = {
  name: string; columns: string; key?: string; size?: number;
  kinds?: readonly OperationKind[]; finalized?: boolean;
};

export type OfflineDataset = { key: string; section: string; label: string };
export type OfflineRow = RawRow & { id: string; title: string; file?: FileRef };

const pageSize = 100;
const pageBytes = 1_500_000;
const uuid = z.uuid();
const rpcRows = z.array(z.record(z.string(), z.unknown()));
const operations = 'id,kind,site_id,title,status,record_date,fields,lines,archived,updated_at';

function str(value: unknown, fallback = '') {
  return typeof value === 'string' && value.trim() ? value : fallback;
}

function plain(value: unknown): RawRow {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as RawRow : {};
}

function selectFields(value: unknown, keys: readonly string[]) {
  const object = plain(value);
  return Object.fromEntries(keys.filter(key => Object.hasOwn(object, key)).map(key => [key, object[key]]));
}

function titled(data: RawRow, id: unknown, title: unknown, fallback = 'Scheda'): OfflineRow {
  if (typeof id !== 'string' || !id) throw new Error('Identificativo offline non valido.');
  return { ...data, id, title: str(title, fallback) };
}

async function tableProjection(context: Context, table: Table, project: (row: RawRow) => OfflineRow) {
  const { db, org, cursor } = context;
  const primary = table.key ?? 'id';
  const limit = table.size ?? pageSize;
  const query = db.from(table.name).select(table.columns).eq('organization_id', org).order(primary).limit(limit);
  if (cursor !== null) query.gt(primary, cursor);
  if (table.kinds) query.in('kind', table.kinds);
  if (table.finalized) query.not('uploaded_at', 'is', null);
  const { data, error } = await query.overrideTypes<RawRow[], { merge: false }>();
  if (error) throw error;
  const rows: OfflineRow[] = [];
  let bytes = 0;
  let lastKey: unknown;
  for (const row of data) {
    const output = project(row);
    bytes += Buffer.byteLength(JSON.stringify(output));
    if (bytes > pageBytes && rows.length) break;
    rows.push(output);
    lastKey = row[primary];
  }
  const more = data.length === limit || rows.length < data.length;
  if (more && (typeof lastKey !== 'string' || lastKey === cursor)) throw new Error('Pagina offline non valida.');
  return { rows, nextCursor: more ? lastKey as string : null };
}

type Projection = OfflineDataset & { scope?: Scope; read: (context: Context) => Promise<Page> };

function tab(key: string, section: string, label: string, table: Table, project: (row: RawRow) => OfflineRow, scope?: Scope): Projection {
  return { key, section, label, scope, read: context => tableProjection(context, table, project) };
}

function view(key: string, section: string, label: string, read: Projection['read'], scope?: Scope): Projection {
  return { key, section, label, scope, read };
}

function finiteRows(items: OfflineRow[]): Page {
  return { rows: items, nextCursor: null };
}

function offsetFrom(cursor: string | null, initial = 0) {
  if (cursor === null) return initial;
  if (!/^\d{1,9}$/.test(cursor)) throw new Error('Pagina offline non valida.');
  return Number(cursor);
}

function windowRows(rows: OfflineRow[], cursor: string | null): Page {
  const offset = offsetFrom(cursor);
  const end = offset + pageSize;
  return { rows: rows.slice(offset, end), nextCursor: rows.length > end ? String(end) : null };
}

function operationRow(row: RawRow) {
  if (typeof row.kind !== 'string' || !operationKinds.includes(row.kind as OperationKind)) throw new Error('Tipo di scheda non valido.');
  const definition = operationDefinition(row.kind as OperationKind);
  const fields = definition.fields.map(field => field.key);
  if (row.kind === 'article') fields.push('maintenance_from', 'maintenance_to');
  const lines = Array.isArray(row.lines)
    ? row.lines.map(line => selectFields(line, definition.lineFields?.map(field => field.key) ?? [])) : [];
  return titled({ ...row, fields: selectFields(row.fields, fields), lines }, row.id, row.title, definition.singular);
}

function operationTab(key: string, section: keyof typeof areas, label: string, kinds: readonly OperationKind[]) {
  return tab(key, section, label, { name: 'operation_records', columns: operations, kinds, size: 30 }, operationRow);
}

function pdf({ sites: _site, document_extraction, ...row }: RawRow) {
  const extraction = documentExtractionSchema.safeParse(document_extraction);
  return titled({ ...row, kind: 'estimate', mime_type: 'application/pdf', extraction: extraction.success ? extraction.data : null,
    file: { source: 'estimate-pdf', id: row.id } }, row.id, row.file_name);
}

function imported({ extraction, ...row }: RawRow) {
  const result = documentExtractionSchema.safeParse(extraction);
  return titled({ ...row, extraction: result.success ? result.data : null, file: { source: 'intake', id: row.id } },
    row.id, result.success ? result.data.fields.title || row.file_name : row.file_name);
}

async function estimateQuoteLines({ db, org, cursor }: Context): Promise<Page> {
  const [quoteId = '', lineIndex] = cursor?.split(':') ?? [];
  const parsedId = quoteId ? uuid.safeParse(quoteId) : null;
  if (parsedId && !parsedId.success || lineIndex !== undefined && !/^\d{1,3}$/.test(lineIndex)) {
    throw new Error('Pagina offline non valida.');
  }
  const query = db.from('estimate_quotes').select('id,lines').eq('organization_id', org).order('id').limit(1);
  if (quoteId) lineIndex === undefined ? query.gt('id', quoteId) : query.gte('id', quoteId);
  const { data, error } = await query.overrideTypes<{ id: string; lines: unknown[] }[], { merge: false }>();
  if (error) throw error;
  const quote = data[0];
  if (!quote) return finiteRows([]);
  const start = quote.id === quoteId ? Number(lineIndex ?? 0) : 0;
  const end = start + 50;
  const rows = quote.lines.slice(start, end).map((raw, index) => {
    const line = quoteLineSchema.parse(raw);
    const { regionalReference, ...values } = line;
    const line_number = start + index + 1;
    return titled({ ...values, quote_id: quote.id, line_number,
      regionalReference: regionalReference ? selectFields(regionalReference, ['edition_id', 'edition', 'code', 'price', 'region_code']) : null,
    }, quote.id + ':' + line_number, line.title, 'Voce ' + line_number);
  });
  return { rows, nextCursor: quote.lines.length > end ? quote.id + ':' + end : quote.id };
}

function notificationItem(item: unknown, id?: string, recorded_at?: string) {
  const display = selectFields(item, ['id', 'category', 'priority', 'title', 'detail', 'status', 'date', 'past']);
  return titled({ ...display, ...(recorded_at && { recorded_at }) }, id ?? display.id, display.title);
}

async function currentNotifications({ db, org, cursor }: Context) {
  const feed = await readNotificationPreview(db, org, romeDate());
  if (feed.unavailable.length) throw new Error('Notifiche incomplete.');
  return windowRows(feed.items.map(item => notificationItem(item)), cursor);
}

async function historyNotifications({ db, org, cursor }: Context) {
  const query = db.from('notification_history').select('key,item,recorded_at').eq('organization_id', org)
    .order('key').limit(pageSize);
  if (cursor !== null) query.gt('key', cursor);
  const { data, error } = await query;
  if (error) throw error;
  return {
    rows: data.map(({ key, item, recorded_at }) => notificationItem(item, key, recorded_at)),
    nextCursor: data.length === pageSize ? String(data.at(-1)?.key) : null,
  };
}

async function trash({ db, org, cursor }: Context): Promise<Page> {
  const query = db.rpc('imprelio_trash_list', { org }).select('id,kind,label,deleted_at')
    .order('kind').order('id').limit(pageSize);
  if (cursor !== null) {
    const [kind, id] = cursor.split(':');
    if (!trashKinds.includes(kind as TrashKind) || !uuid.safeParse(id).success) throw new Error('Pagina offline non valida.');
    query.or(`kind.gt.${kind},and(kind.eq.${kind},id.gt.${id})`);
  }
  const { data, error } = await query;
  if (error) throw error;
  const rows = rpcRows.parse(data);
  const last = rows.at(-1);
  return {
    rows: rows.map(row => titled({ ...row, entity_id: row.id,
      kind: trashLabels[row.kind as TrashKind]?.name ?? row.kind }, row.kind + ':' + row.id, row.label)),
    nextCursor: rows.length === pageSize && last ? last.kind + ':' + last.id : null,
  };
}

async function platformCompanies({ db, cursor }: Context): Promise<Page> {
  const page = offsetFrom(cursor, 1);
  if (page < 1) throw new Error('Pagina offline non valida.');
  const directory = await readPlatformDirectory(db, '', page);
  if (directory.page !== page) return finiteRows([]);
  const details = await Promise.all(directory.companies.map(company => readPlatformCompany(db, company.id)));
  return {
    rows: directory.companies.map((company, index) => {
      const detail = details[index];
      return titled({ ...company, ...(detail && {
        members: detail.members, pending_invitations: detail.pending_invitations, counts: detail.counts,
      }) }, company.id, company.name);
    }),
    nextCursor: directory.page * directory.page_size < directory.total ? String(page + 1) : null,
  };
}

async function regionalSettings({ db, org, cursor }: Context) {
  const { sources, catalogs, enabled, available } = await readRegionalCatalogSettings(db, org);
  return windowRows([
    titled({ enabled, available }, 'regional-settings', 'Prezzario regionale'),
    ...sources.map(source => titled(selectFields(source, ['region_code', 'updated_at', 'last_checked_at', 'last_checked_matches']),
      'source:' + source.region_code, 'Fonte regionale ' + source.region_code)),
    ...catalogs.map(catalog => titled(selectFields(catalog, ['region_code', 'title', 'edition', 'decision', 'valid_from', 'valid_to', 'imported_at', 'published_at', 'entries_count']),
      catalog.id, catalog.title)),
  ], cursor);
}

export async function readOfflineRegionalRevision(db: Database, org: string) {
  const { data, error } = await db.rpc('imprelio_offline_regional_revision', { org });
  if (error && ['PGRST202', '42883'].includes(error.code)) return 'disabled';
  if (error) throw error;
  return z.string().parse(data);
}

export async function readRegionalManifest(db: Database, org: string) {
  const { data, error } = await db.rpc('imprelio_offline_regional_manifest', { org });
  if (error) throw error;
  return z.array(z.object({ id: uuid, version: z.string().regex(/^[0-9a-f]{32}$/) })).nullable().parse(data);
}

export async function readRegionalBlock(db: Database, org: string, edition: string, version: string, cursor: string | null) {
  const { data, error } = await db.rpc('imprelio_offline_regional_block', {
    org, edition_id: edition, edition_version: version, after_id: cursor,
  });
  if (error) throw error;
  return z.object({ rows: rpcRows, nextCursor: uuid.nullable() }).parse(data);
}

async function regionalRows({ db, org, cursor }: Context, entries: boolean): Promise<Page> {
  const { data, error } = await db.rpc(entries ? 'imprelio_offline_regional_entries' : 'imprelio_offline_regional_catalogs', {
    org, after_id: cursor === null ? null : uuid.parse(cursor),
  });
  if (error) throw error;
  const rows = rpcRows.parse(data).map(row => titled(row, row.id, entries ? row.code : row.title));
  const limit = entries ? 50 : 100;
  return { rows, nextCursor: rows.length === limit ? rows[limit - 1].id : null };
}

async function dashboard({ db, org }: Context) {
  const today = romeDate();
  const { calendar, sites, clients, records } = await readDashboard(db, org, today);
  return finiteRows([titled({
    date: today, sites: sites?.length ?? null, clients: clients?.length ?? null, jobs: calendar?.length ?? null,
    activeSites: sites && await db.from('sites').select('id', { head: true, count: 'exact' })
      .eq('organization_id', org).eq('status', 'active').then(({ count, error }) => {
        if (error) throw error;
        return count;
      }),
    estimates: records?.filter(record => record.kind === 'estimate').length ?? null,
    employees: records?.filter(record => record.kind === 'employee').length ?? null,
    crews: records?.filter(record => record.kind === 'crew').length ?? null,
    lowStock: records?.filter(record => record.availability?.low).length ?? null,
  }, 'dashboard', 'Riepilogo operativo')]);
}

function centsAsString<T extends Record<string, unknown>>(record: T) {
  return Object.fromEntries(Object.entries(record).map(([key, value]) => typeof value === 'bigint'
    ? [key + '_cents', value.toString()] : [key, value]));
}

async function report(context: Context, balance: boolean) {
  const today = romeDate();
  const filters = parseReportFilters({}, today);
  const data = await readBusinessReportData(context.db, context.org, filters, today, { preview: false, activity: !balance });
  const result = buildBusinessReport(data, filters, today, romeTime());
  return windowRows(balance ? [
    titled({ ...centsAsString(result.summary), ...filters }, 'balance', 'Bilancio del mese'),
    ...result.sites.map(site => titled(centsAsString(site), site.id || 'unassigned', site.name, 'Senza cantiere')),
  ] : [
    titled({ ...result.activity, ...filters, activityTrend: result.activityTrend.points }, 'statistics', 'Statistiche del mese'),
  ], context.cursor);
}

async function attendanceStatistics({ db, org, cursor }: Context) {
  const filters = parseReportFilters({}, romeDate());
  const [entries, people, sites] = await Promise.all([
    readAttendance(db, org, filters.from, filters.to), readAttendancePeople(db, org), operationSites(db, org),
  ]);
  const result = buildAttendanceReport({ entries, people }, filters, sites);
  return windowRows([
    titled({ ...result.summary, ...filters, absences: result.absences }, 'attendance-summary', 'Presenze del mese'),
    ...result.people.map(person => titled({ ...person, person_id: person.id }, person.id, person.name)),
    ...result.places.map(place => titled(place, place.key, place.label)),
  ], cursor);
}

async function stock({ db, org, cursor }: Context) {
  const records = await readOperations(db, org, 'magazzino');
  const quantities = getWarehouseAvailability(records, romeDate());
  return windowRows(records.filter(isStockArticle).map(article => {
    const available = quantities.get(article.id) ?? 0n;
    return titled({
      article_id: article.id, stock_available: formatStockQuantity(available), stock_min: formatStockQuantity(stockMinimum(article)),
      unit: article.fields.unit, stock_below_min: isBelowMinimum(article, available), archived: article.archived,
    }, article.id, article.title);
  }), cursor);
}

async function offlineProgramme({ db, org, cursor }: Context): Promise<Page> {
  const now = romeDate();
  const [start, offset, extra] = cursor?.split(':') ?? [];
  if (cursor && (!start || !offset || extra !== undefined || ![now, plusDays(now, -1)].includes(start))) {
    throw new Error('Pagina del Programma offline non valida.');
  }
  const from = offsetFrom(offset ?? null);
  const today = start ?? now;
  const days = offlineProgrammeDays(today).map(date => ({ date, week: weeklyProgramSelection(date, today).weekStart }));
  const weeks = [...new Set(days.map(({ week }) => week))];
  const results = await Promise.all(weeks.map(async week => ({
    week, result: await db.rpc('imprelio_programme_week_v3', { org, week_start: week, site_filter: null }),
  })));
  const byWeek = new Map<string, WeeklyProgramData>();
  for (const { week, result } of results) {
    if (result.error && ['PGRST202', '42883'].includes(result.error.code)) return finiteRows([]);
    if (result.error) throw result.error;
    byWeek.set(week, weeklyProgramData(result.data, week));
  }
  const assignments = days.flatMap(({ date, week }) => offlineProgrammeRows(byWeek.get(week)!, date));
  const rows = assignments.slice(from, from + 30);
  const ids = [...new Set(rows.map(row => row.site_id))];
  const addresses = new Map<string, string>();
  if (ids.length) {
    const { data, error } = await db.from('sites').select('id,address').eq('organization_id', org)
      .in('id', ids);
    if (error) throw error;
    for (const site of data) addresses.set(site.id, site.address);
  }
  return { rows: rows.map(row => ({ ...row, address: addresses.get(row.site_id) })),
    nextCursor: from + rows.length < assignments.length ? today + ':' + (from + rows.length) : null };
}

const projections: Projection[] = [
  view('dashboard', 'dashboard', 'Riepilogo operativo', dashboard),
  tab('sites', 'cantieri', 'Cantieri', { name: 'sites', columns: 'id,number,name,city,address,manager,status,client_id,region_code' },
    ({ number, ...row }) => titled({ ...row, code: 'CAN-' + String(number).padStart(3, '0') }, row.id, row.name)),
  tab('site_staff_assignments', 'cantieri', 'Assegnazioni del personale', {
    name: 'site_staff_assignments', columns: 'id,site_id,assignee_id,periods,updated_at',
  }, row => titled(row, row.id, null, 'Assegnazione al cantiere')),
  tab('interventions', 'agenda', 'Calendario e interventi', {
    name: 'interventions', columns: 'id,site_id,kind,zone,due_date,time,notes,status',
  }, row => titled(row, row.id, [kindLabels[row.kind as JobKind], row.zone].filter(Boolean).join(' · '), 'Intervento')),
  view('programme_turns', 'programma', 'Programma di oggi e domani', offlineProgramme, 'programme'),
  view('notifications', 'notifiche', 'Notifiche', currentNotifications),
  view('notification_history', 'notifiche', 'Cronologia notifiche', historyNotifications),
  tab('organization_members', 'accessi', 'Utenti', {
    name: 'organization_members', columns: 'user_id,email,role,active,profile_alias,profile_icon', key: 'user_id',
  }, row => titled(row, row.user_id, str(row.profile_alias, str(row.email))), 'admin'),
  tab('invitations', 'accessi', 'Inviti in attesa', { name: 'invitations', columns: 'email,created_at', key: 'email' },
    row => titled(row, row.email, row.email), 'admin'),
  view('platform_companies', 'accessi', 'Aziende e utenti', platformCompanies, 'platform'),
  tab('clients', 'clienti', 'Clienti', { name: 'clients', columns: 'id,name,contact_name,email,phone,address,notes' },
    row => titled(row, row.id, row.name)),
  operationTab('articles', 'magazzino', 'Articoli e veicoli', ['article']),
  operationTab('movements', 'magazzino', 'Movimenti di magazzino', ['movement']),
  view('stock_summary', 'magazzino', 'Disponibilità e scorte', stock),
  tab('vehicle_assignments', 'magazzino', 'Assegnazioni veicoli', {
    name: 'vehicle_assignments', columns: 'id,vehicle_id,assignee_id,site_id,periods,updated_at',
  }, row => titled(row, row.id, null, 'Assegnazione del veicolo')),
  tab('vehicle_log_entries', 'magazzino', 'Storico e interventi sui veicoli', {
    name: 'vehicle_log_entries', columns: 'id,vehicle_id,kind,state,title,start_date,end_date,operator_id,operator_name,site_id,site_name,location,notes,updated_at',
  }, row => titled(row, row.id, row.title, 'Registro veicolo')),
  operationTab('people', 'personale', 'Dipendenti, operai e squadre', areas.personale.kinds),
  tab('worker_deadlines', 'personale', 'Scadenze degli operai', {
    name: 'worker_deadlines', columns: 'id,worker_id,category,title,completed_on,due_on,archived,updated_at',
  }, row => titled(row, row.id, row.title, 'Scadenza')),
  tab('attendance_entries', 'presenze', 'Calendario presenze e resoconti', {
    name: 'attendance_entries', columns: 'id,person_id,work_date,kind,start_time,end_time,workplace,site_id,updated_at',
  }, row => titled(row, row.id, attendanceKindLabels[row.kind as AttendanceKind], 'Presenza')),
  operationTab('business_documents', 'amministrazione', 'Fatture, ordini e DDT', areas.amministrazione.kinds),
  tab('document_imports', 'archivio-documenti', 'Documenti importati', {
    name: 'document_imports', columns: 'id,kind,file_name,mime_type,size_bytes,site_id,created_at,uploaded_at,extraction', finalized: true, size: 15,
  }, imported),
  operationTab('estimates', 'computi-metrici', 'Schede dei computi', areas['computi-metrici'].kinds),
  tab('estimate_pdf_files', 'computi-metrici', 'PDF originali', { name: 'estimate_pdf_files',
    columns: 'id,file_name,size_bytes,site_id,created_at,uploaded_at,document_extraction,sites!inner(id)', finalized: true, size: 15,
  }, pdf),
  tab('estimate_quotes', 'preventivi-computo', 'Preventivi salvati', {
    name: 'estimate_quotes', columns: 'id,site_id,title,source_name,created_at,region_code,regional_catalog_id',
  }, row => titled(row, row.id, row.title)),
  view('estimate_quote_lines', 'preventivi-computo', 'Voci dei preventivi', estimateQuoteLines),
  tab('estimate_rates', 'preventivi-computo', 'Listino aziendale', { name: 'estimate_rates', columns: 'id,label,code,phrase,unit,kind,months,price' },
    row => titled(row, row.id, row.label)),
  view('regional_catalogs', 'preventivi-computo', 'Edizioni dei prezzari regionali', context => regionalRows(context, false), 'regional'),
  view('regional_catalog_entries', 'preventivi-computo', 'Voci dei prezzari regionali', context => regionalRows(context, true), 'regional'),
  view('statistics', 'statistiche', 'Statistiche del mese', context => report(context, false)),
  view('attendance_statistics', 'statistiche', 'Rendimento del personale', attendanceStatistics),
  view('business_balance', 'bilanci', 'Bilancio del mese', context => report(context, true)),
  tab('financial_accounts', 'bilanci', 'Conti', { name: 'financial_accounts', columns: 'id,name,opening_date,opening_cents,updated_at' },
    row => titled(row, row.id, row.name)),
  tab('financial_entries', 'bilanci', 'Movimenti dei conti', {
    name: 'financial_entries', columns: 'id,account_id,site_id,record_date,description,direction,amount_cents,reference,voided,updated_at',
  }, row => titled(row, row.id, row.description)),
  view('trash', 'cestino', 'Elementi eliminati', trash),
  view('company_settings', 'impostazioni', 'Anagrafica aziendale', async ({ db, org, identity }) => {
    const read = (columns: string) => db.from('company_settings').select(columns).eq('organization_id', org)
      .maybeSingle().overrideTypes<RawRow, { merge: false }>();
    let result = await read(companySettingsColumns);
    if (result.error && ['42703', 'PGRST204'].includes(result.error.code)) result = await read(companySettingsLegacyColumns);
    if (result.error) throw result.error;
    return finiteRows([titled(result.data ?? emptyCompanySettings(identity.org.name), org, identity.org.name)]);
  }, 'admin'),
  view('organization_branding', 'impostazioni', 'Aspetto aziendale', async ({ org, identity }) => {
    const branding = identity.org.branding;
    return branding ? finiteRows([titled({ sidebar_name: branding.sidebar_name, updated_at: branding.updated_at }, org, identity.org.name)])
      : finiteRows([]);
  }, 'admin'),
  view('regional_catalog_settings', 'impostazioni', 'Impostazioni prezzario regionale', regionalSettings, 'admin'),
];

async function allowed(db: Database, identity: Identity, scope?: Scope) {
  if (identity.demo) return false;
  if (scope === 'admin') return identity.org.role === 'admin';
  if (scope === 'platform') return hasPlatformAccess(db);
  if (scope === 'regional') return (await readOfflineRegionalRevision(db, identity.org.id)) !== 'disabled';
  if (scope === 'programme') return canAccessSection(identity.org.role, 'programma');
  return true;
}

export async function listOfflineDatasets(db: Database, identity: Identity, permissions?: { platform: boolean; regional: boolean }): Promise<OfflineDataset[]> {
  if (identity.demo) return [];
  const fullWorkspace = hasLegacyWorkspaceAccess(identity.org.role);
  const platform = fullWorkspace && (permissions?.platform ?? await allowed(db, identity, 'platform'));
  const regional = fullWorkspace && (permissions?.regional ?? await allowed(db, identity, 'regional'));
  const permitted = { admin: identity.org.role === 'admin', platform, regional, programme: canAccessSection(identity.org.role, 'programma') };
  return projections
    .filter(({ scope }) => scope === 'programme' ? permitted.programme : fullWorkspace && (!scope || permitted[scope]))
    .map(({ key, section, label }) => ({ key, section, label }));
}

// The caller must validate the active session and exact organization on every page.
// Use its authenticated client here so database RLS remains the authority for visible records.
export async function readOfflineDataset(db: Database, identity: Identity, datasetKey: string, cursor: string | null): Promise<Page | null> {
  const projection = projections.find(({ key }) => key === datasetKey);
  if (!hasLegacyWorkspaceAccess(identity.org.role) && projection?.scope !== 'programme') return null;
  if (!projection || !await allowed(db, identity, projection.scope)) return null;
  return projection.read({ db, identity, org: identity.org.id, cursor });
}
