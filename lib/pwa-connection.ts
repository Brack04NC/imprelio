// One live workspace per tab. Only a successful, scoped liveness check is reused.
// Every request for business data still authenticates on the server.
export function createConnectionCheck<T>(keep: (value: T) => boolean, now = Date.now) {
  let activeScope = '';
  let pending: { controller: AbortController; promise: Promise<T> } | undefined;
  let recent: { value: T; until: number } | undefined;
  function invalidate() {
    recent = undefined;
    pending?.controller.abort();
    pending = undefined;
  }
  function check(scope: string, load: (signal: AbortSignal) => Promise<T>, fresh = false) {
    if (activeScope !== scope) {
      invalidate();
      activeScope = scope;
    }
    if (pending) return pending.promise;
    if (!fresh && recent && now() < recent.until) return Promise.resolve(recent.value);
    recent = undefined;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const promise = Promise.resolve().then(() => load(controller.signal)).then(value => {
      controller.signal.throwIfAborted();
      if (keep(value)) recent = { value, until: now() + 30_000 };
      return value;
    }).finally(() => {
      clearTimeout(timer);
      if (pending?.controller === controller) pending = undefined;
    });
    pending = { controller, promise };
    return promise;
  }
  return { check, invalidate };
}

export type PwaHealth = { ok: boolean; coalesceChecks?: boolean; accountId?: string; role?: string };
export const pwaConnection = createConnectionCheck<PwaHealth>(health => Boolean(health.coalesceChecks));
