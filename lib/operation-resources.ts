import type { Definition, Field, OperationRecord, Option, Values } from './operation-types.ts';

const THOUSAND = 1000n;
const stockLimit = 999_999_999.999;
const wholeQuantity = new Intl.NumberFormat('it-IT');

type ArticleCategory = Pick<OperationRecord, 'kind' | 'fields'>;

export function isVehicleArticle(record: ArticleCategory): boolean {
  return record.kind === 'article' && record.fields.category === 'vehicles';
}

export function isStockArticle(record: ArticleCategory): boolean {
  return record.kind === 'article' && !isVehicleArticle(record);
}

export const vehicleStockMovementError = 'Per i veicoli usa le assegnazioni e il registro di utilizzo.';
export const vehicleStockConversionError = 'Archivia o elimina i movimenti attivi prima di convertire l’articolo in veicolo.';

export function parseStockQuantity(input: string): bigint | null {
  const match = /^(\d{1,9})(?:[.,](\d{1,3}))?$/.exec(input.trim());
  if (!match) return null;
  const [, whole, fraction = ''] = match;
  return BigInt(whole) * THOUSAND + BigInt(fraction.padEnd(3, '0'));
}

export function formatStockQuantity(value: bigint): string {
  const magnitude = value < 0n ? -value : value;
  const fraction = (magnitude % THOUSAND).toString().padStart(3, '0').replace(/0+$/, '');
  const sign = value < 0n ? '−' : '';
  return sign + wholeQuantity.format(magnitude / THOUSAND) + (fraction ? ',' + fraction : '');
}

function movementDelta(record: OperationRecord | undefined): bigint | null {
  if (!record || record.kind !== 'movement' || record.archived) return null;
  const { direction, quantity } = record.fields;
  if (!quantity || (direction !== 'in' && direction !== 'out')) return null;
  const amount = parseStockQuantity(quantity);
  return amount === null ? null : direction === 'in' ? amount : -amount;
}

export function getWarehouseAvailability(records: readonly OperationRecord[], through?: string): Map<string, bigint> {
  const vehicles = new Set(records.filter(isVehicleArticle).map(record => record.id));
  const balances = new Map<string, bigint>();
  for (const record of records) {
    const { article_id } = record.fields;
    if (!article_id || vehicles.has(article_id) || (through && (!record.record_date || record.record_date > through))) continue;
    const delta = movementDelta(record);
    if (delta === null) continue;
    balances.set(article_id, (balances.get(article_id) ?? 0n) + delta);
  }
  return balances;
}

export function worsensDatedStock(records: readonly OperationRecord[], previous?: OperationRecord, next?: OperationRecord) {
  const articles = new Set([previous?.fields.article_id, next?.fields.article_id].filter(Boolean));
  const daily = new Map<string, Map<string, { before: bigint; after: bigint }>>();
  function book(record: OperationRecord | undefined, side: 'before' | 'after') {
    const change = movementDelta(record);
    if (!record?.record_date || change === null || !articles.has(record.fields.article_id)) return;
    const days = daily.get(record.fields.article_id) ?? new Map();
    const amount = days.get(record.record_date) ?? { before: 0n, after: 0n };
    amount[side] += change;
    days.set(record.record_date, amount);
    daily.set(record.fields.article_id, days);
  }
  for (const record of records) {
    if (record.id === previous?.id || record.id === next?.id) continue;
    book(record, 'before');
    book(record, 'after');
  }
  book(previous, 'before');
  book(next, 'after');
  return [...daily.values()].some(days => {
    let before = 0n;
    let after = 0n;
    for (const day of [...days.keys()].sort()) {
      const amount = days.get(day)!;
      before += amount.before;
      after += amount.after;
      if (after < 0n && after < before) return true;
    }
    return false;
  });
}

export function stockMinimum(article: OperationRecord): bigint {
  return parseStockQuantity(article.fields.stock_min || '0') ?? 0n;
}

export function isBelowMinimum(article: OperationRecord, available: bigint): boolean {
  return isStockArticle(article) && !article.archived && available < stockMinimum(article);
}

