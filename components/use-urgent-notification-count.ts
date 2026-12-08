'use client';

import { useEffect, useState } from 'react';
import { romeDate, type Identity } from '@/lib/domain';
import { urgentChangesEvent } from '@/lib/notification-changes';
import type { NotificationFeed, UrgentNotificationCount } from '@/lib/notifications';

type Snapshot = { scope: string; day: string; at: number; value: UrgentNotificationCount | null };
const freshness = 60_000;
// Keep only the most recently viewed workspace in memory between client-side navigations.
let cached: Snapshot | null = null;

async function readCount(organization: string, demo: boolean, day: string, signal: AbortSignal): Promise<UrgentNotificationCount> {
  if (demo) {
    const { readDemoUrgentCount } = await import('@/lib/notifications-demo');
    return readDemoUrgentCount(day, organization);
  }
  const query = new URLSearchParams({ azienda: organization });
  const response = await fetch('/api/notifiche?' + query, { signal, cache: 'no-store' });
  if (!response.ok) throw new Error('Conteggio non disponibile.');
  const result = await response.json();
  if (!Number.isSafeInteger(result?.count) || result.count < 0 || typeof result.partial !== 'boolean') {
    throw new Error('Conteggio non valido.');
  }
  return { count: result.count, partial: result.partial };
}

export function useUrgentNotificationCount(identity: Identity, feed: NotificationFeed | null) {
  const { demo, org } = identity;
  const scope = JSON.stringify([demo, identity.email, org.id, org.role]);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);

  useEffect(() => {
    let active = true;
    let request: AbortController | null = null;
    let scheduled: number;
    if (feed) {
      const value = {
        count: feed.items.filter(item => item.priority === 'urgent').length,
        partial: feed.unavailable.some(category => category !== 'estimates'),
      };
      cached = { scope, day: romeDate(), at: Date.now(), value };
      setSnapshot(cached);
    }

    async function refresh() {
      if (document.visibilityState !== 'visible' || request) return;
      const day = romeDate();
      if (cached?.scope === scope && cached.day === day && Date.now() - cached.at < freshness) {
        setSnapshot(cached);
        return;
      }
      const current = new AbortController();
      request = current;
      let value: UrgentNotificationCount | null = null;
      try {
        value = await readCount(org.id, demo, day, current.signal);
      } catch { /* Surface an unknown count until the next refresh. */ }
      if (current.signal.aborted || !active) return;
      request = null;
      if (day !== romeDate()) { void refresh(); return; }
      cached = { scope, day, at: Date.now(), value };
      setSnapshot(cached);
    }

    function invalidate() {
      cached = null;
      request?.abort();
      request = null;
      window.clearTimeout(scheduled);
      scheduled = window.setTimeout(refresh, 160);
    }
    function changed(event: Event) {
      if ((event as CustomEvent<string>).detail === org.id) invalidate();
    }
    async function storage(event: StorageEvent) {
      if (!demo) return;
      const { isNotificationDemoStorageKey } = await import('@/lib/notifications-demo');
      if (active && isNotificationDemoStorageKey(event.key, org.id)) invalidate();
    }
    scheduled = window.setTimeout(refresh, 0);
    const tick = window.setInterval(refresh, 15_000);
    window.addEventListener(urgentChangesEvent, changed);
    window.addEventListener('storage', storage);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      active = false;
      request?.abort();
      window.clearTimeout(scheduled);
      window.clearInterval(tick);
      window.removeEventListener(urgentChangesEvent, changed);
      window.removeEventListener('storage', storage);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [demo, org.id, scope, feed]);

  return snapshot?.scope === scope && snapshot.day === romeDate() ? snapshot.value : undefined;
}
