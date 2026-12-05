import { localAttendanceRange } from './attendance-demo.ts';
import { readLocalCrewMemberships } from './crew-memberships-demo.ts';
import { readLocalWeeklyEquipment, verifyLocalProgrammeConflicts, verifyLocalProgrammeEquipment, verifyLocalProgrammeVehicle,
  verifyLocalProgrammeStaffSelection, weeklyEquipmentKey, withLocalScheduleLock } from './demo-program-conflicts.ts';
import { getDemo } from './demo.ts';
import { getWarehouseAvailability, isVehicleArticle, parseStockQuantity } from './operation-resources.ts';
import { demoSiteOptions, localOperations } from './operations-demo.ts';
import { putSiteStaffDay, removeSiteStaffDay, type SiteStaffAssignment, type SiteStaffAssignmentAction,
  type SiteStaffPeriod } from './site-staff-assignments.ts';
import {
  readLocalCompanySiteStaffAssignments, siteStaffAssignmentsKey, writeLocalSiteStaffAssignments,
} from './site-staff-assignments-demo.ts';
import { localVehicleAssignments, prepareLocalVehicleAssignment, updateLocalVehicleAssignment, validateVehicleAssignment,
  vehicleAssignmentsKey } from './vehicle-assignments.ts';
import { periodsOverlap } from './vehicle-periods.ts';
import {
  isWeeklyVehicleDay, validateWeeklyProgramAction, weeklyDayPeriods, weeklyTimeSlots, weeklyStaffPeriods, weeklyProgramSelection, weeklyStaffCovers,
  type WeeklyProgramAction, type WeeklyProgramData,
} from './weekly-program.ts';

export { readLocalWeeklyEquipment, weeklyEquipmentKey };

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
  const balances = getWarehouseAvailability(warehouse, today);
  const stockByDay = week.days.map(day => [day, getWarehouseAvailability(warehouse, day)] as const);
  const articles = warehouse.flatMap(record => {
    if (record.kind !== 'article') return [];
    const available = !record.archived && record.status === 'active' && record.fields.category === 'equipment';
    if (!available && !linkedArticles.has(record.id)) return [];
    return [{ id: record.id, title: record.title, unit: record.fields.unit ?? '',
      quantity: warehouseQuantity(balances.get(record.id) ?? 0n), available,
      quantities_by_day: Object.fromEntries(stockByDay.map(([day, stock]) => [day, warehouseQuantity(stock.get(record.id) ?? 0n)])) }];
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
  const active = new Map(people.filter(person => !person.archived).map(person => [person.id, person.kind]));
  const absences = localAttendanceRange(today, week.weekStart, week.weekEnd).filter(entry => entry.kind !== 'work');
  const memberships = new Map(staff.filter(row => active.get(row.assignee_id) === 'crew')
    .map(row => [row.assignee_id, readLocalCrewMemberships(today, row.assignee_id)]));
  const staffAvailability = week.days.flatMap(date => {
    const roster = staff.flatMap(row => {
      const periods = weeklyStaffPeriods(row, date).map(period => ({ ...period, start_date: date, end_date: date }));
      if (!periods.length || !active.has(row.assignee_id)) return [];
      const crew = memberships.get(row.assignee_id);
      const members = crew ? crew.filter(member => active.has(member.person_id) && member.start_date <= date
        && (!member.end_date || member.end_date >= date)).map(member => member.person_id) : [row.assignee_id];
      return [{ row, periods, members }];
    });
    return roster.flatMap(({ row, periods, members }) => {
      const absent = absences.some(entry => entry.work_date === date && members.includes(entry.person_id) && periods.some(period => periodsOverlap(period, {
        start_date: date, end_date: date, start_time: entry.start_time ?? undefined, end_time: entry.end_time ?? undefined,
      })));
      const parallel = roster.some(other => other.row.site_id !== row.site_id && other.members.some(id => members.includes(id))
        && periods.some(period => other.periods.some(slot => periodsOverlap(period, slot))));
      return absent || parallel ? [{ assignment_id: row.id, work_date: date, absent, parallel }] : [];
    });
  });
  return { weekStart: week.weekStart, weekEnd: week.weekEnd, sites, assignees, staff, equipment, articles, vehicles, vehicleAssignments, staffAvailability };
}

type StaffAction = Extract<WeeklyProgramAction, { action: 'staff_save' | 'staff_remove' }>;
type StaffEdit = Extract<WeeklyProgramAction, { action: 'staff_edit' }>;
type StaffWithResources = Extract<WeeklyProgramAction, { action: 'staff_with_resources' }>;
type EquipmentAction = Extract<WeeklyProgramAction, { action: 'equipment_save' | 'equipment_remove' }>;
type VehicleAction = Extract<WeeklyProgramAction, { action: 'vehicle_save' | 'vehicle_remove' }>;

const stale = () => new Error('Il Programma è cambiato. Aggiorna la settimana prima di riprovare.');

function staffChange(current: SiteStaffAssignment | undefined, site_id: string, assignee_id: string,
  periods: SiteStaffPeriod[]): SiteStaffAssignmentAction {
  if (!periods.length && current) return { action: 'remove', id: current.id, site_id, expected_updated_at: current.updated_at };
  return {
    action: 'save', id: current?.id ?? crypto.randomUUID(), site_id, assignee_id,
    expected_updated_at: current?.updated_at ?? null, periods,
  };
}

function putWeeklyStaffDay(periods: readonly SiteStaffPeriod[], day: string, times: Parameters<typeof weeklyTimeSlots>[0]) {
  const slots = weeklyTimeSlots(times);
  if (!slots.length) return putSiteStaffDay(periods, day);
  return [...periods, ...slots.map(slot => ({ start_date: day, end_date: day, ...slot }))]
    .sort((a, b) => a.start_date.localeCompare(b.start_date) || (a.start_time ?? '').localeCompare(b.start_time ?? ''));
}

function writeWeeklyStaff(today: string, actions: readonly StaffAction[], beforeSave?: () => void) {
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
    if (!knownSites.has(site_id)) throw new Error('Il cantiere o la risorsa non è più disponibile.');
    if (!activeAssignees.has(assignee_id)) {
      if (action === 'staff_save') verifyLocalProgrammeStaffSelection(today, entries[0]);
      throw new Error('Il cantiere o la risorsa non è più disponibile.');
    }
    const current = assignments.find(row => row.site_id === site_id && row.assignee_id === assignee_id);
    const add = action === 'staff_save';
    const changed = entries.filter(row => Boolean(current && weeklyStaffCovers(current, row.work_date)) !== add);
    if (!changed.length) continue;
    if ((!add || expected_updated_at !== null) && expected_updated_at !== (current?.updated_at ?? null)) throw stale();
    let periods = current?.periods ?? [];
    for (const row of changed) {
      if (row.action === 'staff_save') {
        if (!weeklyStaffCovers({ periods }, row.work_date)) {
          periods = putWeeklyStaffDay(periods, row.work_date, row);
        }
      } else {
        periods = removeSiteStaffDay(periods, row.work_date);
      }
    }
    changes.push(staffChange(current, site_id, assignee_id, periods));
  }
  writeLocalSiteStaffAssignments(today, changes, beforeSave, false);
}

