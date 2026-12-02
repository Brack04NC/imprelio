create table imprelio_private.site_period_budgets (
  organization_id uuid not null,
  site_id uuid not null,
  date_from date not null,
  date_to date not null,
  revenue_cents bigint not null check (revenue_cents between 0 and 999999999999),
  cost_cents bigint not null check (cost_cents between 0 and 999999999999),
  updated_at timestamptz not null default now(),
  primary key (organization_id, site_id, date_from, date_to),
  foreign key (organization_id, site_id) references public.sites (organization_id, id) on delete cascade,
  check (date_from <= date_to)
);

create table imprelio_private.person_hourly_costs (
  organization_id uuid not null,
  person_id uuid not null,
  effective_from date not null,
  hourly_cents bigint not null check (hourly_cents between 0 and 999999999),
  updated_at timestamptz not null default now(),
  primary key (organization_id, person_id, effective_from),
  foreign key (organization_id, person_id) references public.operation_records (organization_id, id) on delete cascade
);

create table imprelio_private.site_cost_changes (
  id bigint generated always as identity primary key,
  organization_id uuid not null references public.organizations on delete cascade,
  source text not null,
  prior jsonb,
  saved jsonb,
  actor uuid,
  changed_at timestamptz not null default now()
);

alter table imprelio_private.site_period_budgets enable row level security;
alter table imprelio_private.person_hourly_costs enable row level security;
alter table imprelio_private.site_cost_changes enable row level security;
revoke all on imprelio_private.site_period_budgets, imprelio_private.person_hourly_costs,
  imprelio_private.site_cost_changes from public, anon, authenticated;

create function imprelio_private.can_manage_site_costs(org uuid)
returns boolean language sql stable set search_path = '' as $$
  select coalesce(imprelio_private.organization_role(org) in ('admin','accounting'), false)
$$;

create function imprelio_private.record_site_cost_change()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old is distinct from new and exists (
    select from public.organizations o where o.id = coalesce(new.organization_id, old.organization_id)
  ) then
    insert into imprelio_private.site_cost_changes (organization_id, source, prior, saved, actor)
    values (coalesce(new.organization_id, old.organization_id), tg_table_name, to_jsonb(old), to_jsonb(new), auth.uid());
  end if;
  return coalesce(new, old);
end;
$$;

create trigger site_period_budgets_history after insert or update or delete on imprelio_private.site_period_budgets
  for each row execute function imprelio_private.record_site_cost_change();
create trigger person_hourly_costs_history after insert or update or delete on imprelio_private.person_hourly_costs
  for each row execute function imprelio_private.record_site_cost_change();

