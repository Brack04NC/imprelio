import type { OrganizationRole } from './organization-roles';

export type SiteCostReport = {
  invoices: {
    revenue_cents: string;
    expenses_cents: string;
    revenue_count: number;
    expenses_count: number;
    incomplete_count: number;
  };
  budget: { revenue_cents: string; cost_cents: string } | null;
  people: {
    person_id: string;
    name: string;
    minutes: number;
    unpriced_minutes: number;
    cost_cents: string;
    rates: { effective_from: string; hourly_cents: string }[];
  }[];
};

export function canManageSiteCosts(role: OrganizationRole) {
  return role === 'admin' || role === 'accounting';
}

export function siteCostTotals(report: SiteCostReport) {
  const people = report.people.reduce((totals, person) => ({
    minutes: totals.minutes + person.minutes,
    unpricedMinutes: totals.unpricedMinutes + person.unpriced_minutes,
    cost: totals.cost + BigInt(person.cost_cents),
  }), { minutes: 0, unpricedMinutes: 0, cost: 0n });
  const thirdPartyCost = BigInt(report.invoices.expenses_cents);
  const knownCost = people.cost + thirdPartyCost;
  const revenue = BigInt(report.invoices.revenue_cents);
  return { people, thirdPartyCost, knownCost, revenue, recordedMargin: revenue - knownCost };
}
