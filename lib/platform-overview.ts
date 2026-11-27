import { z } from 'zod';

const count = z.number().int().nonnegative();
const company = z.object({ id: z.uuid(), name: z.string() });

export const platformDirectorySchema = z.object({
  total: count, page: z.number().int().positive(), page_size: z.number().int().positive(),
  companies: z.array(company.extend({ users: count, active_users: count, clients: count, sites: count })),
});

export const platformCompanySchema = company.extend({
  members: z.array(z.object({ user_id: z.uuid(), email: z.string(), role: z.string(), active: z.boolean() })),
  pending_invitations: count,
  counts: z.object({
    clients: count, sites: count, interventions: count,
    employees: count, workers: count, crews: count, attendance: count, worker_deadlines: count, site_staff_assignments: count,
    articles: count, vehicles: count, movements: count, vehicle_assignments: count, vehicle_logs: count,
    documents: count, estimates: count, estimate_pdfs: count, estimate_rates: count, estimate_quotes: count,
    invoices: count, orders: count, ddts: count, financial_accounts: count, financial_entries: count, trash: count,
  }),
});

export type PlatformDirectory = z.infer<typeof platformDirectorySchema>;
export type PlatformCompany = z.infer<typeof platformCompanySchema>;
