'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { session } from '@/lib/backend';
import { euroToCents } from '@/lib/finance';
import { canManageSiteCosts } from '@/lib/site-costs';

export type SiteCostFormState = { error?: string; notice?: string };
const date = z.iso.date().refine(day => !day.startsWith('0000-'));
const amount = z.string().transform(value => euroToCents(value, true)).refine(value =>
  value !== null && BigInt(value) >= 0n);
const action = z.discriminatedUnion('action', [
  z.object({ action: z.literal('budget'), site_id: z.uuid(), date_from: date, date_to: date,
    revenue_cents: amount, cost_cents: amount }),
  z.object({ action: z.literal('rate'), person_id: z.uuid(), effective_from: date, hourly_cents: amount }),
  z.object({ action: z.literal('remove_rate'), person_id: z.uuid(), effective_from: date }),
]);

export async function saveSiteCost(org: string, _state: SiteCostFormState, fields: FormData): Promise<SiteCostFormState> {
  const organization = z.uuid().safeParse(org);
  if (!organization.success) return { error: 'Azienda non valida.' };
  const { identity, db } = await session(organization.data);
  if (!db || identity?.org.id !== organization.data || !canManageSiteCosts(identity.org.role)) {
    return { error: 'Non hai il permesso di modificare il consuntivo.' };
  }
  const parsed = action.safeParse(Object.fromEntries(fields.entries()));
  if (!parsed.success) return { error: 'Controlla date e importi inseriti.' };
  const { error } = await db.rpc('imprelio_write_site_cost', { org: identity.org.id, payload: parsed.data });
  if (error?.code === '22023') return { error: 'Controlla date e importi inseriti.' };
  if (error?.code === 'P0002') return { error: 'Cantiere o persona non disponibile.' };
  if (error?.code === '42501') return { error: 'Non hai il permesso di modificare il consuntivo.' };
  if (error) return { error: 'Impossibile aggiornare il consuntivo. Riprova.' };
  revalidatePath('/gestione/consuntivo-cantieri');
  return { notice: parsed.data.action === 'remove_rate' ? 'Tariffa eliminata.' : 'Dati salvati.' };
}
