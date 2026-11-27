import 'server-only';
import type { database } from './backend';
import { platformCompanySchema, platformDirectorySchema } from './platform-overview';

type Database = Awaited<ReturnType<typeof database>>;

export async function hasPlatformAccess(db: Database) {
  const { data, error } = await db.rpc('imprelio_platform_access');
  if (error && error.code !== 'PGRST202' && error.code !== '42883') throw error;
  return data === true;
}

export async function readPlatformDirectory(db: Database, search: string, page: number) {
  const { data, error } = await db.rpc('imprelio_platform_companies', { needle: search, requested_page: page });
  if (error) throw error;
  return platformDirectorySchema.parse(data);
}

export async function readPlatformCompany(db: Database, companyId: string) {
  const { data, error } = await db.rpc('imprelio_platform_company', { org: companyId });
  if (error) throw error;
  return platformCompanySchema.nullable().parse(data);
}
