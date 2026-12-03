import { localAttendanceRange } from './attendance-demo.ts';
import { crewMembershipCovers } from './crew-memberships.ts';
import { readLocalCrewMemberships } from './crew-memberships-demo.ts';
import { demoKey, getDemo, getDemoBacking, updateDemo } from './demo.ts';
import type { Action, Job } from './domain.ts';
import { getWarehouseAvailability, parseStockQuantity } from './operation-resources.ts';
import { localOperations } from './operations-demo.ts';
import { ScheduleBlockError } from './schedule-block.ts';
import { ScheduleConflictError, type ScheduleConflict } from './schedule-conflicts.ts';
import { readLocalCompanySiteStaffAssignments } from './site-staff-assignments-demo.ts';
import { isDemoTrashed } from './trash-demo.ts';
import { localVehicleAssignments } from './vehicle-assignments.ts';
import { vehicleMaintenance } from './vehicle-maintenance.ts';
import { periodsOverlap, vehiclePeriodEnd, vehiclePeriodStart, type VehiclePeriod } from './vehicle-periods.ts';
import { parseWeeklyProgramEquipment, weeklyDayPeriods, type WeeklyProgramAction, type WeeklyProgramEquipment,
  type WeeklyProgramHours } from './weekly-program.ts';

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

const demoScheduleLock = 'imprelio-demo-schedule-v1';
export async function withLocalScheduleLock(write: () => void | Promise<void>) {
  if (globalThis.navigator?.locks) {
    await navigator.locks.request(demoScheduleLock, async () => { await write(); });
  } else {
    await write();
  }
}

type ResourceKind = ScheduleConflict['resource_kind'];
type Resource = { kind: ResourceKind; title: string; selectable: boolean; archived: boolean };
type Source = ScheduleConflict['source'];
type Booking = {
  source: Source;
  id: string;
  site: string | null;
  resources: readonly string[];
  periods: readonly VehiclePeriod[];
};
type Request = Pick<Booking, 'site' | 'resources' | 'periods'> & { date: string };

function context(today: string) {
  const store = getDemo(today);
  const sites = new Map(store.sites.map(site => [site.id, site.name]));
  const subjects = [...localOperations(today, 'personale'), ...localOperations(today, 'magazzino')];
  const resources = new Map<string, Resource>();
  const memberships = new Map<string, ReturnType<typeof readLocalCrewMemberships>>();
  for (const row of subjects) {
    const { title, archived, status } = row;
    const subject = { title, archived, selectable: !archived && status === 'active' };
    if (row.kind === 'employee' || row.kind === 'worker') resources.set(row.id, { ...subject, kind: 'person' });
    if (row.kind === 'crew') resources.set(row.id, { ...subject, kind: 'crew', selectable: !archived && status !== 'unavailable' });
    if (row.kind === 'article' && row.fields.category === 'equipment') resources.set(row.id, { ...subject, kind: 'equipment' });
    if (row.kind === 'article' && row.fields.category === 'vehicles') resources.set(row.id, { ...subject, kind: 'vehicle' });
  }
  function expand(ids: readonly string[], day: string) {
    const expanded = new Set<string>();
    for (const id of ids) {
      const resource = resources.get(id);
      if (!resource) continue;
      expanded.add(id);
      if (resource.kind !== 'crew') continue;
      let members = memberships.get(id);
      if (!members) {
        members = readLocalCrewMemberships(today, id);
        memberships.set(id, members);
      }
      for (const member of members) {
        if (resources.get(member.person_id)?.kind === 'person' && crewMembershipCovers(member, day)) expanded.add(member.person_id);
      }
    }
    return expanded;
  }
  return { store, sites, resources, subjects, expand };
}
type DemoSchedule = ReturnType<typeof context>;

function calendarPeriod(job: Job): VehiclePeriod | null {
  const minute = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  const start = job.time?.slice(0, 5);
  const end = job.end_time?.slice(0, 5);
  if (!start || !end || !minute.test(start) || !minute.test(end) || start >= end) return null;
  return { start_date: job.due_date, end_date: job.due_date, start_time: start, end_time: end };
}

function calendarBookings(schedule: DemoSchedule, dates: Set<string>, except?: string): Booking[] {
  return schedule.store.jobs.flatMap(job => {
    if (job.id === except || !dates.has(job.due_date)) return [];
    const period = calendarPeriod(job);
    if (!period) return [];
    return [{ source: 'intervention', id: job.id, site: job.site_id, periods: [period],
      resources: [...(job.assignee_ids ?? []), ...(job.equipment_ids ?? []), ...(job.vehicle_ids ?? [])] }];
  });
}

