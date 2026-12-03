import 'server-only';
import type { database } from './backend';
import type { AgendaRange } from './agenda';
import type { AgendaItem } from './domain';

export async function readAgenda(
  db: Awaited<ReturnType<typeof database>>,
  org: string,
  range: AgendaRange,
  filters: { incompleteSite?: string; intervention?: string } = {},
) {
  const items: AgendaItem[] = [];
  const pageSize = 500;
  const columns = 'id,site_id,kind,zone,due_date,time,notes,status,site:sites!inner(id,name,city)';
  let includeAttendanceFields = true;
  let includeResources = true;
  for (let offset = 0; ; offset += pageSize) {
    function page() {
      let query = db.from('interventions').select(columns + (includeAttendanceFields ? ',end_time,assignee_ids' : '')
        + (includeResources ? ',equipment_ids,vehicle_ids' : ''))
        .eq('organization_id', org).lte('due_date', range.to);
      if (range.from) query = query.gte('due_date', range.from);
      if (range.openOnly) query = query.neq('status', 'done');
      if (filters.intervention) query = query.eq('id', filters.intervention);
      if (filters.incompleteSite) query = query.eq('site_id', filters.incompleteSite)
        .or('time.is.null,end_time.is.null,assignee_ids.is.null,assignee_ids.eq.{}');
      return query.order('due_date').order('time', { nullsFirst: false }).order('id')
        .range(offset, offset + pageSize - 1).overrideTypes<AgendaItem[], { merge: false }>();
    }
    const missingColumns = (code?: string) => code === '42703' || code === 'PGRST204';
    let result = await page();
    if (offset === 0 && missingColumns(result.error?.code)) {
      includeResources = false;
      result = await page();
    }
    if (!filters.incompleteSite && offset === 0 && missingColumns(result.error?.code)) {
      includeAttendanceFields = false;
      result = await page();
    }
    if (result.error) throw result.error;
    items.push(...result.data);
    if (result.data.length < pageSize) return items;
  }
}
