// Private, process-local cache. The calling route always verifies the share and the storage
// object's current ETag before it can use a key. Cold instances start empty.
export function createPreviewCache<T>(limit: number, ttlMs: number, sizeOf: (value: T) => number) {
  const entries = new Map<string, { value: T; expires: number; bytes: number }>();
  const pending = new Map<string, Promise<T>>();
  let total = 0;
  function drop(key: string) {
    const entry = entries.get(key);
    if (entry) { total -= entry.bytes; entries.delete(key); }
  }
  return async function cached(key: string | null, read: () => Promise<T>) {
    if (!key) return read();
    const now = Date.now();
    for (const [id, entry] of entries) if (entry.expires <= now) drop(id);
    const hit = entries.get(key);
    if (hit) {
      entries.delete(key);
      entries.set(key, hit);
      return hit.value;
    }
    const loading = pending.get(key);
    if (loading) return loading;
    const result = read().then(value => {
      const bytes = sizeOf(value);
      if (bytes <= limit) {
        for (const id of entries.keys()) {
          if (total + bytes <= limit) break;
          drop(id);
        }
        entries.set(key, { bytes, value, expires: Date.now() + ttlMs });
        total += bytes;
      }
      return value;
    }).finally(() => pending.delete(key));
    pending.set(key, result);
    return result;
  };
}
