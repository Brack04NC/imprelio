import { z } from 'zod';

const count = z.number().int().nonnegative();
const company = z.object({ id: z.uuid(), name: z.string() });
const pagination = { total: count, page: z.number().int().positive(), page_size: z.number().int().positive() };

export type PlatformDirectoryView = 'aziende' | 'account' | 'demo';

export const platformDirectorySchema = z.object({
  ...pagination,
  companies: z.array(company.extend({ users: count, active_users: count, clients: count, sites: count })),
});

export const platformAccountDirectorySchema = z.object({
  ...pagination,
  accounts: z.array(z.object({
    user_id: z.uuid(), email: z.string(), company_id: z.uuid(), company_name: z.string(), role: z.string(), demo: z.boolean(),
  })),
});

export const demoPasswordTargetsSchema = z.array(z.object({
  user_id: z.uuid(), email: z.string().email(), password_configured: z.boolean(),
}));
export type DemoPasswordTarget = z.infer<typeof demoPasswordTargetsSchema>[number];

export const platformCompanySchema = company.extend({
  members: z.array(z.object({ user_id: z.uuid(), email: z.string(), role: z.string(), active: z.boolean() })),
  pending_invitations: count,
  counts: z.object({
    clients: count, sites: count, interventions: count,
    employees: count, workers: count, crews: count, attendance: count, worker_deadlines: count, site_staff_assignments: count,
    articles: count, vehicles: count, movements: count, vehicle_assignments: count, vehicle_logs: count,
    documents: count, estimates: count, estimate_pdfs: count, estimate_rates: count, estimate_quotes: count,
    invoices: count, orders: count, ddts: count, financial_accounts: count, financial_entries: count, trash: count,
    programme_equipment: count.optional(), scaffold_records: count.optional(),
    scaffold_rentals: count.optional(), scaffold_extensions: count.optional(),
  }),
});

export type PlatformDirectory = z.infer<typeof platformDirectorySchema>;
export type PlatformAccountDirectory = z.infer<typeof platformAccountDirectorySchema>;
export type PlatformCompany = z.infer<typeof platformCompanySchema>;
