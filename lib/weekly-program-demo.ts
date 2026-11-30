import { getDemo } from './demo.ts';
import { getWarehouseAvailability, isVehicleArticle, parseStockQuantity } from './operation-resources.ts';
import { demoSiteOptions, localOperations } from './operations-demo.ts';
import type { SiteStaffAssignmentAction } from './site-staff-assignments.ts';
import {
  readLocalCompanySiteStaffAssignments, siteStaffAssignmentsKey, writeLocalSiteStaffAssignments,
} from './site-staff-assignments-demo.ts';
import { localVehicleAssignments, updateLocalVehicleAssignment, vehicleAssignmentsKey } from './vehicle-assignments.ts';
import { periodsOverlap } from './vehicle-periods.ts';
import {
  isWeeklyVehicleDay, parseWeeklyProgramEquipment, updateWeeklyStaffDays, validateWeeklyProgramAction, weeklyProgramSelection, weeklyStaffCovers,
  type WeeklyProgramAction, type WeeklyProgramData, type WeeklyProgramEquipment,
} from './weekly-program.ts';

export const weeklyEquipmentKey = 'imprelio-weekly-equipment-v1';

export function readLocalWeeklyEquipment(): WeeklyProgramEquipment[] {
  const serialized = localStorage.getItem(weeklyEquipmentKey);
  if (serialized === null) return [];
  try {
    return parseWeeklyProgramEquipment(JSON.parse(serialized));
  } catch {
    throw new Error('Impossibile leggere le attrezzature programmate della demo.');
  }
}

function warehouseQuantity(balance: bigint) {
  const sign = balance < 0n ? '-' : '';
  const magnitude = balance < 0n ? -balance : balance;
  const fraction = (magnitude % 1000n).toString().padStart(3, '0');
  return `${sign}${magnitude / 1000n}.${fraction}`;
}

export function readLocalWeeklyProgram(today: string, weekStart: string): WeeklyProgramData {
  const week = weeklyProgramSelection(weekStart, today);
  const knownSites = new Map(getDemo(today).sites.map(site => [site.id, site]));
  const sites = demoSiteOptions(today, true).map(site => ({ ...site, status: knownSites.get(site.id)?.status }));
  const warehouse = localOperations(today, 'magazzino');
  const records = new Map(warehouse.map(record => [record.id, record]));
  const { assignees: people, assignments } = readLocalCompanySiteStaffAssignments(today);
  const assigneeIds = new Set(people.map(assignee => assignee.id));
  const inWeek = (day: string) => day >= week.weekStart && day <= week.weekEnd;
  const equipment = readLocalWeeklyEquipment().filter(row => inWeek(row.work_date)
    && knownSites.has(row.site_id) && assigneeIds.has(row.assignee_id) && records.has(row.article_id));
  const linkedArticles = new Set(equipment.map(row => row.article_id));
  const balances = getWarehouseAvailability(warehouse);
  const articles = warehouse.flatMap(record => {
    if (record.kind !== 'article') return [];
    const available = !record.archived && record.status === 'active' && record.fields.category === 'equipment';
    if (!available && !linkedArticles.has(record.id)) return [];
    return [{ id: record.id, title: record.title, unit: record.fields.unit ?? '',
      quantity: warehouseQuantity(balances.get(record.id) ?? 0n), available }];
  });
  const vehicleAssignments = localVehicleAssignments(today).filter(row => records.has(row.vehicle_id)
    && (!row.site_id || knownSites.has(row.site_id)) && (!row.assignee_id || assigneeIds.has(row.assignee_id))
    && row.periods.some(period => periodsOverlap(period, { start_date: week.weekStart, end_date: week.weekEnd })));
  const linkedVehicles = new Set(vehicleAssignments.map(row => row.vehicle_id));
  const vehicles = warehouse.filter(record => record.kind === 'article'
    && ((!record.archived && isVehicleArticle(record)) || linkedVehicles.has(record.id)))
    .map(({ id, title, status, fields, archived }) => ({ id, title, status, fields, archived, kind: 'article' as const }));
  const staff = assignments.flatMap(row => {
    const periods = row.periods.filter(period => period.start_date <= week.weekEnd && period.end_date >= week.weekStart);
    return periods.length ? [{ ...row, periods }] : [];
  });
  const linkedAssignees = new Set([...staff, ...equipment, ...vehicleAssignments].map(row => row.assignee_id));
  const assignees = people.filter(row => !row.archived || linkedAssignees.has(row.id));
  return { weekStart: week.weekStart, weekEnd: week.weekEnd, sites, assignees, staff, equipment, articles, vehicles, vehicleAssignments };
}

type StaffAction = Extract<WeeklyProgramAction, { action: 'staff_save' | 'staff_remove' }>;
type EquipmentAction = Extract<WeeklyProgramAction, { action: 'equipment_save' | 'equipment_remove' }>;
type VehicleAction = Extract<WeeklyProgramAction, { action: 'vehicle_save' | 'vehicle_remove' }>;

const stale = () => new Error('Il Programma è cambiato. Aggiorna la settimana prima di riprovare.');

