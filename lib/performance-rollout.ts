// Rollout is evaluated on the server. Organization IDs and selectors never enter the client bundle.
export type PerformanceModule = 'archivio' | 'clienti' | 'computi' | 'dashboard' | 'magazzino' |
  'presenze' | 'statistiche' | 'pwa' | 'prezzari' | 'pdf' | 'backup' | 'misure';

export function performanceEnabled(module: PerformanceModule, orgId: string, demo = false) {
  const config = process.env.IMPRELIO_PERFORMANCE_ROLLOUT;
  if (!config?.trim()) return module === 'archivio' || (module !== 'misure' && (demo || process.env.NODE_ENV !== 'production'));
  const selectors = config.toLowerCase().split(',').map(value => value.trim());
  const targets = [module + '@' + orgId.toLowerCase(), module + '@*', '*@' + orgId.toLowerCase(), '*@*'];
  if (targets.some(key => selectors.includes('!' + key))) return false;
  if (module === 'archivio') return true;
  // Analytics requires a specific opt-in even when all optimized read paths are enabled.
  return targets.some(key => (module !== 'misure' || key.startsWith('misure@')) && selectors.includes(key));
}
