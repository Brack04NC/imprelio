'use client';

import { useEffect, useRef, useState } from 'react';
import { warehouseKey, type WarehouseFilters, type WarehousePage } from '@/lib/warehouse';

export async function warehouseRequest<T>(org: string, input: object, signal: AbortSignal): Promise<T> {
  const response = await fetch('/api/magazzino?' + new URLSearchParams({ azienda: org }), { method: 'POST',
    cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input), signal });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Impossibile caricare il magazzino.');
  return result as T;
}

export function useWarehousePage(org: string, initial: WarehousePage | undefined, firstKey: string,
  filters: WarehouseFilters, revision: number) {
  const key = warehouseKey(filters);
  const body = JSON.stringify(filters);
  const [result, setResult] = useState<{ key: string; value: WarehousePage } | null>(null);
  const [error, setError] = useState<{ key: string; message: string; revision: number } | null>(null);
  const pristine = useRef(true);
  useEffect(() => {
    if (!initial || (pristine.current && key === firstKey && revision === 0)) return;
    pristine.current = false;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      warehouseRequest<WarehousePage>(org, { mode: 'page', filters: JSON.parse(body) }, controller.signal)
        .then(value => { if (!controller.signal.aborted) { setResult({ key, value }); setError(null); } })
        .catch(reason => { if (!controller.signal.aborted) setError({ key, revision, message: reason.message }); });
    }, filters.query ? 140 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [org, firstKey, key, initial, revision, body, filters.query]);
  return { page: result?.key === key ? result.value : key === firstKey && pristine.current ? initial : undefined,
    error: error?.key === key && error.revision === revision ? error.message : '' };
}
