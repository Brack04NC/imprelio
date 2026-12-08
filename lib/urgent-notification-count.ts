import type { database } from './backend';
import { isUrgentNotificationDate, vehicleNotificationDeadlines, type UrgentNotificationCount } from './notifications.ts';

type Database = Awaited<ReturnType<typeof database>>;
const pageSize = 500;

// JSON fields can contain legacy values such as an empty string or February 30.
// Fetch only candidate dates, then apply the same date validation as the feed.
async function countOperationDates(db: Database, org: string, today: string, kind: 'invoice' | 'order' | 'article') {
  const fields = kind === 'article' ? vehicleNotificationDeadlines.map(entry => entry.field)
    : [kind === 'invoice' ? 'due_date' : 'expected_date'];
  const columns = fields.map(field => `${field}:fields->>${field}`).join(',');
  const due = fields.map(field => `and(fields->>${field}.gte.0001-01-01,fields->>${field}.lte.${today})`).join(',');
  let count = 0;
  for (let offset = 0; ; offset += pageSize) {
    const query = db.from('operation_records').select(columns)
      .eq('organization_id', org).eq('archived', false).eq('kind', kind).or(due);
    if (kind === 'article') query.eq('fields->>category', 'vehicles');
    if (kind === 'invoice') query.eq('status', 'open');
    if (kind === 'order') query.in('status', ['sent', 'confirmed']);
    const { data, error } = await query.order('id').range(offset, offset + pageSize - 1)
      .overrideTypes<Record<string, string | null>[], { merge: false }>();
    if (error) throw error;
    for (const row of data) {
      for (const field of fields) if (isUrgentNotificationDate(row[field], today)) count++;
    }
    if (data.length < pageSize) return count;
  }
}

export async function readUrgentNotificationCount(db: Database, org: string, today: string): Promise<UrgentNotificationCount> {
  const head = { count: 'exact', head: true } as const;
  function exact(result: { count: number | null; error: unknown }) {
    if (result.error || result.count === null) throw new Error('Conteggio non disponibile');
    return result.count;
  }
  const results = await Promise.allSettled([
    db.from('interventions').select('id,sites!inner(id)', head).eq('organization_id', org)
      .neq('status', 'done').gte('due_date', '0001-01-01').lte('due_date', today).then(exact),
    db.from('worker_deadlines').select('id,worker:operation_records!inner(kind,archived)', head)
      .eq('organization_id', org).eq('archived', false).eq('worker.kind', 'worker').eq('worker.archived', false)
      .gte('due_on', '0001-01-01').lte('due_on', today).then(exact),
    db.from('site_scaffold_records').select('id', head).eq('organization_id', org)
      .is('removed_at', null).is('dismantled_on', null)
      .gte('rental_end_on', '0001-01-01').lte('rental_end_on', today).then(exact),
    ...(['invoice', 'order', 'article'] as const).map(kind => countOperationDates(db, org, today, kind)),
  ]);
  return { count: results.reduce((sum, entry) => sum + (entry.status === 'fulfilled' ? entry.value : 0), 0),
    partial: results.some(entry => entry.status === 'rejected') };
}
