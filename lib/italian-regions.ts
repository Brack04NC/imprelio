export const italianRegions = {
  '01': 'Piemonte', '02': 'Valle d’Aosta', '03': 'Lombardia', '04': 'Trentino-Alto Adige',
  '05': 'Veneto', '06': 'Friuli Venezia Giulia', '07': 'Liguria', '08': 'Emilia-Romagna',
  '09': 'Toscana', '10': 'Umbria', '11': 'Marche', '12': 'Lazio', '13': 'Abruzzo', '14': 'Molise',
  '15': 'Campania', '16': 'Puglia', '17': 'Basilicata', '18': 'Calabria', '19': 'Sicilia', '20': 'Sardegna',
} as const;

export type ItalianRegion = keyof typeof italianRegions;

export function isItalianRegion(value: string): value is ItalianRegion {
  return Object.hasOwn(italianRegions, value);
}

export const italianRegionOptions = Object.entries(italianRegions).sort((a, b) => a[1].localeCompare(b[1], 'it'));
