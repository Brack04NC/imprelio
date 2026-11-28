import 'server-only';
import type { database } from './backend';
import { formatDate, kindLabels, type Client, type Job } from './domain';
import { dashboardAgendaRange, dashboardRecords, emptyDashboardData, dashboardRecordKinds, type DashboardData } from './home-dashboard-data';
import type { DashboardWidgetKind, WidgetRequest } from './home-dashboard';
import { optionPageSize, type OptionPage } from './option-pages';
import type { OperationRecord, SiteOption } from './operation-types';

type Database = Awaited<ReturnType<typeof database>>;
type SiteRow = Omit<SiteOption, 'client'> & { clients: Pick<Client, 'name'> | null };
const siteColumns = 'id,name,city,client_id,clients(name)';

async function widgetSites(db: Database, org: string, target: string | null, limit: number) {
  let query = db.from('sites').select(siteColumns).eq('organization_id', org);
  if (target) query = query.eq('id', target);
  const { data, error } = await query.order('name').order('id').limit(limit).overrideTypes<SiteRow[], { merge: false }>();
  if (error) throw error;
  return data.map(({ clients, ...site }) => ({ ...site, client: clients?.name ?? '' }));
}

const jobColumns = 'id,site_id,kind,zone,due_date,time,status';
async function siteJobs(db: Database, org: string, site: string, limit: number) {
  const read = async (done: boolean) => {
    let query = db.from('interventions').select(jobColumns).eq('organization_id', org).eq('site_id', site);
    query = done ? query.eq('status', 'done') : query.neq('status', 'done');
    const { data, error } = await query.order('due_date', { ascending: !done }).order('time', { ascending: !done, nullsFirst: done })
      .order('id', { ascending: !done }).limit(limit);
    if (error) throw error;
    return data as Omit<Job, 'notes'>[];
  };
  const [open, done] = await Promise.all([read(false), read(true)]);
  return [...open, ...done].slice(0, limit).map(job => ({ ...job, notes: '' }));
}

export async function readWidgetPreview(db: Database, org: string, today: string, widget: WidgetRequest): Promise<DashboardData> {
  const { kind, target, limit } = widget;
  if (kind === 'calendar') {
    const { data, error } = await db.rpc('imprelio_dashboard_calendar', { org, start_day: today, selected: target });
    if (error) throw error;
    const preview = data as Pick<DashboardData, 'calendar' | 'dayCounts'>;
    const seen = new Map<string, number>();
    const calendar = preview.calendar?.filter(item => {
      const count = seen.get(item.due_date) ?? 0;
      seen.set(item.due_date, count + 1);
      return count < limit;
    }) ?? null;
    return { ...emptyDashboardData, calendar, dayCounts: preview.dayCounts };
  }
  if (kind === 'sites' || kind === 'site-interventions') {
    const sites = await widgetSites(db, org, target, kind === 'sites' ? limit : 1);
    if (kind === 'sites') return { ...emptyDashboardData, sites };
    const jobs = sites[0] ? await siteJobs(db, org, sites[0].id, limit) : [];
    return { ...emptyDashboardData, sites, jobs };
  }
  if (kind === 'clients') {
    let query = db.from('clients').select('id,name').eq('organization_id', org);
    if (target) query = query.eq('id', target);
    const { data, error } = await query.order('name').order('id').limit(limit);
    if (error) throw error;
    return { ...emptyDashboardData, clients: data as Client[] };
  }
  const { data, error } = await db.rpc('imprelio_dashboard_operations', {
    org, widget_kind: kind, selected: target, row_limit: limit,
  });
  if (error) throw error;
  const preview = data as { records: OperationRecord[]; sites: SiteOption[]; balances: Record<string, string> };
  const balances = new Map(Object.entries(preview.balances).map(([id, value]) => [id, BigInt(value)]));
  return { ...emptyDashboardData, sites: preview.sites, records: dashboardRecords(preview.records, today, balances) };
}

// Called only by the open editor. Each option contains just an identifier and its displayed label.
export async function widgetOptions(db: Database, org: string, today: string, kind: DashboardWidgetKind, offset: number): Promise<OptionPage> {
  const last = offset + optionPageSize - 1;
  let batch: OptionPage['options'];
  if (kind === 'calendar') {
    const { from, to } = dashboardAgendaRange(today);
    const { data, error } = await db.from('interventions').select('id,kind,zone,due_date,time,site:sites!inner(name)')
      .eq('organization_id', org).gte('due_date', from).lte('due_date', to)
      .order('due_date').order('time', { nullsFirst: false }).order('id').range(offset, last)
      .overrideTypes<(Pick<Job, 'id' | 'kind' | 'zone' | 'due_date' | 'time'> & { site: { name: string } })[], { merge: false }>();
    if (error) throw error;
    batch = data.map(item => ({ value: item.id, label: [kindLabels[item.kind], item.zone, item.site.name,
      formatDate(item.due_date, { weekday: 'short', day: 'numeric', month: 'short' }), item.time?.slice(0,5)].filter(Boolean).join(' · ') }));
  } else if (kind === 'clients' || kind === 'sites' || kind === 'site-interventions') {
    const sites = kind !== 'clients';
    const { data, error } = await db.from(sites ? 'sites' : 'clients').select(sites ? 'id,name,city' : 'id,name')
      .eq('organization_id', org).order('name').order('id').range(offset, last)
      .overrideTypes<(Client & { city?: string })[], { merge: false }>();
    if (error) throw error;
    batch = data.map(row => ({ value: row.id, label: [row.name, row.city].filter(Boolean).join(' · ') }));
  } else {
    let query = db.from('operation_records').select('id,title,updated_at').eq('organization_id', org)
      .eq('archived', false).in('kind', dashboardRecordKinds[kind]);
    if (kind === 'fleet') query = query.eq('fields->>category', 'vehicles');
    const { data, error } = await query.order('updated_at', { ascending: false }).order('title').order('id').range(offset, last);
    if (error) throw error;
    batch = data.map(row => ({ value: row.id, label: row.title, updated: row.updated_at }));
  }
  return { options: batch, next: batch.length === optionPageSize ? last + 1 : null };
}
