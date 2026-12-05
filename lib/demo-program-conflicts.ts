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
import { localVehicleAssignments, VehicleCalendarBookingConflict, type VehicleAssignmentAction } from './vehicle-assignments.ts';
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
export async function withLocalScheduleLock<T>(write: () => T | Promise<T>): Promise<T> {
  return globalThis.navigator?.locks ? navigator.locks.request(demoScheduleLock, async () => write()) : write();
}

type ResourceKind = ScheduleConflict['resource_kind'];
type Resource = { kind: ResourceKind; title: string; selectable: boolean; archived: boolean };
type Source = 'programme' | 'intervention';
type Slot = { start_time: string; end_time: string };
type Exclusion = Slot & { person_id: string };
type Exclusions = Record<string, Exclusion[]>;
type Booking = {
  source: Source;
  id: string | null;
  site: string | null;
  resources: readonly string[];
  periods: readonly VehiclePeriod[];
  assignee?: string;
  calendarStaff?: readonly string[];
  date?: string;
  key?: string;
  pending?: Request;
};
type Request = Pick<Booking, 'site' | 'resources' | 'periods' | 'source' | 'key'> & {
  date: string;
  assignees: readonly string[];
  staffBooking?: string;
  oldStaffKey?: string;
  vehicleBooking?: string;
  vehicleAssignee?: string;
};

const exclusionsKey = 'imprelio-demo-schedule-exclusions-v1';
const calendarKey = (id: string) => 'intervention:' + id;
const staffKey = (site: string, assignee: string, day: string) => 'programme:' + site + ':' + assignee + ':' + day;

function readExclusions(): Exclusions {
  const raw = localStorage.getItem(exclusionsKey);
  if (!raw) return {};
  try {
    const stored = JSON.parse(raw);
    if (stored && typeof stored === 'object' && !Array.isArray(stored) && Object.values(stored).every(Array.isArray)) return stored;
  } catch { /* Leave the stored value intact if exclusions cannot be read. */ }
  throw new Error('Impossibile leggere le esclusioni orarie della demo.');
}

function saveExclusions(changes: Map<string, Exclusion[]>) {
  if (!changes.size) return () => {};
  const before = localStorage.getItem(exclusionsKey);
  const state = readExclusions();
  for (const [key, rows] of changes) {
    if (rows.length) state[key] = rows;
    else delete state[key];
  }
  const after = Object.keys(state).length ? JSON.stringify(state) : null;
  if (before === after) return () => {};
  if (after === null) localStorage.removeItem(exclusionsKey);
  else localStorage.setItem(exclusionsKey, after);
  return () => {
    if (localStorage.getItem(exclusionsKey) !== after) return;
    if (before === null) localStorage.removeItem(exclusionsKey);
    else localStorage.setItem(exclusionsKey, before);
  };
}

function context(today: string) {
  const store = getDemo(today);
  const sites = new Map(store.sites.map(site => [site.id, site.name]));
  const subjects = [...localOperations(today, 'personale'), ...localOperations(today, 'magazzino')];
  const resources = new Map<string, Resource>();
  const memberships = new Map<string, ReturnType<typeof readLocalCrewMemberships>>();
  const absencesByDay = new Map<string, ReturnType<typeof localAttendanceRange>>();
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
  function absences(day: string) {
    let rows = absencesByDay.get(day);
    if (!rows) {
      rows = localAttendanceRange(today, day, day).filter(row => row.kind !== 'work');
      absencesByDay.set(day, rows);
    }
    return rows;
  }
  return { store, sites, resources, subjects, expand, absences };
}
type DemoSchedule = ReturnType<typeof context>;

function calendarPeriod(job: Job): VehiclePeriod | null {
  const minute = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  const start = job.time?.slice(0, 5);
  const end = job.end_time?.slice(0, 5);
  if (!start || !end || !minute.test(start) || !minute.test(end) || start >= end) return null;
  return { start_date: job.due_date, end_date: job.due_date, start_time: start, end_time: end };
}

function sharesVehicleOperator(schedule: DemoSchedule, day: string, assignee: string | null | undefined, calendarStaff: readonly string[]) {
  if (!assignee || !calendarStaff.length) return true;
  const staff = schedule.expand(calendarStaff, day);
  return [...schedule.expand([assignee], day)].some(id => staff.has(id));
}

