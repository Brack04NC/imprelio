import 'server-only';
import type { database } from './backend';
import { demoPasswordTargetsSchema, platformAccountDirectorySchema, platformCompanySchema, platformDirectorySchema } from './platform-overview';

type Database = Awaited<ReturnType<typeof database>>;
const missingFunction = (code?: string) => code === 'PGRST202' || code === '42883';

export async function hasPlatformAccess(db: Database) {
  const { data, error } = await db.rpc('imprelio_platform_access');
  if (error && !missingFunction(error.code)) throw error;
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

export async function readPlatformAccounts(db: Database, search: string, page: number, demoOnly: boolean) {
  const { data, error } = await db.rpc('imprelio_platform_accounts', {
    needle: search, requested_page: page, demo_only: demoOnly,
  });
  if (missingFunction(error?.code)) return null;
  if (error) throw error;
  return platformAccountDirectorySchema.parse(data);
}

export async function readPlatformCompanyOverview(db: Database, companyId: string) {
  const { data, error } = await db.rpc('imprelio_platform_company_v2', { org: companyId });
  if (missingFunction(error?.code)) return readPlatformCompany(db, companyId);
  if (error) throw error;
  return platformCompanySchema.nullable().parse(data);
}

export async function readPlatformDemoPasswordTargets(db: Database, companyId: string) {
  const { data, error } = await db.rpc('imprelio_platform_demo_password_targets', { org: companyId });
  if (missingFunction(error?.code)) return null;
  if (error?.code === '42501') return [];
  if (error) throw error;
  return demoPasswordTargetsSchema.parse(data);
}
