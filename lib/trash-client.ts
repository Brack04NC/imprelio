'use client';

import type { Identity } from './domain';
import type { TrashAction } from './trash';
import { writeDemoTrash } from './trash-demo';
import { notifyUrgentChanges } from './notification-changes';

export async function persistTrash(identity: Identity, action: TrashAction) {
  if (identity.demo) {
    await writeDemoTrash(action);
  } else {
    const response = await fetch('/api/cestino?' + new URLSearchParams({ azienda: identity.org.id }), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(action),
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || !result?.ok) throw new Error(result?.error ?? 'Operazione non riuscita. Riprova.');
  }
  if (['intervention', 'worker_deadline', 'operation', 'site', 'client'].includes(action.kind)) notifyUrgentChanges(identity.org.id);
}
