export type OfflineDataset = { key: string; section: string; label: string };
export type OfflineAccess = { ok: true; accountId: string; role: string; scopeRevision: string; validUntil: string };
export type VaultMetadata = {
  id: string;
  orgId: string;
  orgName: string;
  accountId: string;
  role: string;
  scopeRevision: string;
  expiresAt: string;
  updatedAt: string;
  schema: 1;
  datasets: OfflineDataset[];
};

type Progress = { bytes: number; total: number; dataset: string };
type OfflinePage = { rows: unknown[]; nextCursor: string | null };
type VaultModule = {
  listVaults(): Promise<VaultMetadata[]>;
  deleteVault(id: string): Promise<void>;
  deleteAllVaults(): Promise<void>;
  saveVault(metadata: VaultMetadata, secret: string, getPage: (key: string, cursor: string | null) => Promise<OfflinePage>,
    finalize: () => Promise<void>, progress: (value: Progress) => void, signal: AbortSignal): Promise<{ bytes: number; total: number }>;
};

export function vaultModule(): Promise<VaultModule> {
  const url = '/pwa-vault.js';
  return import(/* webpackIgnore: true */ /* turbopackIgnore: true */ url);
}

export class OfflineRequestError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export async function offlineRequest<T>(org: string, params: Record<string, string> = {}, options: RequestInit = {}): Promise<T> {
  const query = new URLSearchParams({ azienda: org, ...params });
  const response = await fetch('/api/pwa/offline?' + query, { ...options, cache: 'no-store' });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new OfflineRequestError(response.status, data?.error ?? 'Il servizio non è raggiungibile. Riprova.');
  return data as T;
}

export async function prepareVault(orgId: string, orgName: string, id: string, accountId: string, secret: string,
  progress: (value: Progress) => void, signal: AbortSignal) {
  const options = { signal };
  const vault = await vaultModule();
  const access = await offlineRequest<OfflineAccess & { datasets: OfflineDataset[] }>(orgId, { mode: 'index', vault: id }, options);
  if (access.accountId !== accountId || !access.datasets.length) throw new Error('L’accesso è cambiato. Accedi di nuovo.');
  const metadata: VaultMetadata = {
    id, orgId, orgName, accountId, role: access.role, scopeRevision: access.scopeRevision,
    schema: 1, expiresAt: access.validUntil, updatedAt: new Date().toISOString(), datasets: access.datasets,
  };
  const rows = (dataset: string, cursor: string | null) => offlineRequest<OfflinePage>(orgId, {
    mode: 'rows', vault: id, dataset, revision: metadata.scopeRevision, ...(cursor === null ? {} : { cursor }),
  }, options);
  const finalize = async () => {
    const latest = await offlineRequest<OfflineAccess>(orgId, { mode: 'status', vault: id }, options);
    if (latest.accountId !== accountId || latest.scopeRevision !== access.scopeRevision) {
      throw new Error('I permessi sono cambiati. Sincronizza di nuovo.');
    }
  };
  return vault.saveVault(metadata, secret, rows, finalize, progress, signal);
}