function writeWeeklyStaffEdit(today: string, input: StaffEdit, beforeSave: () => void) {
  const { assignments, assignees } = readLocalCompanySiteStaffAssignments(today);
  const source = assignments.find(row => row.site_id === input.previous_site_id && row.assignee_id === input.previous_assignee_id);
  const original = source ? weeklyStaffPeriods(source, input.previous_work_date) : [];
  if (!source || !original.length) throw stale();
  const sameEntry = source.site_id === input.site_id && source.assignee_id === input.assignee_id;
  const sameDay = input.previous_work_date === input.work_date;
  if (sameEntry && sameDay && JSON.stringify(original.map(slot => ({ start_time: slot.start_time, end_time: slot.end_time }))) ===
    JSON.stringify(weeklyDayPeriods(input.work_date, input).map(slot => ({ start_time: slot.start_time, end_time: slot.end_time })))) {
    beforeSave();
    return;
  }
  if (source.updated_at !== input.expected_updated_at) throw stale();
  if (!getDemo(today).sites.some(row => row.id === input.site_id)) throw new Error('Il cantiere o la risorsa non è più disponibile.');
  if (!assignees.some(row => row.id === input.assignee_id && !row.archived)) verifyLocalProgrammeStaffSelection(today, input);
  const destination = sameEntry ? source : assignments.find(row => row.site_id === input.site_id && row.assignee_id === input.assignee_id);
  if (!(sameEntry && sameDay) && destination && weeklyStaffCovers(destination, input.work_date)) {
    throw new Error('La persona o la squadra è già in programma nel cantiere per quel giorno.');
  }
  const sourcePeriods = removeSiteStaffDay(source.periods, input.previous_work_date);
  const destinationPeriods = putWeeklyStaffDay(sameEntry ? sourcePeriods : destination?.periods ?? [], input.work_date, input);
  const changes = [staffChange(destination, input.site_id, input.assignee_id, destinationPeriods)];
  if (!sameEntry) changes.unshift(staffChange(source, source.site_id, source.assignee_id, sourcePeriods));
  writeLocalSiteStaffAssignments(today, changes, beforeSave, false);
}