function programmeBookings(today: string, schedule: DemoSchedule, day: string): Booking[] {
  const { assignments } = readLocalCompanySiteStaffAssignments(today);
  const equipment = readLocalWeeklyEquipment();
  const vehicles = localVehicleAssignments(today);
  return [
    ...assignments.map(row => ({ source: 'programme' as const, id: row.id, site: row.site_id, resources: [row.assignee_id], periods: row.periods })),
    ...equipment.filter(row => row.work_date === day && schedule.sites.has(row.site_id) && schedule.resources.has(row.assignee_id)).map(row => ({
      source: 'programme' as const, id: row.id, site: row.site_id, resources: [row.article_id], periods: weeklyDayPeriods(day, row),
    })),
    ...vehicles.filter(row => !row.site_id || schedule.sites.has(row.site_id)).map(row => ({
      source: 'programme' as const, id: row.id, site: row.site_id, resources: [row.vehicle_id], periods: row.periods,
    })),
  ];
}

function collisionKey({ source, source_id, resource_id, date, start_time, end_time, site_id }: ScheduleConflict) {
  return JSON.stringify([date, start_time, end_time, source, source_id, site_id, resource_id]);
}

function displayHours(period: VehiclePeriod, date: string) {
  if (!period.start_time && !period.end_time) return { start_time: null, end_time: null };
  const start_time = period.start_date === date ? period.start_time ?? null : '00:00';
  const end_time = period.end_date === date ? period.end_time ?? null : '24:00';
  return start_time === '00:00' && end_time === '24:00' ? { start_time: null, end_time: null } : { start_time, end_time };
}

function findConflicts(schedule: DemoSchedule, requests: readonly Request[], bookings: readonly Booking[]) {
  const distinct = new Map<string, ScheduleConflict>();
  for (const request of requests) {
    const selected = schedule.expand(request.resources, request.date);
    if (!selected.size) continue;
    for (const booking of bookings) {
      if (booking.site === request.site) continue;
      for (const period of booking.periods) {
        if (!request.periods.some(slot => periodsOverlap(slot, period))) continue;
        const shared = [...schedule.expand(booking.resources, request.date)].filter(id => selected.has(id));
        for (const id of shared) {
          const resource = schedule.resources.get(id)!;
          const conflict = { source: booking.source, source_id: booking.id, resource_id: id,
            resource_kind: resource.kind, resource_title: resource.title, site_id: booking.site,
            site_title: booking.site ? schedule.sites.get(booking.site) ?? 'Cantiere' : 'Senza cantiere',
            date: request.date, ...displayHours(period, request.date) };
          distinct.set(collisionKey(conflict), conflict);
        }
      }
    }
  }
  return [...distinct.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, conflict]) => conflict);
}

const confirmations = new Map<string, string>();
function requireConfirmation(action: { action: string; confirm_conflicts?: string }, conflicts: ScheduleConflict[]) {
  if (!conflicts.length) return;
  const key = JSON.stringify([{ ...action, confirm_conflicts: undefined }, conflicts]);
  const pending = confirmations.get(key);
  if (pending && pending === action.confirm_conflicts) {
    confirmations.delete(key);
    return;
  }
  const token = pending ?? crypto.randomUUID().replaceAll('-', '');
  if (confirmations.size >= 32) confirmations.delete(confirmations.keys().next().value!);
  confirmations.set(key, token);
  throw new ScheduleConflictError({ token, conflicts: conflicts.slice(0, 100), total: conflicts.length });
}

function programmeRequests(action: WeeklyProgramAction): Request[] {
  function request(entry: { site_id: string; work_date: string } & WeeklyProgramHours, resources: string[]): Request {
    return { site: entry.site_id, date: entry.work_date, resources, periods: weeklyDayPeriods(entry.work_date, entry) };
  }
  switch (action.action) {
    case 'staff_save':
    case 'staff_edit':
      return [request(action, [action.assignee_id])];
    case 'staff_batch':
      return action.entries.map(entry => request(entry, [entry.assignee_id]));
    case 'staff_with_resources':
      return [
        ...action.entries.map(entry => request(entry, [entry.assignee_id])),
        request(action.entries[0], [
          ...(action.equipment_items ?? (action.equipment ? [action.equipment] : [])).map(item => item.article_id),
          ...(action.vehicle ? [action.vehicle.vehicle_id] : []),
        ]),
      ];
    case 'equipment_save':
      return [request(action, [action.article_id])];
    case 'vehicle_save':
      return [request(action, action.add_staff && action.assignee_id ? [action.vehicle_id, action.assignee_id] : [action.vehicle_id])];
    default:
      return [];
  }
}