create function public.imprelio_site_cost_report(org uuid, target_site uuid, start_date date, end_date date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  result jsonb;
begin
  if not imprelio_private.can_manage_site_costs(org) then
    raise exception 'Consuntivo non accessibile.' using errcode = '42501';
  end if;
  if start_date is null or end_date is null or end_date < start_date then
    raise exception 'Controlla le date del periodo.' using errcode = '22023';
  end if;
  if not exists (select from public.sites s where s.organization_id = org and s.id = target_site
    and not imprelio_private.is_trashed(org, 'site', target_site)) then
    raise exception 'Cantiere non disponibile.' using errcode = 'P0002';
  end if;

  with invoices as (
    select coalesce(sum(r.net) filter (where r.direction = 'outgoing'), 0)::text as revenue_cents,
      coalesce(sum(r.net) filter (where r.direction = 'incoming'), 0)::text as expenses_cents,
      count(*) filter (where r.direction = 'outgoing' and r.net is not null) as revenue_count,
      count(*) filter (where r.direction = 'incoming' and r.net is not null) as expenses_count,
      count(*) filter (where r.incomplete) as incomplete_count
    from imprelio_private.report_invoices(org, start_date, end_date, target_site, current_date, 'issued') r
  ), budget as (
    select b.revenue_cents::text, b.cost_cents::text from imprelio_private.site_period_budgets b
    where (b.organization_id, b.site_id, b.date_from, b.date_to) = (org, target_site, start_date, end_date)
  ), days as (
    select a.person_id, a.work_date, sum(extract(epoch from (a.end_time - a.start_time)) / 60)::bigint as minutes
    from public.attendance_entries a where a.organization_id = org and a.site_id = target_site
      and a.kind = 'work' and a.workplace = 'site' and a.work_date between start_date and end_date
      and a.work_date + a.end_time <= (statement_timestamp() at time zone 'Europe/Rome')
    group by a.person_id, a.work_date
  ), labor as (
    select d.person_id, sum(d.minutes)::bigint as minutes,
      coalesce(sum(d.minutes) filter (where cost.hourly_cents is null), 0)::bigint as unpriced_minutes,
      coalesce(sum(round(d.minutes::numeric * cost.hourly_cents / 60)), 0)::text as cost_cents
    from days d
    left join lateral (
      select c.hourly_cents from imprelio_private.person_hourly_costs c
      where c.organization_id = org and c.person_id = d.person_id and c.effective_from <= d.work_date
      order by c.effective_from desc limit 1
    ) cost on true
    group by d.person_id
  ), people as (
    select l.*, r.title as name, coalesce((
      select jsonb_agg(jsonb_build_object('effective_from', c.effective_from, 'hourly_cents', c.hourly_cents::text)
        order by c.effective_from desc)
      from imprelio_private.person_hourly_costs c
      where c.organization_id = org and c.person_id = l.person_id
    ), '[]'::jsonb) as rates
    from labor l join public.operation_records r on r.organization_id = org and r.id = l.person_id
  )
  select jsonb_build_object('invoices', (select to_jsonb(i) from invoices i), 'budget', (select to_jsonb(b) from budget b),
    'people', coalesce((select jsonb_agg(to_jsonb(p) order by p.name, p.person_id) from people p), '[]'::jsonb)) into result;
  return result;
end;
$$;

create function public.imprelio_write_site_cost(org uuid, payload jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  operation text := payload->>'action';
  site uuid;
  person uuid;
  first_day date;
  last_day date;
  revenue bigint;
  cost bigint;
begin
  if not imprelio_private.can_manage_site_costs(org) then
    raise exception 'Consuntivo non accessibile.' using errcode = '42501';
  end if;
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > 1024 then
    raise exception 'Dati non validi.' using errcode = '22023';
  end if;
  perform imprelio_private.lock_live_records(org);
  if operation = 'budget' then
    site := (payload->>'site_id')::uuid;
    first_day := imprelio_private.report_iso_date(payload->>'date_from');
    last_day := imprelio_private.report_iso_date(payload->>'date_to');
    revenue := (payload->>'revenue_cents')::bigint;
    cost := (payload->>'cost_cents')::bigint;
    if first_day is null or last_day is null or last_day < first_day
      or revenue is null or revenue not between 0 and 999999999999
      or cost is null or cost not between 0 and 999999999999 then
      raise exception 'Controlla date e importi.' using errcode = '22023';
    end if;
    if not exists (select from public.sites s where s.organization_id = org and s.id = site
      and not imprelio_private.is_trashed(org, 'site', site)) then
      raise exception 'Cantiere non disponibile.' using errcode = 'P0002';
    end if;
    insert into imprelio_private.site_period_budgets as existing
      (organization_id, site_id, date_from, date_to, revenue_cents, cost_cents)
    values (org, site, first_day, last_day, revenue, cost)
    on conflict (organization_id, site_id, date_from, date_to)
    do update set revenue_cents = excluded.revenue_cents, cost_cents = excluded.cost_cents, updated_at = clock_timestamp()
    where (existing.revenue_cents, existing.cost_cents) is distinct from (excluded.revenue_cents, excluded.cost_cents);
  elsif operation in ('rate', 'remove_rate') then
    person := (payload->>'person_id')::uuid;
    first_day := imprelio_private.report_iso_date(payload->>'effective_from');
    cost := (payload->>'hourly_cents')::bigint;
    if first_day is null or (operation = 'rate' and (cost is null or cost not between 0 and 999999999)) then
      raise exception 'Controlla data e tariffa.' using errcode = '22023';
    end if;
    if not exists (select from public.operation_records r where r.organization_id = org and r.id = person
      and r.kind in ('employee','worker')) then
      raise exception 'Persona non disponibile.' using errcode = 'P0002';
    end if;
    if operation = 'remove_rate' then
      delete from imprelio_private.person_hourly_costs as existing
      where (existing.organization_id, existing.person_id, existing.effective_from) = (org, person, first_day);
    else
      insert into imprelio_private.person_hourly_costs as existing (organization_id, person_id, effective_from, hourly_cents)
      values (org, person, first_day, cost)
      on conflict (organization_id, person_id, effective_from)
      do update set hourly_cents = excluded.hourly_cents, updated_at = clock_timestamp()
      where existing.hourly_cents <> excluded.hourly_cents;
    end if;
  else
    raise exception 'Operazione non valida.' using errcode = '22023';
  end if;
exception when invalid_text_representation or numeric_value_out_of_range then
  raise exception 'Dati non validi.' using errcode = '22023';
end;
$$;

revoke all on function imprelio_private.can_manage_site_costs(uuid),
  imprelio_private.record_site_cost_change(), public.imprelio_site_cost_report(uuid,uuid,date,date),
  public.imprelio_write_site_cost(uuid,jsonb) from public, anon, authenticated;
grant execute on function public.imprelio_site_cost_report(uuid,uuid,date,date),
  public.imprelio_write_site_cost(uuid,jsonb) to authenticated;
