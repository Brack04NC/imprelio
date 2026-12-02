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
  for (let offset = 0; ; offset += pageSize) {
    function page(withAttendanceFields: boolean) {
      let query = db.from('interventions').select(columns + (withAttendanceFields ? ',end_time,assignee_ids' : ''))
        .eq('organization_id', org).lte('due_date', range.to);
      if (range.from) query = query.gte('due_date', range.from);
      if (range.openOnly) query = query.neq('status', 'done');
      if (filters.intervention) query = query.eq('id', filters.intervention);
      if (filters.incompleteSite) query = query.eq('site_id', filters.incompleteSite)
        .or('time.is.null,end_time.is.null,assignee_ids.is.null,assignee_ids.eq.{}');
      return query.order('due_date').order('time', { nullsFirst: false }).order('id')
        .range(offset, offset + pageSize - 1).overrideTypes<AgendaItem[], { merge: false }>();
    }
    let result = await page(includeAttendanceFields);
    if (!filters.incompleteSite && offset === 0 && ['42703', 'PGRST204'].includes(result.error?.code ?? '')) {
      includeAttendanceFields = false;
      result = await page(false);
    }
    if (result.error) throw result.error;
    items.push(...result.data);
    if (result.data.length < pageSize) return items;
  }
}
