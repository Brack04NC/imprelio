import { getDemo } from './demo.ts';
import {
  maxScaffoldExtensions, scaffoldRecordSchema, validateScaffoldAction, type ScaffoldRecord,
} from './site-scaffolds.ts';

export function scaffoldStorageKey(organization: string) {
  return 'imprelio-registro-ponteggi-v1:' + organization;
}

function storedRecords(organization: string): ScaffoldRecord[] {
  try {
    return scaffoldRecordSchema.array().parse(JSON.parse(localStorage.getItem(scaffoldStorageKey(organization)) ?? '[]'));
  } catch {
    throw new Error('Impossibile leggere il registro ponteggi della demo.');
  }
}

export function readLocalScaffolds(organization: string, today: string, site?: string) {
  const sites = new Set(getDemo(today).sites.map(item => item.id));
  if (site && !sites.has(site)) throw new Error('Cantiere non disponibile.');
  return storedRecords(organization).filter(item => sites.has(item.site_id) && (!site || item.site_id === site))
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at) || a.id.localeCompare(b.id));
}

const stale = () => new Error('La scheda è stata modificata. Aggiorna il registro prima di riprovare.');

export async function writeLocalScaffold(organization: string, today: string, site: string, raw: unknown): Promise<ScaffoldRecord> {
  const action = validateScaffoldAction(raw, today);
  const storageKey = scaffoldStorageKey(organization);
  function write() {
    if (!getDemo(today).sites.some(item => item.id === site)) throw new Error('Cantiere non disponibile.');
    const rows = storedRecords(organization);
    const previous = rows.find(row => row.id === action.id);
    if (previous && previous.site_id !== site) throw new Error('Ponteggio non disponibile in questo cantiere.');
    const updated_at = new Date(Math.max(Date.now(), previous ? Date.parse(previous.updated_at) + 1 : 0)).toISOString();
    let updated: ScaffoldRecord;
    if (action.action === 'save') {
      const { action: _, expected_updated_at, ...data } = action;
      if (previous?.removed_at) throw new Error('Ripristina il ponteggio prima di modificarlo.');
      const unchanged = previous && Object.entries(data).every(([key, value]) => previous[key as keyof typeof data] === value);
      if (previous && unchanged && expected_updated_at === null) return previous;
      if ((previous?.updated_at ?? null) !== expected_updated_at) throw stale();
      if (previous && unchanged) return previous;
      if (previous?.extensions.length && (previous.rental_start_on !== data.rental_start_on || previous.rental_end_on !== data.rental_end_on))
        throw new Error('Le date di un noleggio prorogato restano nello storico. Usa Proroga per aggiornare la scadenza.');
      updated = { ...data, site_id: site, extensions: previous?.extensions ?? [], removed_at: null,
        created_at: previous?.created_at ?? updated_at, updated_at };
    } else {
      if (!previous) throw new Error('Ponteggio non disponibile in questo cantiere.');
      if (previous.updated_at !== action.expected_updated_at) throw stale();
      if (action.action === 'extend') {
        const before = previous.rental_end_on;
        if (previous.removed_at || previous.dismantled_on || !before)
          throw new Error('Puoi prorogare solo un noleggio aperto.');
        if (action.end_on <= before) throw new Error('La nuova scadenza deve essere successiva a quella registrata.');
        if (previous.extensions.length >= maxScaffoldExtensions) throw new Error('Hai raggiunto il limite di proroghe per questo noleggio.');
        updated = { ...previous, rental_end_on: action.end_on, updated_at, extensions: [...previous.extensions, {
          previous_end_on: before, end_on: action.end_on, note: action.note, extended_at: updated_at,
        }] };
      } else {
        const removing = action.action === 'remove';
        if (Boolean(previous.removed_at) === removing) return previous;
        updated = { ...previous, removed_at: removing ? updated_at : null, updated_at };
      }
    }
    localStorage.setItem(storageKey, JSON.stringify([updated, ...rows.filter(row => row.id !== updated.id)]));
    return updated;
  }
  return globalThis.navigator?.locks ? navigator.locks.request(storageKey, write) : write();
}
