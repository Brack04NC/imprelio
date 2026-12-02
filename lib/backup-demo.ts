import { backupOriginalSchema, type BackupSnapshot } from './backup';
import { localAttendanceRange } from './attendance-demo';
import { readDemoCompanySettings } from './company-settings';
import { readLocalCrewMemberships } from './crew-memberships-demo';
import { getDemo } from './demo';
import { listDocuments } from './document-intake-client';
import { romeDate, type Identity } from './domain';
import { localPrices } from './estimate-pricing-demo';
import { localFinance } from './finance';
import { areas, type OperationArea } from './operation-types';
import { readDemoOrganizationBranding } from './organization-branding';
import { localOperations } from './operations-demo';
import { readLocalSiteStaffAssignments } from './site-staff-assignments-demo';
import { readLocalScaffolds } from './site-scaffolds-demo';
import { readDemoTrash } from './trash-demo';
import { localVehicleAssignments } from './vehicle-assignments';
import { localVehicleLogs } from './vehicle-log-demo';
import { localWorkerDeadlineEntries } from './worker-deadlines-demo';
import { readLocalWeeklyEquipment } from './weekly-program-demo';

export async function readDemoBackup(identity: Identity, signal: AbortSignal): Promise<BackupSnapshot> {
  const today = romeDate();
  const { clients, sites, jobs } = getDemo(today);
  const operations = (Object.keys(areas) as OperationArea[]).flatMap(area => localOperations(today, area));
  const prices = localPrices();
  const finance = localFinance(today);
  const company = readDemoCompanySettings(identity.org);
  const branding = readDemoOrganizationBranding(identity.org.id);
  const workers = new Set(operations.filter(record => record.kind === 'worker').map(record => record.id));
  const vehicleLogs = operations.filter(record => record.kind === 'article' && record.fields.category === 'vehicles')
    .flatMap(vehicle => localVehicleLogs(today, vehicle.id));
  const datasets = {
    clients, sites, interventions: jobs, operation_records: operations,
    vehicle_assignments: localVehicleAssignments(today), vehicle_log_entries: vehicleLogs,
    site_staff_assignments: sites.flatMap(site => readLocalSiteStaffAssignments(today, site.id).assignments),
    crew_memberships: operations.filter(record => record.kind === 'crew').flatMap(crew => readLocalCrewMemberships(today, crew.id)),
    site_scaffold_records: readLocalScaffolds(identity.org.id, today),
    programme_equipment_assignments: readLocalWeeklyEquipment(),
    attendance_entries: localAttendanceRange(today, '0001-01-01', '9999-12-31'),
    worker_deadlines: localWorkerDeadlineEntries(today).filter(entry => workers.has(entry.worker_id)),
    estimate_rates: prices.rates, estimate_quotes: prices.quotes, financial_accounts: finance.accounts, financial_entries: finance.entries,
    company_settings: company.updated_at ? [{ organization_id: identity.org.id, ...company }] : [],
    organization_branding: branding.updated_at ? [{ organization_id: identity.org.id, ...branding }] : [],
    trash_summary: readDemoTrash(today),
  };
  const documents = await listDocuments(identity, signal);
  return {
    datasets: {
      ...datasets,
      document_imports: documents.flatMap(({ source, ...file }) => source === 'intake' ? [file] : []),
      estimate_pdf_files: documents.flatMap(({ source, extraction, id, file_name, size_bytes, site_id, created_at }) => source === 'estimate-pdf'
        ? [{ id, file_name, size_bytes, site_id, created_at, uploaded_at: created_at, document_extraction: extraction }] : []),
    },
    originals: backupOriginalSchema.array().parse(documents),
    unavailable: [],
  };
}
