import { itemBilling } from './estimate-pricing.ts';
import { normalizeUnit, type ImportedItem } from './estimate-import.ts';
import type { RegionalCatalogEntry } from './regional-pricing.ts';

function billingUnit(value: string) {
  const compact = value.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
  return /^(?:mq|m2)[x*/]mes[ei]$/.test(compact) ? 'm²/mese' : normalizeUnit(value);
}

export function compareRegionalWork(item: Pick<ImportedItem, 'title' | 'description' | 'unit'>, entry: RegionalCatalogEntry) {
  const unit = billingUnit(item.unit);
  if (!unit || unit !== billingUnit(entry.unit)) {
    return { certainty: 'different', label: 'Unità di misura diversa' } as const;
  }
  const description = entry.description;
  const quoteBilling = itemBilling({ ...item, unit });
  const catalogBilling = itemBilling({ title: description.split(/[.\n]/)[0], description, unit });
  if (quoteBilling.kind === 'unknown' || catalogBilling.kind === 'unknown') {
    return { certainty: 'review', label: 'Verifica la durata o i mesi di noleggio inclusi.' } as const;
  }
  if (quoteBilling.kind !== catalogBilling.kind || quoteBilling.months !== catalogBilling.months) {
    return { certainty: 'different', label: 'Durata o tipo di prezzo diverso' } as const;
  }
  const operations = (text: string) => ['montaggio', 'smontaggio', 'noleggio'].filter(operation =>
    new RegExp(`\\b${operation}\\b`, 'i').test(text));
  const requested = operations(item.title + ' ' + item.description);
  const offered = operations(description);
  if (requested.length && offered.length &&
    (requested.length !== offered.length || requested.some(operation => !offered.includes(operation)))) {
    return { certainty: 'review', label: 'Verifica le prestazioni comprese nella voce.' } as const;
  }
  return { certainty: 'same', label: 'Unità e durata compatibili' } as const;
}
