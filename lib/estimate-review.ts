import type { ImportedItem } from './estimate-import.ts';
import { amount, duplicateEstimateCodes, normalizeEstimateCode, quoteLineSchema, quoteLineTextLimits, sourceAmountDisagrees,
  type QuoteLine, type RateMatch } from './estimate-pricing.ts';
import { italianRegions } from './italian-regions.ts';
import { documentLineTotal } from './operation-documents.ts';

export type DraftItem = ImportedItem & Pick<QuoteLine, 'sourceTitle' | 'sourceDescription' | 'regionalReference'> & {
  selected: boolean; manualPrice: string | null; saved?: boolean; sourceChecked?: boolean;
};

const pdfAmount = amount(3);
const quantity = amount(3, true);

function reviewLine(item: DraftItem, index: number, match: RateMatch, repeatedCode: boolean) {
  const ocrUnchecked = item.ocr && !item.sourceChecked;
  const appliedRate = item.manualPrice === null && !ocrUnchecked ? match.rate : null;
  const price = item.manualPrice ?? appliedRate?.price ?? '';
  const result = quoteLineSchema.safeParse({
    ...item, price, title: item.title.slice(0, quoteLineTextLimits.title), description: item.description.slice(0, quoteLineTextLimits.description),
    sourceTitle: item.sourceTitle?.slice(0, quoteLineTextLimits.title),
    sourceDescription: item.sourceDescription?.slice(0, quoteLineTextLimits.description),
    sourcePrice: pdfAmount.safeParse(item.sourcePrice).success ? item.sourcePrice : '',
    sourceTotal: pdfAmount.safeParse(item.sourceTotal).success ? item.sourceTotal : '',
  });
  const sourceMismatch = !item.sourceChecked && sourceAmountDisagrees(item);
  const validQuantity = quantity.safeParse(item.quantity).success;
  const reason = sourceMismatch ? 'Quantità e importo del PDF da verificare'
    : !item.unit.trim() ? 'Unità da verificare'
    : !validQuantity ? 'Quantità da verificare'
    : ocrUnchecked ? 'Verifica quantità e unità con la scansione'
    : item.manualPrice !== null && !result.success ? 'Prezzo da verificare'
    : item.regionalReference ? `Prezzo ${italianRegions[item.regionalReference.region_code]} confermato`
    : item.saved ? 'Prezzo salvato' : item.manualPrice !== null ? 'Prezzo manuale' : match.reason;
  const line = result.success && !sourceMismatch && !ocrUnchecked ? result.data : null;
  return { item, index, price, reason, sourceMismatch, ocrUnchecked, validQuantity, appliedRate, match, repeatedCode, line,
    total: line && documentLineTotal('estimate', { quantity: line.quantity, unit_price: line.price }) };
}

function sameMatchingFields(first: DraftItem, second: DraftItem) {
  return first.code === second.code && first.unit === second.unit && first.reference === second.reference
    && (first.sourceTitle ?? first.title) === (second.sourceTitle ?? second.title)
    && (first.sourceDescription ?? first.description) === (second.sourceDescription ?? second.description);
}

// Each editor owns one bounded cache per price list. Reordering/replacing lines and
// overlapping React renders are safe: every reuse checks the actual inputs.
export function createEstimateReviewer(matchRate: (item: DraftItem, repeated: boolean) => RateMatch, reuse = true) {
  let previous: ReturnType<typeof reviewLine>[] = [];
  return (items: DraftItem[]) => {
    const duplicates = duplicateEstimateCodes(items);
    const rows = items.map((item, index) => {
      const repeated = duplicates.has(normalizeEstimateCode(item.code));
      const last = reuse ? previous[index] : undefined;
      if (last?.item === item && last.repeatedCode === repeated) return last;
      const match = last && last.repeatedCode === repeated && sameMatchingFields(last.item, item)
        ? last.match : matchRate(item, repeated);
      return reviewLine(item, index, match, repeated);
    });
    previous = rows;
    return rows;
  };
}
