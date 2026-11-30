// Only fixed route labels and numeric values leave the browser.
export const measuredRoutes = ['dashboard','cantieri','agenda','programma','notifiche','accessi','clienti','magazzino',
  'personale','presenze','amministrazione','archivio-documenti','computi-metrici','preventivi-computo',
  'statistiche','bilanci','cestino','impostazioni'] as const;
export type MeasuredRoute = typeof measuredRoutes[number];
export function measuredRoute(pathname: string): MeasuredRoute | undefined {
  if (pathname === '/') return 'dashboard';
  const parts = pathname.split('/');
  const section = parts[1] === 'gestione' ? parts[2] : parts[1];
  return measuredRoutes.find(value => value === section);
}

export const clientMetrics = ['titleMs','readyMs','LCP','INP','CLS','rscRequests','rscBytes'] as const;
export const sources = ['direct','sidebar','dock','history'] as const;
export type Sample = {
  name: typeof clientMetrics[number]; value: number; route: MeasuredRoute;
  source: typeof sources[number]; device: 'mobile' | 'desktop'; display: 'browser' | 'pwa';
};

const apiRoutes: Record<string, string> = {
  dashboard: 'dashboard', programma: 'programma', magazzino: 'magazzino', presenze: 'presenze', clienti: 'clienti',
  'archivio-documenti': 'archivio-documenti', 'resoconto-fatture': 'bilanci', 'preventivi-computo': 'preventivi-computo',
  'organization-branding': 'impostazioni', backup: 'impostazioni', pwa: 'pwa',
};

export function measuredRequestRoute(pathname: string) {
  if (!pathname.startsWith('/api/')) return measuredRoute(pathname);
  const key = pathname.split('/')[2];
  return Object.hasOwn(apiRoutes, key) ? apiRoutes[key] : undefined;
}