const materialCategories: Option[] = [
  { value: 'materials', label: 'Materiali' },
  { value: 'equipment', label: 'Attrezzature' },
  { value: 'vehicles', label: 'Veicoli' },
  { value: 'consumables', label: 'Consumabili' },
  { value: 'protective', label: 'Dispositivi di protezione' },
  { value: 'other', label: 'Altro' },
];

const stockUnits: Option[] = [
  { value: 'pz', label: 'pz · Pezzi' },
  { value: 'm', label: 'm · Metri' },
  { value: 'm²', label: 'm² · Metri quadrati' },
  { value: 'm³', label: 'm³ · Metri cubi' },
  { value: 'kg', label: 'kg · Chilogrammi' },
  { value: 'l', label: 'l · Litri' },
  { value: 'conf', label: 'conf · Confezioni' },
];

const directionOptions: Option[] = [
  { value: 'in', label: 'Carico' },
  { value: 'out', label: 'Scarico' },
];

const peopleStatuses: Option[] = [
  { value: 'active', label: 'In servizio' },
  { value: 'on_leave', label: 'Assente' },
  { value: 'inactive', label: 'Non in servizio' },
];

export function getTeamType(fields: Values): 'internal' | 'external' {
  return fields.team_type === 'internal' ? 'internal' : 'external';
}

const contactFields: Field[] = [
  { key: 'phone', label: 'Telefono di lavoro', type: 'tel', placeholder: '+39' },
  { key: 'email', label: 'Email di lavoro', type: 'email' },
  { key: 'notes', label: 'Note', type: 'textarea' },
];

const vehicleFields: Field[] = [
  { key: 'plate', label: 'Targa' },
  { key: 'serial_number', label: 'Matricola' },
  { key: 'vehicle_category', label: 'Categoria veicolo', placeholder: 'Es. Autocarro' },
  { key: 'insurance_due_on', label: 'Scadenza assicurazione', type: 'date' },
  { key: 'road_tax_due_on', label: 'Scadenza bollo', type: 'date' },
  { key: 'revision_due_on', label: 'Scadenza revisione', type: 'date' },
  { key: 'service_due_on', label: 'Scadenza tagliando', type: 'date' },
];

