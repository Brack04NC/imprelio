import { crewMembershipSchema, crewOverlapMessage, crewStaleMessage, type CrewMembership, type CrewMembershipAction } from './crew-memberships.ts';
import { localOperations } from './operations-demo.ts';

export const crewMembershipsKey = 'imprelio-crew-memberships-v1';

function readRoster() {
  if (typeof localStorage === 'undefined') return [];
  const raw = localStorage.getItem(crewMembershipsKey);
  return raw ? crewMembershipSchema.array().parse(JSON.parse(raw)) : [];
}

export function readLocalCrewMemberships(today: string, crewId: string): CrewMembership[] {
  if (!localOperations(today, 'personale').some(record => record.id === crewId && record.kind === 'crew')) return [];
  try { return readRoster().filter(row => row.crew_id === crewId); }
  catch { return []; }
}

export function writeLocalCrewMembership(today: string, action: CrewMembershipAction): CrewMembership | null {
  const people = localOperations(today, 'personale');
  if (!people.some(record => record.id === action.crew_id && record.kind === 'crew' && !record.archived)) {
    throw new Error('Squadra non disponibile.');
  }
  const entries = readRoster();
  const existing = entries.find(entry => entry.id === action.id);
  if (existing && existing.crew_id !== action.crew_id) throw new Error('Il periodo non appartiene a questa squadra.');
  const others = entries.filter(entry => entry.id !== action.id);
  if (action.action === 'remove') {
    if (existing && existing.updated_at !== action.expected_updated_at) throw new Error(crewStaleMessage);
    localStorage.setItem(crewMembershipsKey, JSON.stringify(others));
    return null;
  }
  if (existing && existing.person_id !== action.person_id) throw new Error('Per cambiare persona aggiungi un nuovo periodo.');
  if (existing && existing.start_date === action.start_date && existing.end_date === action.end_date) return existing;
  if ((existing?.updated_at ?? null) !== action.expected_updated_at) throw new Error(crewStaleMessage);
  if (!existing && !people.some(record => record.id === action.person_id && record.kind !== 'crew' && !record.archived)) {
    throw new Error('Persona non disponibile.');
  }
  if (others.some(entry => entry.crew_id === action.crew_id && entry.person_id === action.person_id
    && (!entry.end_date || action.start_date <= entry.end_date) && (!action.end_date || entry.start_date <= action.end_date))) {
    throw new Error(crewOverlapMessage);
  }
  const { action: _, expected_updated_at: __, ...fields } = action;
  const updated_at = new Date(existing ? Math.max(Date.now(), Date.parse(existing.updated_at) + 1) : Date.now()).toISOString();
  const saved = { ...fields, updated_at };
  localStorage.setItem(crewMembershipsKey, JSON.stringify([...others, saved]));
  return saved;
}
