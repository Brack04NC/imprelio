import 'server-only';
import type { database } from './backend';
import type { VehicleAssignment, VehicleAssignmentAction, VehicleSubject } from './vehicle-assignments';
import { VehicleAssignmentConflict, VehicleCalendarBookingConflict } from './vehicle-assignments';
import { scheduleBlockFailure } from './schedule-block';
import { maintenanceBookingError } from './vehicle-maintenance';

type Database = Awaited<ReturnType<typeof database>>;
type AssignmentRow = Omit<VehicleAssignment, 'site_id'> & { site_id?: string | null };
const pageSize = 500;
const assignmentColumns = 'id,vehicle_id,assignee_id,periods,updated_at';
const subjectColumns = 'id,title,kind,status,fields,archived';

export function isVehicleAssignmentsMigrationMissing(error: unknown) {
  const code = (error as { code?: string } | null)?.code;
  return code === '42P01' || code === 'PGRST205' || code === 'PGRST202';
}

function isAssignmentColumnMissing(error: { code: string } | null) {
  return error?.code === '42703' || error?.code === 'PGRST204';
}

function normalizeAssignment(assignment: AssignmentRow): VehicleAssignment {
  const { id, vehicle_id, assignee_id, site_id = null, periods, updated_at, booked_by } = assignment;
  return { id, vehicle_id, assignee_id, site_id, periods, updated_at, booked_by };
}

export async function readVehicleAssignmentList(db: Database, organization: string, vehicle?: string) {
  const assignments: VehicleAssignment[] = [];
  let columns = assignmentColumns + ',site_id,booked_by';
  const readPage = (columns: string, offset: number) => {
    const query = db.from('vehicle_assignments').select(columns).eq('organization_id', organization);
    if (vehicle) query.eq('vehicle_id', vehicle);
    return query.order('id').range(offset, offset + pageSize - 1);
  };
  for (let offset = 0; ; offset += pageSize) {
    let page = await readPage(columns, offset);
    if (offset === 0 && isAssignmentColumnMissing(page.error)) {
      columns = assignmentColumns + ',site_id';
      page = await readPage(columns, offset);
      if (isAssignmentColumnMissing(page.error)) {
        columns = assignmentColumns;
        page = await readPage(columns, offset);
      }
    }
    if (page.error) throw page.error;
    assignments.push(...(page.data as unknown as AssignmentRow[]).map(normalizeAssignment));
    if (page.data.length < pageSize) return { assignments, supportsSiteAssignment: columns !== assignmentColumns };
  }
}

export async function readVehicleAssignments(db: Database, organization: string) {
  return (await readVehicleAssignmentList(db, organization)).assignments;
}

async function readSubjects(db: Database, organization: string, kind: 'vehicle' | 'assignee') {
  if (kind === 'assignee') {
    const read = (offset: number) => db.rpc('imprelio_assignment_subjects', { org: organization })
      .order('id').range(offset, offset + pageSize - 1);
    const first = await read(0);
    if (!first.error) {
      const records: VehicleSubject[] = first.data;
      for (let offset = pageSize; records.length === offset; offset += pageSize) {
        const next = await read(offset);
        if (next.error) throw next.error;
        records.push(...next.data);
      }
      return records;
    }
    if (!['PGRST202', '42883'].includes(first.error.code)) throw first.error;
  }
  const records: VehicleSubject[] = [];
  for (let offset = 0; ; offset += pageSize) {
    const base = db.from('operation_records').select(subjectColumns).eq('organization_id', organization);
    const query = kind === 'vehicle' ? base.eq('kind', 'article').eq('fields->>category', 'vehicles')
      : base.in('kind', ['employee', 'worker', 'crew']);
    const { data, error } = await query.order('id').range(offset, offset + pageSize - 1);
    if (error) throw error;
    records.push(...data as VehicleSubject[]);
    if (data.length < pageSize) return records;
  }
}

export async function readVehicleSubjects(db: Database, organization: string) {
  const [vehicles, assignees] = await Promise.all([readSubjects(db, organization, 'vehicle'), readSubjects(db, organization, 'assignee')]);
  return [...vehicles, ...assignees];
}

export function readVehicleAssignees(db: Database, organization: string) {
  return readSubjects(db, organization, 'assignee');
}

export async function writeVehicleAssignment(db: Database, organization: string, action: VehicleAssignmentAction) {
  const args = { org: organization, payload: action };
  let { data, error } = await db.rpc('imprelio_vehicle_assignment_write_v3', args);
  if (error?.code === 'PGRST202' || error?.code === '42883') {
    if (action.action === 'save' && action.site_id && action.assignee_id)
      throw new Error('Applica la migrazione 049 in Supabase per assegnare un mezzo a un cantiere con un utilizzatore.');
    ({ data, error } = await db.rpc('imprelio_vehicle_assignment_write_v2', args));
  }
  if (!error) return data ? normalizeAssignment(data as AssignmentRow) : null;
  if (isVehicleAssignmentsMigrationMissing(error) || error.code === '42883') throw new Error('Applica la migrazione 024 in Supabase per salvare i periodi dei veicoli.');
  if (error.code === 'PT409') throw new VehicleAssignmentConflict();
  const block = scheduleBlockFailure(error);
  if (block?.resource_kind === 'vehicle' && block.reason === 'occupied') throw new VehicleCalendarBookingConflict(block);
  if (error.code === '23P01') throw new Error(/manutenzione/i.test(error.message)
    ? maintenanceBookingError
    : 'Il veicolo è già assegnato in una delle fasce selezionate.');
  if (error.code === 'P0002' || error.code === '23503') throw new Error('Il veicolo o il destinatario selezionato non è più disponibile.');
  if (error.code === '42501') throw new Error('L’azienda non è accessibile con questo profilo.');
  if (error.code === '22023') {
    if (action.action === 'save' && action.site_id) {
      const { error: siteError } = await db.from('vehicle_assignments').select('site_id').eq('organization_id', organization).limit(1);
      if (isAssignmentColumnMissing(siteError)) throw new Error('Aggiorna il database per assegnare un veicolo direttamente a un cantiere.');
    }
    throw new Error('Controlla le date e i periodi inseriti.');
  }
  throw new Error('Salvataggio non riuscito. Riprova.');
}