function planningRoster(today: string, siteId: string, day: string) {
  if (!getDemo(today).sites.some(row => row.id === siteId)) throw new Error('Il cantiere non è più disponibile.');
  const { assignments, assignees } = readLocalCompanySiteStaffAssignments(today);
  const active = new Set(assignees.filter(row => !row.archived).map(row => row.id));
  return assignments.filter(row => row.site_id === siteId && active.has(row.assignee_id) && weeklyStaffCovers(row, day))
    .map(row => row.assignee_id);
}

function writeWeeklyEquipment(today: string, input: EquipmentAction, beforeSave?: () => void) {
  const rows = readLocalWeeklyEquipment();
  const current = rows.find(row => row.id === input.id);
  if (input.action === 'equipment_remove') {
    if (!current) return;
    if (current.updated_at !== input.expected_updated_at) throw stale();
    localStorage.setItem(weeklyEquipmentKey, JSON.stringify(rows.filter(row => row.id !== input.id)));
    return;
  }
  const { action: _, expected_updated_at, confirm_conflicts: __, ...rawData } = input;
  const slots = weeklyTimeSlots(input);
  const data = { ...rawData, start_time: slots[0]?.start_time ?? null, end_time: slots[0]?.end_time ?? null,
    time_slots: slots.length > 1 ? slots : null };
  if (!planningRoster(today, data.site_id, data.work_date).includes(data.assignee_id)) {
    verifyLocalProgrammeStaffSelection(today, input);
    throw new Error('Assegna prima la persona o la squadra a questo cantiere nella giornata scelta.');
  }
  if (current && current.site_id === data.site_id && current.assignee_id === data.assignee_id
    && current.work_date === data.work_date && current.article_id === data.article_id
    && JSON.stringify(weeklyTimeSlots(current)) === JSON.stringify(slots)
    && parseStockQuantity(current.quantity) === parseStockQuantity(data.quantity)) {
    verifyLocalProgrammeEquipment(today, input);
    beforeSave?.();
    return;
  }
  if ((current?.updated_at ?? null) !== expected_updated_at) throw stale();
  if (rows.some(row => row.id !== data.id && row.site_id === data.site_id && row.assignee_id === data.assignee_id
    && row.work_date === data.work_date && row.article_id === data.article_id))
    throw new Error('Questa attrezzatura è già assegnata alla risorsa per questa giornata e cantiere. Modifica la quantità esistente.');
  verifyLocalProgrammeEquipment(today, input);
  const updated_at = new Date(Math.max(Date.now(), current ? Date.parse(current.updated_at) + 1 : 0)).toISOString();
  beforeSave?.();
  localStorage.setItem(weeklyEquipmentKey, JSON.stringify([{ ...data, updated_at }, ...rows.filter(row => row.id !== input.id)]));
}

function writeWeeklyVehicle(today: string, input: VehicleAction, actorName?: string, beforeSave?: () => void) {
  const current = localVehicleAssignments(today).find(row => row.id === input.id);
  const originalDay = input.action === 'vehicle_save' ? input.previous_work_date ?? input.work_date : input.work_date;
  const sameRequestedPeriod = input.action === 'vehicle_save' &&
    JSON.stringify(current?.periods) === JSON.stringify(weeklyDayPeriods(input.work_date, input));
  if (current && (!current.site_id || (!isWeeklyVehicleDay(current.periods, originalDay) && !sameRequestedPeriod)))
    throw new Error('Per modificare questo periodo, apri Assegnazioni veicoli.');
  const { id, expected_updated_at } = input;
  if (input.action === 'vehicle_remove') {
    updateLocalVehicleAssignment(today, { action: 'remove', id, expected_updated_at });
    return;
  }
  const { site_id, assignee_id, vehicle_id, work_date, start_time, end_time } = input;
  const roster = planningRoster(today, site_id, work_date);
  if (!assignee_id) throw new Error('Seleziona la persona o squadra a cui assegnare il veicolo.');
  verifyLocalProgrammeVehicle(today, input);
  const action = validateVehicleAssignment({
    action: 'save', id, site_id, assignee_id, vehicle_id, expected_updated_at,
    periods: weeklyDayPeriods(work_date, input),
  });
  const prepared = prepareLocalVehicleAssignment(today, action, actorName);
  if (input.add_staff && !roster.length) {
    const previousStaff = localStorage.getItem(siteStaffAssignmentsKey);
    writeWeeklyStaff(today, [{ action: 'staff_save', site_id, assignee_id, work_date, ...(input.time_slots?.length ? { time_slots: input.time_slots } : { start_time, end_time }), expected_updated_at: null }], beforeSave);
    try {
      if (prepared.rows) localStorage.setItem(vehicleAssignmentsKey, JSON.stringify(prepared.rows));
    } catch (error) {
      if (previousStaff === null) localStorage.removeItem(siteStaffAssignmentsKey);
      else localStorage.setItem(siteStaffAssignmentsKey, previousStaff);
      throw error;
    }
    return;
  }
  if (input.add_staff && prepared.rows) throw new Error('Il personale del cantiere è cambiato. Aggiorna la settimana e scegli chi è già in programma.');
  if (!roster.includes(assignee_id)) throw new Error('Assegna prima la persona o la squadra a questo cantiere nella giornata scelta.');
  beforeSave?.();
  if (prepared.rows) localStorage.setItem(vehicleAssignmentsKey, JSON.stringify(prepared.rows));
}