export function verifyLocalWarehouseVehicleBooking(today: string, action: VehicleAssignmentAction) {
  if (action.action !== 'save') return;
  const schedule = context(today);
  for (const job of schedule.store.jobs) {
    if (!job.vehicle_ids?.includes(action.vehicle_id) || (action.site_id === job.site_id
      && sharesVehicleOperator(schedule, job.due_date, action.assignee_id, job.assignee_ids ?? []))) continue;
    const period = calendarPeriod(job);
    if (!period || !action.periods.some(requested => periodsOverlap(period, requested))) continue;
    throw new VehicleCalendarBookingConflict({
      resource_name: schedule.resources.get(action.vehicle_id)?.title ?? 'Il veicolo',
      resource_kind: 'vehicle', reason: 'occupied', work_date: job.due_date,
      site_title: schedule.sites.get(job.site_id), ...displayHours(period, job.due_date),
    });
  }
}

function calendarBookings(schedule: DemoSchedule, dates: Set<string>, except?: string): Booking[] {
  return schedule.store.jobs.flatMap(job => {
    if (job.id === except || !dates.has(job.due_date)) return [];
    const period = calendarPeriod(job);
    if (!period) return [];
    return [{ source: 'intervention', id: job.id, site: job.site_id, periods: [period], key: calendarKey(job.id), calendarStaff: job.assignee_ids ?? [],
      resources: [...(job.assignee_ids ?? []), ...(job.equipment_ids ?? []), ...(job.vehicle_ids ?? [])] }];
  });
}

