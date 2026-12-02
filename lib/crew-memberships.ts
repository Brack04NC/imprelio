import { z } from 'zod';
import { getTeamType } from './operation-resources.ts';
import type { OperationRecord } from './operation-types.ts';

const id = z.uuid().toLowerCase();
const day = z.iso.date().refine(value => value >= '0001-01-01');
const version = z.iso.datetime({ offset: true });
const dates = { start_date: day, end_date: day.nullable() };
const fields = { id, crew_id: id, person_id: id, ...dates };
const expected = { expected_updated_at: version.nullable() };

export const crewMembershipSchema = z.object({ ...fields, updated_at: version });
export type CrewMembership = z.infer<typeof crewMembershipSchema>;
export type CrewProfile = { id: string; name: string; kind: 'internal' | 'external'; archived: boolean };

export function crewProfile(record: Pick<OperationRecord, 'id' | 'title' | 'kind' | 'fields' | 'archived'>): CrewProfile | null {
  return record.kind === 'crew' ? { id: record.id, name: record.title, kind: getTeamType(record.fields), archived: record.archived } : null;
}

const actionSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('save'), ...fields, ...expected }),
  z.strictObject({ action: z.literal('remove'), id, crew_id: id, expected_updated_at: version }),
]);

export type CrewMembershipAction = z.infer<typeof actionSchema>;

export function validateCrewMembershipAction(raw: unknown): CrewMembershipAction {
  const parsed = actionSchema.safeParse(raw);
  if (!parsed.success) throw new Error('Controlla persona e date di ingresso e uscita.');
  const action = parsed.data;
  if (action.action === 'save' && action.end_date && action.end_date < action.start_date) {
    throw new Error('La data di uscita deve essere uguale o successiva a quella di ingresso.');
  }
  return action;
}

export function crewMembershipCovers(entry: Pick<CrewMembership, 'start_date' | 'end_date'>, date: string) {
  return entry.start_date <= date && (entry.end_date === null || entry.end_date >= date);
}

export const crewOverlapMessage = 'La persona ha già un periodo sovrapposto in questa squadra.';
export const crewStaleMessage = 'Il periodo è cambiato. Ricarica la scheda prima di riprovare.';