export const resourceDefinitions: Definition[] = [
  {
    kind: 'article', plural: 'Articoli', singular: 'Articolo',
    description: 'Organizza materiali e attrezzature e controlla le scorte aggiornate dai movimenti.',
    titleLabel: 'Nome articolo', site: 'none',
    statuses: [{ value: 'active', label: 'Attivo' }, { value: 'inactive', label: 'Fuori uso' }],
    defaultStatus: 'active',
    fields: [
      { key: 'code', label: 'Codice articolo', placeholder: 'Es. PNT-100' },
      { key: 'category', label: 'Categoria', type: 'select', options: materialCategories, initial: 'materials', required: true },
      { key: 'unit', label: 'Unità di misura', type: 'select', options: stockUnits, initial: 'pz', required: true,
        unless: { key: 'category', value: 'vehicles' } },
      { key: 'stock_min', label: 'Scorta minima', type: 'number', decimals: 3, min: 0, max: stockLimit, initial: '0',
        unless: { key: 'category', value: 'vehicles' } },
      { key: 'location', label: 'Posizione in magazzino', placeholder: 'Es. Scaffale B2' },
      ...vehicleFields.map(field => ({ ...field, when: { key: 'category', value: 'vehicles' } })),
      { key: 'notes', label: 'Note', type: 'textarea' },
    ],
    summary: ({ fields }) => [fields.code, fields.location, ...(fields.category === 'vehicles' ? [
      fields.plate && 'Targa · ' + fields.plate,
      fields.serial_number && 'Matricola · ' + fields.serial_number,
      fields.vehicle_category,
      /^\d{4}-\d{2}-\d{2}$/.test(fields.revision_due_on ?? '')
        ? 'Scadenza revisione · ' + fields.revision_due_on.split('-').reverse().join('/') : '',
    ] : [])].filter(Boolean),
  },
  {
    kind: 'movement', plural: 'Movimenti', singular: 'Movimento',
    description: 'Registra carichi e scarichi di magazzino e collega le movimentazioni al cantiere.',
    titleLabel: 'Descrizione movimento', dateLabel: 'Data movimento', dateRequired: true, site: 'optional',
    statuses: [{ value: 'recorded', label: 'Registrato' }], defaultStatus: 'recorded',
    fields: [
      { key: 'article_id', label: 'Articolo', type: 'article', required: true },
      { key: 'direction', label: 'Tipo movimento', type: 'select', options: directionOptions, initial: 'in', required: true },
      { key: 'quantity', label: 'Quantità', type: 'number', decimals: 3, min: 0.001, max: stockLimit, required: true },
      { key: 'notes', label: 'Note', type: 'textarea' },
    ],
    summary: (record, records) => {
      const { article_id, direction, quantity } = record.fields;
      const article = records.find(item => item.id === article_id && item.kind === 'article');
      const amount = parseStockQuantity(quantity || '0');
      const movement = directionOptions.find(option => option.value === direction)?.label;
      const measure = amount === null ? quantity : formatStockQuantity(amount);
      const detail = [movement, [measure, article?.fields.unit].filter(Boolean).join(' ')].filter(Boolean).join(' · ');
      return [article?.title || 'Articolo', detail].filter(Boolean);
    },
  },
  {
    kind: 'employee', plural: 'Dipendenti', singular: 'Dipendente',
    description: 'Gestisci l’anagrafica del personale interno, le mansioni e i recapiti di lavoro.',
    titleLabel: 'Nome e cognome', dateLabel: 'In forza dal', site: 'optional',
    statuses: peopleStatuses, defaultStatus: 'active',
    fields: [
      { key: 'code', label: 'Matricola' },
      { key: 'role', label: 'Mansione', placeholder: 'Es. Responsabile tecnico' },
      ...contactFields,
    ],
    summary: ({ fields }) => [fields.role, fields.code, fields.phone || fields.email].filter(Boolean),
  },
  {
    kind: 'worker', plural: 'Operai', singular: 'Operaio',
    description: 'Organizza le maestranze, registra le qualifiche e indica il cantiere di assegnazione.',
    titleLabel: 'Nome e cognome', dateLabel: 'In forza dal', site: 'optional',
    statuses: peopleStatuses, defaultStatus: 'active',
    fields: [
      { key: 'code', label: 'Matricola' },
      { key: 'qualification', label: 'Qualifica', placeholder: 'Es. Montatore di ponteggi' },
      ...contactFields,
    ],
    summary: ({ fields }) => [fields.qualification, fields.code, fields.phone || fields.email].filter(Boolean),
  },
  {
    kind: 'crew', plural: 'Squadre', singular: 'Squadra',
    description: 'Gestisci squadre interne e imprese partner, con referenti e cantieri di assegnazione.',
    titleLabel: 'Nome squadra', dateLabel: 'Attiva dal', site: 'optional',
    statuses: [
      { value: 'available', label: 'Disponibile' },
      { value: 'engaged', label: 'Impegnata' },
      { value: 'unavailable', label: 'Non disponibile' },
    ],
    defaultStatus: 'available',
    fields: [
      { key: 'team_type', label: 'Tipo di squadra', type: 'select', initial: 'external', required: true,
        options: [{ value: 'internal', label: 'Interna' }, { value: 'external', label: 'Esterna' }] },
      { key: 'company', label: 'Impresa esterna', placeholder: 'Ragione sociale', required: true,
        when: { key: 'team_type', value: 'external' } },
      { key: 'specialty', label: 'Specialità', placeholder: 'Es. Montaggio ponteggi' },
      { key: 'contact', label: 'Referente' },
      { key: 'headcount', label: 'Numero di operatori', type: 'number', decimals: 0, min: 1, max: 999 },
      ...contactFields,
    ],
    summary: ({ fields }) => [
      getTeamType(fields) === 'internal' ? 'Squadra interna' : ['Squadra esterna', fields.company].filter(Boolean).join(' · '),
      fields.specialty, fields.contact, fields.headcount ? `${fields.headcount} ${fields.headcount === '1' ? 'operatore' : 'operatori'}` : '',
    ].filter(Boolean),
  },
];