function writeWeeklyStaff(today: string, actions: readonly StaffAction[]) {
  const { assignments, assignees } = readLocalCompanySiteStaffAssignments(today);
  const knownSites = new Set(getDemo(today).sites.map(site => site.id));
  const activeAssignees = new Set(assignees.filter(row => !row.archived).map(row => row.id));
  const grouped = new Map<string, StaffAction[]>();
  for (const row of actions) {
    const key = row.site_id + '/' + row.assignee_id;
    const entries = grouped.get(key);
    if (entries) entries.push(row);
    else grouped.set(key, [row]);
  }
  const changes: SiteStaffAssignmentAction[] = [];
  for (const entries of grouped.values()) {
    const { action, site_id, assignee_id, expected_updated_at } = entries[0];
    if (entries.some(row => row.expected_updated_at !== expected_updated_at)) throw stale();
    if (!knownSites.has(site_id) || !activeAssignees.has(assignee_id)) throw new Error('Il cantiere o la risorsa non è più disponibile.');
    const current = assignments.find(row => row.site_id === site_id && row.assignee_id === assignee_id);
    const add = action === 'staff_save';
    const changed = entries.filter(row => Boolean(current && weeklyStaffCovers(current, row.work_date)) !== add);
    if (!changed.length) continue;
    if ((!add || expected_updated_at !== null) && expected_updated_at !== (current?.updated_at ?? null)) throw stale();
    const periods = updateWeeklyStaffDays(current?.periods ?? [], changed.map(row => row.work_date), add);
    if (periods.length) {
      changes.push({
        action: 'save', id: current?.id ?? crypto.randomUUID(), site_id, assignee_id,
        expected_updated_at: current?.updated_at ?? null, periods,
      });
    } else if (current) changes.push({ action: 'remove', id: current.id, site_id, expected_updated_at: current.updated_at });
  }
  writeLocalSiteStaffAssignments(today, changes);
}

function requirePlanningTarget(today: string, siteId: string, assigneeId: string | null, day: string) {
  if (!getDemo(today).sites.some(row => row.id === siteId)) throw new Error('Il cantiere non è più disponibile.');
  if (!assigneeId) return;
  const { assignments, assignees } = readLocalCompanySiteStaffAssignments(today);
  if (!assignees.some(row => row.id === assigneeId && !row.archived)
    || !assignments.some(row => row.site_id === siteId && row.assignee_id === assigneeId && weeklyStaffCovers(row, day))) {
    throw new Error('Assegna prima la persona o la squadra a questo cantiere nella giornata scelta.');
  }
}

function writeWeeklyEquipment(today: string, input: EquipmentAction) {
  const rows = readLocalWeeklyEquipment();
  const current = rows.find(row => row.id === input.id);
  if (input.action === 'equipment_remove') {
    if (!current) return;
    if (current.updated_at !== input.expected_updated_at) throw stale();
    localStorage.setItem(weeklyEquipmentKey, JSON.stringify(rows.filter(row => row.id !== input.id)));
    return;
  }
  const { action: _, expected_updated_at, ...data } = input;
  requirePlanningTarget(today, data.site_id, data.assignee_id, data.work_date);
  const article = localOperations(today, 'magazzino').find(row => row.id === data.article_id);
  if (article?.kind !== 'article' || article.archived || article.status !== 'active' || article.fields.category !== 'equipment')
    throw new Error('L’attrezzatura selezionata non è disponibile.');
  if (current && current.site_id === data.site_id && current.assignee_id === data.assignee_id
    && current.work_date === data.work_date && current.article_id === data.article_id
    && parseStockQuantity(current.quantity) === parseStockQuantity(data.quantity)) return;
  if ((current?.updated_at ?? null) !== expected_updated_at) throw stale();
  if (rows.some(row => row.id !== data.id && row.site_id === data.site_id && row.assignee_id === data.assignee_id
    && row.work_date === data.work_date && row.article_id === data.article_id))
    throw new Error('Questa attrezzatura è già assegnata alla risorsa per questa giornata e cantiere. Modifica la quantità esistente.');
  const updated_at = new Date(Math.max(Date.now(), current ? Date.parse(current.updated_at) + 1 : 0)).toISOString();
  localStorage.setItem(weeklyEquipmentKey, JSON.stringify([{ ...data, updated_at }, ...rows.filter(row => row.id !== input.id)]));
}

function writeWeeklyVehicle(today: string, input: VehicleAction) {
  const current = localVehicleAssignments(today).find(row => row.id === input.id);
  if (current && (!current.site_id || !isWeeklyVehicleDay(current.periods, input.work_date)))
    throw new Error('Per modificare questo periodo, apri Assegnazioni veicoli.');
  const { id, expected_updated_at } = input;
  if (input.action === 'vehicle_remove') {
    updateLocalVehicleAssignment(today, { action: 'remove', id, expected_updated_at });
    return;
  }
  const { site_id, assignee_id, vehicle_id, work_date } = input;
  requirePlanningTarget(today, site_id, assignee_id, work_date);
  updateLocalVehicleAssignment(today, {
    action: 'save', id, site_id, assignee_id, vehicle_id, expected_updated_at,
    periods: [{ start_date: work_date, end_date: work_date }],
  });
}

export async function writeLocalWeeklyProgram(today: string, input: unknown): Promise<void> {
  const action = validateWeeklyProgramAction(input);
  let storageKey;
  let write: () => void;
  switch (action.action) {
    case 'staff_save':
    case 'staff_remove':
    case 'staff_batch': {
      storageKey = siteStaffAssignmentsKey;
      write = () => writeWeeklyStaff(today, action.action === 'staff_batch' ? action.entries : [action]);
      break;
    }
    case 'equipment_save':
    case 'equipment_remove':
      storageKey = weeklyEquipmentKey;
      write = () => writeWeeklyEquipment(today, action);
      break;
    case 'vehicle_save':
    case 'vehicle_remove':
      storageKey = vehicleAssignmentsKey;
      write = () => writeWeeklyVehicle(today, action);
      break;
  }
  if (globalThis.navigator?.locks) await navigator.locks.request(storageKey, write);
  else write();
}