function programmeBookings(today: string, schedule: DemoSchedule, day: string): Booking[] {
  const { assignments } = readLocalCompanySiteStaffAssignments(today);
  const equipment = readLocalWeeklyEquipment();
  const vehicles = localVehicleAssignments(today);
  return [
    ...assignments.map(row => ({ source: 'programme' as const, id: row.id, site: row.site_id, resources: [row.assignee_id], periods: row.periods,
      assignee: row.assignee_id, date: day, key: staffKey(row.site_id, row.assignee_id, day) })),
    ...equipment.filter(row => row.work_date === day && schedule.sites.has(row.site_id) && schedule.resources.has(row.assignee_id)).map(row => ({
      source: 'programme' as const, id: row.id, site: row.site_id, resources: [row.article_id], periods: weeklyDayPeriods(day, row),
    })),
    ...vehicles.filter(row => !row.site_id || schedule.sites.has(row.site_id)).map(row => ({
      source: 'programme' as const, id: row.id, site: row.site_id, resources: [row.vehicle_id], periods: row.periods, assignee: row.assignee_id ?? undefined,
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

function clockSlots(periods: readonly VehiclePeriod[], day: string) {
  return periods.flatMap(period => {
    if (day < period.start_date || day > period.end_date) return [];
    const start_time = day === period.start_date ? period.start_time ?? '00:00' : '00:00';
    const end_time = day === period.end_date ? period.end_time ?? '24:00' : '24:00';
    return start_time < end_time ? [{ start_time, end_time }] : [];
  });
}

function intersection(a: Slot, b: Slot) {
  const start_time = a.start_time > b.start_time ? a.start_time : b.start_time;
  const end_time = a.end_time < b.end_time ? a.end_time : b.end_time;
  return start_time < end_time ? { start_time, end_time } : null;
}

function mergeSlots(slots: Slot[]) {
  const result: Slot[] = [];
  for (const slot of [...slots].sort((a, b) => a.start_time.localeCompare(b.start_time))) {
    const previous = result.at(-1);
    if (!previous || previous.end_time < slot.start_time) result.push({ ...slot });
    else if (slot.end_time > previous.end_time) previous.end_time = slot.end_time;
  }
  return result;
}

function subtractSlots(slots: Slot[], removed: Slot[]) {
  return removed.reduce((current, absence) => current.flatMap(slot => {
    const overlap = intersection(slot, absence);
    if (!overlap) return [slot];
    return [
      ...(slot.start_time < overlap.start_time ? [{ ...slot, end_time: overlap.start_time }] : []),
      ...(overlap.end_time < slot.end_time ? [{ ...slot, start_time: overlap.end_time }] : []),
    ];
  }), slots);
}

function memberAbsences(schedule: DemoSchedule, id: string, day: string) {
  const person = schedule.resources.get(id);
  if (person?.kind !== 'person' || person.archived) return [];
  return schedule.absences(day).flatMap(entry => entry.person_id === id && entry.kind !== 'work' ? [{
    id: entry.id, kind: entry.kind, start_time: entry.start_time ?? '00:00', end_time: entry.end_time ?? '24:00',
  }] : []);
}

function effectiveSlots(schedule: DemoSchedule, id: string, day: string, periods: readonly VehiclePeriod[], saved: Exclusion[] = []) {
  const periodsOfDay = clockSlots(periods, day);
  return subtractSlots(periodsOfDay, [...memberAbsences(schedule, id, day), ...saved.filter(row => row.person_id === id)]);
}

function enforceBookingConflicts(schedule: DemoSchedule, requests: readonly Request[], bookings: readonly Booking[], saved: Exclusions) {
  for (const request of requests) {
    const { date } = request;
    const selected = schedule.expand(request.resources, date);
    if (!selected.size) continue;
    for (const booking of bookings) {
      if (booking.pending === request || (request.staffBooking && booking.pending?.key === request.key)
        || (booking.date && booking.date !== date)) continue;
      if (!booking.pending && booking.source === 'programme' && request.source === 'programme'
        && ((request.staffBooking && booking.site === request.site && booking.assignee === request.staffBooking)
          || (request.oldStaffKey && booking.key === request.oldStaffKey)
          || (request.vehicleBooking && request.vehicleBooking === booking.id))) continue;
      const shared = [...schedule.expand(booking.resources, date)].filter(id => selected.has(id));
      for (const id of shared) {
        const resource = schedule.resources.get(id)!;
        if (resource.kind === 'equipment') continue;
        if (booking.site === request.site && booking.source !== request.source && (resource.kind !== 'vehicle'
          || (request.source === 'intervention' ? sharesVehicleOperator(schedule, date, booking.assignee, request.assignees)
            : sharesVehicleOperator(schedule, date, request.vehicleAssignee, booking.calendarStaff ?? [])))) continue;
        const requested = effectiveSlots(schedule, id, date, request.periods);
        const allocated = effectiveSlots(schedule, id, date, booking.periods, booking.key ? saved[booking.key] : undefined);
        const overlapping = allocated.find(slot => requested.some(candidate => intersection(slot, candidate)));
        if (!overlapping) continue;
        throw new ScheduleBlockError({ reason: 'occupied', resource_kind: resource.kind === 'crew' ? 'person' : resource.kind,
          resource_name: resource.title, work_date: date, ...overlapping,
          site_title: booking.site ? schedule.sites.get(booking.site) ?? 'Cantiere' : 'Senza cantiere' });
      }
    }
  }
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
  type Entry = { site_id: string; work_date: string } & WeeklyProgramHours;
  function request(entry: Entry, resources: string[], assignees: readonly string[] = []): Request {
    return { source: 'programme', site: entry.site_id, date: entry.work_date, resources, assignees, periods: weeklyDayPeriods(entry.work_date, entry) };
  }
  function staff(entry: Entry & { assignee_id: string }): Request {
    const key = staffKey(entry.site_id, entry.assignee_id, entry.work_date);
    return { ...request(entry, [entry.assignee_id], [entry.assignee_id]), staffBooking: entry.assignee_id, key };
  }
  switch (action.action) {
    case 'staff_save':
      return [staff(action)];
    case 'staff_edit':
      return [{ ...staff(action), oldStaffKey: staffKey(action.previous_site_id, action.previous_assignee_id, action.previous_work_date) }];
    case 'staff_batch':
      return action.entries.map(staff);
    case 'staff_with_resources':
      return [
        ...action.entries.map(staff),
        { ...request(action.entries[0], [
          ...(action.equipment_items ?? (action.equipment ? [action.equipment] : [])).map(item => item.article_id),
          ...(action.vehicle ? [action.vehicle.vehicle_id] : []),
        ]), vehicleBooking: action.vehicle?.id, vehicleAssignee: action.vehicle?.assignee_id },
      ];
    case 'equipment_save':
      return [{ ...request(action, [action.article_id], [action.assignee_id]),
        key: staffKey(action.site_id, action.assignee_id, action.work_date) }];
    case 'vehicle_save': {
      const operator = action.assignee_id ? [action.assignee_id] : [];
      const vehicle = { ...request(action, [action.vehicle_id], action.add_staff ? [] : operator), vehicleBooking: action.id, vehicleAssignee: action.assignee_id ?? undefined,
        key: action.assignee_id && !action.add_staff ? staffKey(action.site_id, action.assignee_id, action.work_date) : undefined };
      return action.add_staff && action.assignee_id ? [staff({ ...action, assignee_id: action.assignee_id }), vehicle] : [vehicle];
    }
    default:
      return [];
  }
}

export function verifyLocalProgrammeConflicts(today: string, action: WeeklyProgramAction) {
  const requests = programmeRequests(action);
  if (!requests.length) {
    const changes = new Map<string, Exclusion[]>();
    if (action.action === 'staff_remove') changes.set(staffKey(action.site_id, action.assignee_id, action.work_date), []);
    return saveExclusions(changes);
  }
  const schedule = context(today);
  const warnings = checkAssignees(schedule, requests);
  const dates = new Set(requests.map(request => request.date));
  const pending = requests.map(request => ({ source: request.source, id: null, site: request.site, resources: request.resources,
    periods: request.periods, pending: request }));
  const previous = [...dates].flatMap(day => programmeBookings(today, schedule, day));
  enforceBookingConflicts(schedule, requests, [...calendarBookings(schedule, dates), ...previous, ...pending], readExclusions());
  requireConfirmation(action, warnings);
  return saveExclusions(exclusionChanges(schedule, requests, warnings));
}

function checkAssignees(schedule: DemoSchedule, requests: readonly Pick<Request, 'assignees' | 'date' | 'periods'>[]) {
  const byPersonDay = new Map<string, { person: string; day: string; slots: Slot[] }>();
  const warnings: ScheduleConflict[] = [];
  for (const { assignees, date, periods } of requests) {
    for (const person of schedule.expand(assignees, date)) {
      if (schedule.resources.get(person)?.kind !== 'person') continue;
      const key = JSON.stringify([person, date]);
      const current = byPersonDay.get(key) ?? { person, day: date, slots: [] };
      current.slots.push(...clockSlots(periods, date));
      byPersonDay.set(key, current);
    }
  }
  for (const { person, day, slots } of byPersonDay.values()) {
    const resource_name = schedule.resources.get(person)!.title;
    const teamHours = mergeSlots(slots);
    const absences = memberAbsences(schedule, person, day);
    const available_slots = subtractSlots(teamHours, absences);
    for (const absence of absences) {
      const excluded = teamHours.flatMap(slot => intersection(slot, absence) ?? []);
      for (const hours of excluded) {
        if (!available_slots.length) {
          throw new ScheduleBlockError({ resource_kind: 'person', reason: 'absence', resource_name, work_date: day,
            ...hours, absence_kind: absence.kind });
        }
        warnings.push({ source: 'absence', source_id: absence.id, resource_id: person, resource_kind: 'person',
          resource_title: resource_name, site_id: null, site_title: 'Assenza parziale', date: day,
          ...hours, absence_kind: absence.kind, available_slots });
      }
    }
  }
  for (const { assignees, date } of requests) {
    for (const id of assignees) {
      const resource = schedule.resources.get(id);
      const assignee = resource?.kind === 'person' || resource?.kind === 'crew' ? resource : null;
      if (!assignee?.selectable) {
        throw new ScheduleBlockError({ resource_kind: 'person', reason: 'unavailable', work_date: date,
          resource_name: assignee?.title ?? 'Persona o squadra selezionata' });
      }
    }
  }
  return warnings.sort((a, b) => collisionKey(a).localeCompare(collisionKey(b)));
}

function exclusionChanges(schedule: DemoSchedule, requests: readonly Request[], warnings: ScheduleConflict[]) {
  const changes = new Map<string, Exclusion[]>();
  const saved = readExclusions();
  for (const request of requests) {
    if (request.oldStaffKey) changes.set(request.oldStaffKey, []);
    if (!request.key) continue;
    const people = schedule.expand(request.assignees, request.date);
    const rows = warnings.flatMap(row => {
      if (!row.start_time || !row.end_time || row.date !== request.date || !people.has(row.resource_id)) return [];
      const absent = { start_time: row.start_time, end_time: row.end_time };
      return clockSlots(request.periods, request.date).flatMap(slot => {
        const overlap = intersection(slot, absent);
        return overlap ? [{ person_id: row.resource_id, ...overlap }] : [];
      });
    });
    // Attaching equipment/vehicles to an existing roster must not release
    // absences already accepted for the wider staffing window.
    const retain = request.source === 'programme' && !request.staffBooking ? saved[request.key] ?? [] : changes.get(request.key) ?? [];
    changes.set(request.key, [...retain, ...rows].filter((row, i, all) =>
      all.findIndex(existing => existing.person_id === row.person_id && existing.start_time === row.start_time && existing.end_time === row.end_time) === i));
  }
  return changes;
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
  const stock = getWarehouseAvailability(schedule.subjects, day).get(id) ?? 0n;
  if (!hasRoom(stock, request, [...allocations, ...interventions])) {
    throw new ScheduleBlockError({ resource_kind: 'equipment', reason: 'insufficient_stock', resource_name: resourceName, work_date: day,
      ...displayHours(request.periods[0], day) });
  }
}

type ProgrammeEquipmentSave = Extract<WeeklyProgramAction, { action: 'equipment_save' }>;
type ProgrammeVehicleSave = Extract<WeeklyProgramAction, { action: 'vehicle_save' }>;

export function verifyLocalProgrammeStaffSelection(today: string, input: { assignee_id: string; work_date: string } & WeeklyProgramHours) {
  checkAssignees(context(today), [{ assignees: [input.assignee_id], date: input.work_date, periods: weeklyDayPeriods(input.work_date, input) }]);
}

export function verifyLocalProgrammeEquipment(today: string, input: ProgrammeEquipmentSave) {
  const schedule = context(today);
  const periods = weeklyDayPeriods(input.work_date, input);
  checkAssignees(schedule, [{ assignees: [input.assignee_id], date: input.work_date, periods }]);
  checkEquipment(schedule, input.article_id, input.work_date, { id: input.id, site: input.site_id, source: 'programme',
    quantity: parseStockQuantity(input.quantity) ?? 0n, periods });
}

export function verifyLocalProgrammeVehicle(today: string, input: ProgrammeVehicleSave) {
  const schedule = context(today);
  if (input.assignee_id) checkAssignees(schedule, [{
    assignees: [input.assignee_id], date: input.work_date, periods: weeklyDayPeriods(input.work_date, input),
  }]);
  checkVehicle(schedule, input.vehicle_id, input.work_date);
}

function verifyCalendarResources(job: Job, schedule: DemoSchedule, request: Request) {
  const warnings = checkAssignees(schedule, [request]);
  for (const id of new Set(job.vehicle_ids)) checkVehicle(schedule, id, job.due_date);
  for (const id of new Set(job.equipment_ids)) {
    checkEquipment(schedule, id, job.due_date, { id: job.id, site: job.site_id, source: 'intervention', quantity: 1000n, periods: [...request.periods] });
  }
  return warnings;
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
    let revertExclusions: (() => void) | undefined;
    if (action.action === 'job') {
      const job = next.jobs.find(row => row.id === action.id)!;
      const previous = store.jobs.find(row => row.id === job.id);
      if (changedCalendarSchedule(previous, job)) {
        const schedule = context(today);
        const period = calendarPeriod(job);
        const request: Request = { source: 'intervention', key: calendarKey(job.id), date: job.due_date, site: job.site_id,
          periods: [period ?? { start_date: job.due_date, end_date: job.due_date }], assignees: job.assignee_ids ?? [],
          resources: [...(job.assignee_ids ?? []), ...(job.equipment_ids ?? []), ...(job.vehicle_ids ?? [])] };
        const warnings = verifyCalendarResources(job, schedule, request);
        if (period && request.resources.length) {
          const bookings = [...calendarBookings(schedule, new Set([job.due_date]), job.id),
            ...programmeBookings(today, schedule, job.due_date)];
          enforceBookingConflicts(schedule, [request], bookings, readExclusions());
        }
        requireConfirmation(action, warnings);
        revertExclusions = saveExclusions(exclusionChanges(schedule, [request], warnings));
      }
    }
    try { localStorage.setItem(demoKey, JSON.stringify(next)); }
    catch (error) {
      revertExclusions?.();
      throw error;
    }
  });
}