function writeWeeklyStaffWithResources(today: string, { entries, equipment, equipment_items, vehicle }: StaffWithResources,
  actorName: string | undefined, beforeSave: () => void) {
  const { site_id, work_date } = entries[0];
  const time_slots = weeklyTimeSlots(entries[0]);
  const target = { site_id, work_date, time_slots, expected_updated_at: null };
  const saved: { key: string; before: string | null; after: string | null }[] = [];
  function write(key: string, update: () => void) {
    const before = localStorage.getItem(key);
    update();
    const after = localStorage.getItem(key);
    if (after !== before) saved.push({ key, before, after });
  }
  try {
    write(siteStaffAssignmentsKey, () => writeWeeklyStaff(today, entries));
    const { assignments } = readLocalCompanySiteStaffAssignments(today);
    const expectedSlots = JSON.stringify(time_slots);
    for (const { assignee_id } of entries) {
      const current = assignments.find(row => row.site_id === site_id && row.assignee_id === assignee_id);
      const scheduled = current ? weeklyStaffPeriods(current, work_date) : [];
      if (!scheduled.length || JSON.stringify(scheduled.flatMap(weeklyTimeSlots)) !== expectedSlots) throw stale();
    }
    for (const item of equipment_items ?? (equipment ? [equipment] : [])) {
      write(weeklyEquipmentKey, () => writeWeeklyEquipment(today, { action: 'equipment_save', ...target, ...item }));
    }
    if (vehicle) write(vehicleAssignmentsKey, () => writeWeeklyVehicle(today, { action: 'vehicle_save', ...target, ...vehicle }, actorName));
    beforeSave();
  } catch (error) {
    for (const { key, before, after } of saved.reverse()) {
      // Without Web Locks a different tab can replace a value before we roll back.
      if (localStorage.getItem(key) !== after) continue;
      if (before === null) localStorage.removeItem(key);
      else localStorage.setItem(key, before);
    }
    throw error;
  }
}

export async function writeLocalWeeklyProgram(today: string, input: unknown, actorName?: string): Promise<void> {
  const action = validateWeeklyProgramAction(input);
  let revertExclusions: (() => void) | undefined;
  const checkSchedule = () => { revertExclusions = verifyLocalProgrammeConflicts(today, action); };
  let storageKey;
  let write: () => void;
  switch (action.action) {
    case 'staff_save':
    case 'staff_remove':
    case 'staff_batch': {
      storageKey = siteStaffAssignmentsKey;
      write = () => writeWeeklyStaff(today, action.action === 'staff_batch' ? action.entries : [action], checkSchedule);
      break;
    }
    case 'staff_with_resources': {
      storageKey = siteStaffAssignmentsKey;
      write = () => writeWeeklyStaffWithResources(today, action, actorName, checkSchedule);
      break;
    }
    case 'staff_edit': {
      storageKey = siteStaffAssignmentsKey;
      write = () => writeWeeklyStaffEdit(today, action, checkSchedule);
      break;
    }
    case 'equipment_save':
    case 'equipment_remove':
      storageKey = weeklyEquipmentKey;
      write = () => writeWeeklyEquipment(today, action, checkSchedule);
      break;
    case 'vehicle_save':
    case 'vehicle_remove':
      storageKey = vehicleAssignmentsKey;
      write = () => writeWeeklyVehicle(today, action, actorName, checkSchedule);
      break;
  }
  const commit = () => {
    try { write(); }
    catch (error) {
      revertExclusions?.();
      throw error;
    }
  };
  await withLocalScheduleLock(async () => {
    if (!globalThis.navigator?.locks) return commit();
    if (action.action === 'staff_with_resources') {
      await navigator.locks.request(siteStaffAssignmentsKey, async () => {
        await navigator.locks.request(weeklyEquipmentKey, async () => { await navigator.locks.request(vehicleAssignmentsKey, commit); });
      });
    } else if (action.action === 'vehicle_save' || action.action === 'equipment_save') {
      await navigator.locks.request(siteStaffAssignmentsKey, async () => { await navigator.locks.request(storageKey, commit); });
    } else {
      await navigator.locks.request(storageKey, commit);
    }
  });
}
