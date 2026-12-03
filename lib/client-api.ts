import type { Action } from './domain';
import { parseScheduleBlock, ScheduleBlockError } from './schedule-block';
import { parseScheduleConflict, ScheduleConflictError } from './schedule-conflicts';

export async function requestWorkspace<T>(query: URLSearchParams, signal?: AbortSignal, action?: Action): Promise<T> {
  const response = await fetch('/api/gestionale?' + query.toString(), {
    cache: 'no-store', signal,
    ...(action ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(action) } : {}),
  });
  const result = await response.json().catch(() => null);
  if (response.status === 409 && result?.code === 'schedule_blocked') {
    const block = parseScheduleBlock(result.scheduleBlock);
    if (block) throw new ScheduleBlockError(block);
  }
  if (response.status === 409 && result?.code === 'schedule_confirmation_required') {
    const conflict = parseScheduleConflict(result.scheduleConflict);
    if (conflict) throw new ScheduleConflictError(conflict);
  }
  if (!response.ok || !result) throw new Error(result?.error || 'Connessione non disponibile. Riprova.');
  return result as T;
}