export function verifyLocalProgrammeConflicts(today: string, action: WeeklyProgramAction) {
  const requests = programmeRequests(action);
  if (!requests.length) return;
  const schedule = context(today);
  for (const request of requests) {
    const assignees = request.resources.filter(id => {
      const kind = schedule.resources.get(id)?.kind;
      return kind === 'person' || kind === 'crew';
    });
    checkAssignee(today, schedule, assignees, request.date, request.periods);
  }
  const jobs = calendarBookings(schedule, new Set(requests.map(request => request.date)));
  requireConfirmation(action, findConflicts(schedule, requests, jobs));
}

function checkAssignee(today: string, schedule: DemoSchedule, ids: readonly string[], day: string, periods: readonly VehiclePeriod[]) {
  const people = schedule.expand(ids, day);
  const entries = people.size ? localAttendanceRange(today, day, day) : [];
  for (const entry of entries) {
    const person = schedule.resources.get(entry.person_id);
    if (entry.kind === 'work' || !people.has(entry.person_id) || person?.kind !== 'person' || person.archived) continue;
    const absent = { start_date: day, end_date: day, start_time: entry.start_time ?? undefined, end_time: entry.end_time ?? undefined };
    if (periods.some(period => periodsOverlap(period, absent))) {
      throw new ScheduleBlockError({ resource_kind: 'person', reason: 'absence', resource_name: person.title, work_date: day,
        start_time: entry.start_time, end_time: entry.end_time, absence_kind: entry.kind });
    }
  }
  for (const id of ids) {
    const resource = schedule.resources.get(id);
    const assignee = resource?.kind === 'person' || resource?.kind === 'crew' ? resource : null;
    if (!assignee?.selectable) {
      throw new ScheduleBlockError({ resource_kind: 'person', reason: 'unavailable', work_date: day,
        resource_name: assignee?.title ?? 'Persona o squadra selezionata' });
    }
  }
}

function checkVehicle(schedule: DemoSchedule, id: string, day: string) {
  const vehicle = schedule.subjects.find(row => row.id === id);
  if (vehicle) {
    const maintenance = vehicleMaintenance(vehicle);
    if (maintenance && maintenance.start_date <= day && day <= maintenance.end_date) {
      throw new ScheduleBlockError({ resource_kind: 'vehicle', reason: 'maintenance', resource_name: vehicle.title, work_date: day,
        maintenance_from: maintenance.start_date, maintenance_to: maintenance.end_date });
    }
  }
  const resource = schedule.resources.get(id);
  if (resource?.kind !== 'vehicle' || !resource.selectable) {
    throw new ScheduleBlockError({ resource_kind: 'vehicle', reason: 'unavailable', work_date: day,
      resource_name: vehicle?.title ?? 'Veicolo' });
  }
}

type StockBooking = { id: string; site: string; source: Source; quantity: bigint; periods: VehiclePeriod[] };

function hasRoom(stock: bigint, request: StockBooking, bookings: StockBooking[]) {
  for (const window of request.periods) {
    const low = vehiclePeriodStart(window), high = vehiclePeriodEnd(window);
    const events = new Map<string, { site: string; source: Source; delta: bigint }[]>();
    for (const { site, quantity, source, periods } of [...bookings, request]) {
      for (const period of periods) {
        const start = vehiclePeriodStart(period), end = vehiclePeriodEnd(period);
        const from = start < low ? low : start, to = end > high ? high : end;
        if (from >= to) continue;
        for (const [time, delta] of [[from, quantity], [to, -quantity]] as const) {
          const change = { site, source, delta };
          const list = events.get(time);
          if (list) list.push(change);
          else events.set(time, [change]);
        }
      }
    }
    const use = new Map<string, Record<Source, bigint>>();
    for (const time of [...events.keys()].sort()) {
      if (time === high) break;
      for (const { site, source, delta } of events.get(time)!) {
        const total = use.get(site) ?? { programme: 0n, intervention: 0n };
        total[source] += delta;
        use.set(site, total);
      }
      // Programme and Calendar can describe the same equipment use on a site.
      // Count the larger commitment on each site at the same instant.
      const taken = [...use.values()].reduce((sum, site) => sum + (site.programme > site.intervention ? site.programme : site.intervention), 0n);
      if (taken > stock) return false;
    }
  }
  return true;
}

