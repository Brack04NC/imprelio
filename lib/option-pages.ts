import type { Option } from './operation-types.ts';

export type OptionPage = { options: (Option & { updated?: string })[]; next: number | null };
export const optionPageSize = 500;

export async function collectOptions(load: (offset: number) => Promise<OptionPage>, initial?: OptionPage): Promise<Option[]> {
  const rows = new Map<string, Option & { updated?: string }>();
  let page = initial ?? await load(0);
  while (true) {
    for (const item of page.options) rows.set(item.value, item);
    if (page.next === null) break;
    page = await load(page.next);
  }
  const options = [...rows.values()];
  if (options[0]?.updated) options.sort((a, b) => b.updated!.localeCompare(a.updated!) ||
    a.label.localeCompare(b.label, 'it') || a.value.localeCompare(b.value));
  return options.map(({ value, label }) => ({ value, label }));
}
