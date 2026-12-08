import { plusDays } from './domain.ts';
import { type VehiclePeriod } from './vehicle-periods.ts';
import { weeklyStaffPeriods, weeklyTimeSlots, weeklyVehicleIncludes, type WeeklyProgramData } from './weekly-program.ts';

type ProgramSite = WeeklyProgramData['sites'][number];

export function offlineProgrammeDays(today: string) {
  return [today, plusDays(today, 1)];
}

function periodTime(period: Pick<VehiclePeriod, 'start_time' | 'end_time'>) {
  return period.start_time && period.end_time ? `${period.start_time}–${period.end_time}` : 'Giornata intera';
}

export function offlineProgrammeRows(data: WeeklyProgramData, workDate: string) {
  const people = new Map(data.assignees.map(person => [person.id, person.title]));
  const articles = new Map(data.articles.map(article => [article.id, article]));
  const vehicles = new Map(data.vehicles.map(vehicle => [vehicle.id, vehicle.title]));
  const sites = new Map(data.sites.map(site => [site.id, site]));
  const groups = new Map<string, { site: ProgramSite; staff: string[]; equipment: string[]; vehicles: string[] }>();

  function group(siteId: string | null) {
    if (!siteId) return;
    const existing = groups.get(siteId);
    if (existing) return existing;
    const site = sites.get(siteId);
    if (!site) return;
    const added = { site, staff: [], equipment: [], vehicles: [] };
    groups.set(siteId, added);
    return added;
  }

  for (const assignment of data.staff) {
    const periods = weeklyStaffPeriods(assignment, workDate);
    if (!periods.length) continue;
    const person = people.get(assignment.assignee_id) || 'Persona o squadra non disponibile';
    group(assignment.site_id)?.staff.push(person + ' · ' + periods.map(periodTime).join(', '));
  }

  for (const assignment of data.equipment) {
    if (assignment.work_date !== workDate) continue;
    const article = articles.get(assignment.article_id);
    const person = people.get(assignment.assignee_id) || 'Persona o squadra non disponibile';
    const periods = weeklyTimeSlots(assignment);
    const label = article?.title || 'Attrezzatura non disponibile';
    const quantity = [assignment.quantity.replace('.', ','), article?.unit].filter(Boolean).join(' ');
    group(assignment.site_id)?.equipment.push([label, quantity, person, periods.map(periodTime).join(', ') || 'Giornata intera'].join(' · '));
  }

  for (const assignment of data.vehicleAssignments) {
    const periods = assignment.periods.filter(period => weeklyVehicleIncludes(period, workDate));
    if (!periods.length) continue;
    const person = assignment.assignee_id
      ? people.get(assignment.assignee_id) || 'Persona o squadra non disponibile' : 'Assegnato al cantiere';
    const label = vehicles.get(assignment.vehicle_id) || 'Veicolo non disponibile';
    const times = periods.map(period => periodTime({
      start_time: period.start_date === workDate ? period.start_time ?? '00:00' : '00:00',
      end_time: period.end_date === workDate ? period.end_time ?? '24:00' : '24:00',
    })).map(value => value === '00:00–24:00' ? 'Giornata intera' : value);
    group(assignment.site_id)?.vehicles.push([label, person, times.join(', ')].join(' · '));
  }

  return [...groups.values()].sort((a, b) => a.site.name.localeCompare(b.site.name, 'it') || a.site.id.localeCompare(b.site.id))
    .map(({ site, staff, equipment, vehicles }) => ({
      id: workDate + ':' + site.id, title: site.name, site_id: site.id, work_date: workDate,
      city: site.city,
      programme_staff: staff, programme_equipment: equipment, programme_vehicles: vehicles,
    }));
}