function checkEquipment(schedule: DemoSchedule, id: string, day: string, request: StockBooking) {
  const resource = schedule.resources.get(id);
  const resourceName = schedule.subjects.find(row => row.id === id)?.title ?? 'Attrezzatura';
  if (resource?.kind !== 'equipment' || !resource.selectable) {
    throw new ScheduleBlockError({ resource_kind: 'equipment', reason: 'unavailable', resource_name: resourceName, work_date: day });
  }
  const allocations: StockBooking[] = readLocalWeeklyEquipment().flatMap(row => {
    if (row.article_id !== id || row.work_date !== day || !schedule.sites.has(row.site_id) || !schedule.resources.has(row.assignee_id)
      || (request.source === 'programme' && row.id === request.id)) return [];
    return [{ id: row.id, site: row.site_id, source: 'programme', quantity: parseStockQuantity(row.quantity) ?? 0n,
      periods: weeklyDayPeriods(day, row) }];
  });
  const interventions: StockBooking[] = schedule.store.jobs.flatMap(row => {
    if (row.due_date !== day || !row.equipment_ids?.includes(id) || (request.source === 'intervention' && row.id === request.id)) return [];
    const period = calendarPeriod(row);
    return period ? [{ id: row.id, site: row.site_id, source: 'intervention', quantity: 1000n, periods: [period] }] : [];
  });
  const stock = getWarehouseAvailability(schedule.subjects).get(id) ?? 0n;
  if (!hasRoom(stock, request, [...allocations, ...interventions])) {
    throw new ScheduleBlockError({ resource_kind: 'equipment', reason: 'insufficient_stock', resource_name: resourceName, work_date: day,
      ...displayHours(request.periods[0], day) });
  }
}

type ProgrammeEquipmentSave = Extract<WeeklyProgramAction, { action: 'equipment_save' }>;
type ProgrammeVehicleSave = Extract<WeeklyProgramAction, { action: 'vehicle_save' }>;

export function verifyLocalProgrammeStaffSelection(today: string, input: { assignee_id: string; work_date: string } & WeeklyProgramHours) {
  checkAssignee(today, context(today), [input.assignee_id], input.work_date, weeklyDayPeriods(input.work_date, input));
}

export function verifyLocalProgrammeEquipment(today: string, input: ProgrammeEquipmentSave) {
  const schedule = context(today);
  const periods = weeklyDayPeriods(input.work_date, input);
  checkAssignee(today, schedule, [input.assignee_id], input.work_date, periods);
  checkEquipment(schedule, input.article_id, input.work_date, { id: input.id, site: input.site_id, source: 'programme',
    quantity: parseStockQuantity(input.quantity) ?? 0n, periods });
}

export function verifyLocalProgrammeVehicle(today: string, input: ProgrammeVehicleSave) {
  const schedule = context(today);
  if (input.assignee_id) checkAssignee(today, schedule, [input.assignee_id], input.work_date, weeklyDayPeriods(input.work_date, input));
  checkVehicle(schedule, input.vehicle_id, input.work_date);
}

function verifyCalendarResources(today: string, job: Job, schedule: DemoSchedule) {
  const periods = [calendarPeriod(job) ?? { start_date: job.due_date, end_date: job.due_date }];
  checkAssignee(today, schedule, job.assignee_ids ?? [], job.due_date, periods);
  for (const id of new Set(job.vehicle_ids)) checkVehicle(schedule, id, job.due_date);
  for (const id of new Set(job.equipment_ids)) {
    checkEquipment(schedule, id, job.due_date, { id: job.id, site: job.site_id, source: 'intervention', quantity: 1000n, periods });
  }
}

function changedCalendarSchedule(previous: Job | undefined, job: Job) {
  const ids = (values: string[] | null | undefined) => [...new Set(values)].sort().join(',');
  return !previous || previous.due_date !== job.due_date || previous.time?.slice(0, 5) !== job.time?.slice(0, 5)
    || previous.end_time?.slice(0, 5) !== job.end_time?.slice(0, 5) || ids(previous.assignee_ids) !== ids(job.assignee_ids)
    || ids(previous.equipment_ids) !== ids(job.equipment_ids) || ids(previous.vehicle_ids) !== ids(job.vehicle_ids);
}

export async function writeLocalWorkspaceAction(today: string, action: Action) {
  await withLocalScheduleLock(() => {
    if ((action.action === 'job' || action.action === 'jobStatus') && isDemoTrashed('intervention', action.id)) {
      throw new Error('L’intervento è nel cestino. Ripristinalo prima di modificarlo.');
    }
    const store = getDemoBacking(today);
    const next = updateDemo(store, action);
    if (action.action === 'job') {
      const job = next.jobs.find(row => row.id === action.id)!;
      const previous = store.jobs.find(row => row.id === job.id);
      if (changedCalendarSchedule(previous, job)) {
        const schedule = context(today);
        verifyCalendarResources(today, job, schedule);
        const period = calendarPeriod(job);
        const resources = [...(job.assignee_ids ?? []), ...(job.equipment_ids ?? []), ...(job.vehicle_ids ?? [])];
        if (period && resources.length) {
          const requests = [{ date: job.due_date, site: job.site_id, periods: [period], resources }];
          const bookings = [...calendarBookings(schedule, new Set([job.due_date]), job.id),
            ...programmeBookings(today, schedule, job.due_date)];
          requireConfirmation(action, findConflicts(schedule, requests, bookings));
        }
      }
    }
    localStorage.setItem(demoKey, JSON.stringify(next));
  });
}
