export type OfflineDataset = { key: string; section: string; label: string };
type Edition = { id: string; version: string };
export type OfflineAccess = {
  ok: true; accountId: string; role: string; scopeRevision: string; validUntil: string;
  format?: number; catalogRevision?: string; catalogScopes?: string[];
};
export type VaultMetadata = {
  id: string;
  orgId: string;
  orgName: string;
  accountId: string;
  role: string;
  scopeRevision: string;
  expiresAt: string;
  updatedAt: string;
  schema: 1 | 2;
  catalogScopes?: string[];
  blocked?: boolean;
  datasets: OfflineDataset[];
};

type Progress = { bytes: number; total: number; dataset: string };
type OfflinePage = { rows: unknown[]; nextCursor: string | null };
type CatalogPages = { editions: Edition[]; getPage(edition: Edition, cursor: string | null): Promise<OfflinePage> };
type VaultModule = {
  incrementalFormat?: number;
  blockVault?(id: string, updatedAt: string): Promise<void>;
  listVaults(): Promise<VaultMetadata[]>;
  deleteVault(id: string, updatedAt?: string): Promise<void>;
  deleteAllVaults(): Promise<void>;
  saveVault(metadata: VaultMetadata, secret: string, getPage: (key: string, cursor: string | null) => Promise<OfflinePage>,
    finalize: () => Promise<void>, progress: (value: Progress) => void, signal: AbortSignal, catalogs?: CatalogPages):
    Promise<{ bytes: number; total: number }>;
};

export function vaultModule(): Promise<VaultModule> {
  const url = '/pwa-vault.js';
  return import(/* webpackIgnore: true */ /* turbopackIgnore: true */ url);
}

export class OfflineRequestError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function offlineRequest<T>(org: string, params: Record<string, string> = {}, options: RequestInit = {}): Promise<T> {
  const query = new URLSearchParams({ azienda: org, ...params });
  const response = await fetch('/api/pwa/offline?' + query, { ...options, cache: 'no-store' });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new OfflineRequestError(response.status, data?.error ?? 'Il servizio non è raggiungibile. Riprova.');
  return data as T;
}

export function statusParams(copy: VaultMetadata): Record<string, string> {
  return copy.schema === 2 ? { mode: 'status', vault: copy.id, format: '2' } : { mode: 'status', vault: copy.id };
}

export function copyAuthorized(copy: VaultMetadata, access: OfflineAccess) {
  if (access.accountId !== copy.accountId || access.scopeRevision !== copy.scopeRevision || access.role !== copy.role) return false;
  return copy.schema !== 2 || (copy.catalogScopes ?? []).every(scope => access.catalogScopes?.includes(scope));
}

export async function applyCopyAccess(vault: VaultModule, copy: VaultMetadata, access: OfflineAccess) {
  if (copyAuthorized(copy, access)) return true;
  const removedEdition = copy.schema === 2 && access.scopeRevision === copy.scopeRevision &&
    access.accountId === copy.accountId && access.role === copy.role;
  if (removedEdition && vault.blockVault) await vault.blockVault(copy.id, copy.updatedAt);
  else await vault.deleteVault(copy.id, copy.updatedAt);
  return false;
}

export async function prepareVault(orgId: string, orgName: string, id: string, accountId: string, secret: string,
  progress: (value: Progress) => void, signal: AbortSignal) {
  const vault = await vaultModule();
  try {
    return await downloadVault(vault, orgId, orgName, id, accountId, secret, progress, signal);
  } catch (error) {
    if (!signal.aborted && error instanceof OfflineRequestError && [401, 403, 404, 409].includes(error.status)) {
      // A remote refusal during preparation also applies to an already published local copy.
      if (error.status === 401) await vault.deleteAllVaults();
      else {
        const copy = (await vault.listVaults()).find(entry => entry.id === id && entry.orgId === orgId);
        if (copy) {
          try {
            const access = await offlineRequest<OfflineAccess>(orgId, statusParams(copy), { signal });
            signal.throwIfAborted();
            await applyCopyAccess(vault, copy, access);
          } catch (statusError) {
            if (!signal.aborted) {
              if (statusError instanceof OfflineRequestError && statusError.status === 401) await vault.deleteAllVaults();
              else if (statusError instanceof OfflineRequestError && [403, 404].includes(statusError.status)) {
                await vault.deleteVault(id, copy.updatedAt);
              } else if (copy.schema === 2 && vault.blockVault) await vault.blockVault(id, copy.updatedAt);
              else await vault.deleteVault(id, copy.updatedAt);
            }
          }
        }
      }
    }
    throw error;
  }
}

async function downloadVault(vault: VaultModule, orgId: string, orgName: string, id: string, accountId: string,
  secret: string, progress: (value: Progress) => void, signal: AbortSignal) {
  const options = { signal };
  const format: Record<string, string> = vault.incrementalFormat === 2 ? { format: '2' } : {};
  const access = await offlineRequest<OfflineAccess & { datasets: OfflineDataset[]; editions?: Edition[] }>(
    orgId, { mode: 'index', vault: id, ...format }, options);
  const incremental = access.format === 2;
  if (access.accountId !== accountId || !access.datasets.length) throw new OfflineRequestError(403, 'L’accesso è cambiato. Accedi di nuovo.');
  const metadata: VaultMetadata = {
    id, orgId, orgName, accountId, role: access.role, scopeRevision: access.scopeRevision,
    schema: incremental ? 2 : 1, ...(incremental ? { catalogScopes: access.catalogScopes ?? [] } : {}), expiresAt: access.validUntil, updatedAt: new Date().toISOString(), datasets: access.datasets,
  };
  const rows = (dataset: string, cursor: string | null) => offlineRequest<OfflinePage>(orgId, {
    mode: 'rows', vault: id, dataset, ...(incremental ? { format: '2' } : {}), revision: metadata.scopeRevision, ...(cursor === null ? {} : { cursor }),
  }, options);
  const finalize = async () => {
    const latest = await offlineRequest<OfflineAccess>(orgId, statusParams(metadata), options);
    if (!copyAuthorized(metadata, latest) || latest.catalogRevision !== access.catalogRevision) {
      throw new OfflineRequestError(409, 'I permessi sono cambiati. Sincronizza di nuovo.');
    }
  };
  const catalogs = incremental ? { editions: access.editions ?? [], getPage: (edition: Edition, cursor: string | null) =>
    offlineRequest<OfflinePage>(orgId, { mode: 'edition', format: '2', vault: id, edition: edition.id, version: edition.version,
      revision: access.scopeRevision, ...(cursor === null ? {} : { cursor }) }, options) } : undefined;
  return vault.saveVault(metadata, secret, rows, finalize, progress, signal, catalogs);
}
