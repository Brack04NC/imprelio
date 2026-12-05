-- Check closing balances by movement date. Legacy deficits may be repaired
-- incrementally, but a write cannot create or deepen a negative balance.
create function imprelio_private.check_dated_stock()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  previous_article text;
  previous_day date;
  previous_delta numeric;
  next_article text;
  next_day date;
  next_delta numeric;
  failing_day date;
  org uuid := coalesce(new.organization_id, old.organization_id);
begin
  if tg_op <> 'INSERT' and old.kind = 'movement' and not old.archived then
    previous_article := old.fields->>'article_id';
    previous_day := old.record_date;
    if btrim(old.fields->>'quantity') ~ '^[0-9]{1,9}([.,][0-9]{1,3})?$' then
      previous_delta := (case old.fields->>'direction' when 'in' then 1 when 'out' then -1 end)
        * replace(btrim(old.fields->>'quantity'), ',', '.')::numeric;
    end if;
  end if;
  if tg_op <> 'DELETE' and new.kind = 'movement' and not new.archived then
    next_article := new.fields->>'article_id';
    next_day := new.record_date;
    if btrim(new.fields->>'quantity') ~ '^[0-9]{1,9}([.,][0-9]{1,3})?$' then
      next_delta := (case new.fields->>'direction' when 'in' then 1 when 'out' then -1 end)
        * replace(btrim(new.fields->>'quantity'), ',', '.')::numeric;
    end if;
  end if;
  if previous_article is not distinct from next_article and previous_day is not distinct from next_day
    and previous_delta is not distinct from next_delta then return null; end if;
  perform imprelio_private.lock_live_records(org);

  with ledger as (
    select m.fields->>'article_id' as article, m.record_date as day,
      case when btrim(m.fields->>'quantity') ~ '^[0-9]{1,9}([.,][0-9]{1,3})?$' then
        (case m.fields->>'direction' when 'in' then 1 when 'out' then -1 end)
        * replace(btrim(m.fields->>'quantity'), ',', '.')::numeric end as delta,
      0::numeric as change
    from public.operation_records m
    where m.organization_id = org and m.kind = 'movement' and not m.archived
      and m.record_date is not null and m.fields->>'article_id' in (previous_article, next_article)
    union all select previous_article, previous_day, 0, -previous_delta
      where previous_article is not null and previous_day is not null and previous_delta is not null
    union all select next_article, next_day, 0, next_delta
      where next_article is not null and next_day is not null and next_delta is not null
  ), daily as (
    select article, day, sum(coalesce(delta, 0)) as delta, sum(change) as change from ledger group by article, day
  ), balances as (
    select day, sum(delta) over w as after, sum(delta - change) over w as before
    from daily window w as (partition by article order by day rows unbounded preceding)
  )
  select min(day) into failing_day from balances where after < least(before, 0);
  if failing_day is not null then
    raise exception 'Stock insufficiente alla data del movimento' using errcode = 'P0001', detail = failing_day::text;
  end if;
  return null;
end;
$$;
revoke all on function imprelio_private.check_dated_stock() from public, anon, authenticated;
create trigger operation_records_dated_stock after insert or update or delete on public.operation_records
  for each row when (pg_trigger_depth() = 0) execute function imprelio_private.check_dated_stock();

-- The two-argument API continues to return effective stock today in Italy.
create function public.imprelio_stock_millis(org uuid, articles uuid[], stock_day date)
returns table(article_id uuid, millis text)
language sql stable security invoker set search_path = '' as $$
  select a.id, coalesce(sum(case when m.fields->>'direction' in ('in', 'out')
    and btrim(m.fields->>'quantity') ~ '^[0-9]{1,9}([.,][0-9]{1,3})?$'
    then (case m.fields->>'direction' when 'in' then 1 else -1 end)
      * replace(btrim(m.fields->>'quantity'), ',', '.')::numeric * 1000 end), 0)::numeric(40,0)::text
  from public.operation_records a
  left join public.operation_records m on m.organization_id = org and m.kind = 'movement' and not m.archived
    and m.fields->>'article_id' = a.id::text and m.record_date <= stock_day
  where a.organization_id = org and a.id = any(articles) and a.kind = 'article'
    and a.fields->>'category' is distinct from 'vehicles'
  group by a.id
$$;
revoke all on function public.imprelio_stock_millis(uuid,uuid[],date) from public, anon;
grant execute on function public.imprelio_stock_millis(uuid,uuid[],date) to authenticated;

create or replace function public.imprelio_stock_millis(org uuid, articles uuid[])
returns table(article_id uuid, millis text)
language sql stable security invoker set search_path = '' as $$
  select * from public.imprelio_stock_millis(org, articles, (now() at time zone 'Europe/Rome')::date)
$$;

-- Keep the surrounding page and reservation logic from versions 038 and 068.
do $$
declare
  definition text;
  old_stock text := 'select * from public.imprelio_stock_millis(org, array(select distinct article_id from wanted))';
  old_join text := 'from totals t join stock using (article_id)';
  old_page text := 'array(select id from visible)))';
begin
  definition := pg_catalog.pg_get_functiondef('imprelio_private.check_scheduling_stock(uuid,jsonb,uuid)'::regprocedure);
  if strpos(definition, old_stock) = 0 or strpos(definition, old_join) = 0 then
    raise exception 'Definizione delle scorte nel Programma inattesa';
  end if;
  definition := replace(definition, old_stock, $stock$
    select requested.work_date, available.*
    from (select work_date, array_agg(article_id) as ids from article_days group by work_date) requested
    cross join lateral public.imprelio_stock_millis(org, requested.ids, requested.work_date) available
  $stock$);
  execute replace(definition, old_join, 'from totals t join stock using (article_id, work_date)');

  definition := pg_catalog.pg_get_functiondef('public.imprelio_warehouse_page(uuid,text,boolean,boolean,uuid,uuid,uuid,text,text,integer,date,uuid)'::regprocedure);
  if strpos(definition, old_page) = 0 then raise exception 'Definizione delle scorte nella pagina Magazzino inattesa'; end if;
  execute replace(definition, old_page, 'array(select id from visible), today))');
end;
$$;

create function imprelio_private.programme_stock_for_week(org uuid, articles uuid[], week_start date)
returns table(article_id uuid, quantities jsonb)
language sql stable security definer set search_path = '' as $$
  select balance.article_id, jsonb_object_agg(week_start + days.offset_day, (balance.millis::numeric / 1000)::numeric(40,3)::text)
  from generate_series(0, 6) days(offset_day)
  cross join lateral public.imprelio_stock_millis(org, articles, week_start + days.offset_day) balance
  join public.operation_records r on r.organization_id = org and r.id = balance.article_id
    and r.fields->>'category' = 'equipment' and not imprelio_private.is_trashed(org, 'operation', r.id)
  where imprelio_private.can_plan(org) and (imprelio_private.organization_role(org) <> 'foreman' or exists (
    select from public.sites s where s.organization_id = org and imprelio_private.can_plan_site(org, s.id)
      and not imprelio_private.is_trashed(org, 'site', s.id)))
  group by balance.article_id
$$;
revoke all on function imprelio_private.programme_stock_for_week(uuid,uuid[],date) from public, anon, authenticated;
grant execute on function imprelio_private.programme_stock_for_week(uuid,uuid[],date) to authenticated;

create or replace function public.imprelio_programme_week_v3(org uuid, week_start date, site_filter uuid default null)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with programme as (select public.imprelio_programme_week_v2(org, week_start, site_filter) as data),
  articles as (select a.value, a.ordinality, (a.value->>'id')::uuid as id
    from programme cross join lateral jsonb_array_elements(data->'articles') with ordinality a(value, ordinality)),
  quantities as (select * from imprelio_private.programme_stock_for_week(org, array(select id from articles), week_start))
  select data || jsonb_build_object('equipment', coalesce((
    select jsonb_agg(e.value || jsonb_build_object('time_slots', a.time_slots) order by e.ordinality)
    from jsonb_array_elements(data->'equipment') with ordinality e(value, ordinality)
    join public.programme_equipment_assignments a on a.organization_id = org and a.id = (e.value->>'id')::uuid
  ), '[]'::jsonb), 'articles', coalesce((
    select jsonb_agg(a.value || jsonb_build_object('quantities_by_day', coalesce(q.quantities, '{}'::jsonb)) order by a.ordinality)
    from articles a left join quantities q on q.article_id = a.id
  ), '[]'::jsonb)) from programme
$$;

-- Calendar and Programme can describe one deployment at a site. A booking
-- without an identified operator can be reused there. Where both sides name
-- people or crews, they must refer to the same person or crew on that date.
create function imprelio_private.same_vehicle_deployment(org uuid, work_day date, booking_site uuid,
  booking_assignee uuid, calendar_site uuid, calendar_staff uuid[])
returns boolean language sql stable set search_path = '' as $$
  select booking_site is not distinct from calendar_site and (
    booking_assignee is null or coalesce(cardinality(calendar_staff), 0) = 0 or exists (
      select from imprelio_private.schedule_resource_ids(org, work_day, array[booking_assignee], null, null) booked
      join imprelio_private.schedule_resource_ids(org, work_day, calendar_staff, null, null) calendar
        using (resource_kind, resource_id)
    ))
$$;
revoke all on function imprelio_private.same_vehicle_deployment(uuid,date,uuid,uuid,uuid,uuid[]) from public, anon, authenticated;

create function imprelio_private.vehicle_calendar_booking(org uuid, vehicle_id uuid, destination uuid, assignee uuid, requested tsrange[])
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('resource_kind', 'vehicle', 'reason', 'occupied', 'resource_name', vehicle.title,
    'work_date', j.due_date, 'start_time', to_char(j.time, 'HH24:MI'), 'end_time', to_char(j.end_time, 'HH24:MI'),
    'site_title', case when imprelio_private.can_plan_site(org, j.site_id)
      or imprelio_private.can_use_stock(org) then site.name else 'Altro cantiere' end)
  from unnest(requested) booking(span)
  join public.interventions j on j.organization_id = org
    and j.due_date between lower(booking.span)::date and upper(booking.span)::date
    and vehicle_id = any(j.vehicle_ids)
    and not imprelio_private.same_vehicle_deployment(org, j.due_date, destination, assignee, j.site_id, j.assignee_ids)
    and j.time is not null and j.end_time is not null
    and tsrange(j.due_date + j.time, j.due_date + j.end_time, '[)') && booking.span
  join public.operation_records vehicle on vehicle.organization_id = j.organization_id and vehicle.id = vehicle_id
  join public.sites site on site.organization_id = j.organization_id and site.id = j.site_id
  where not imprelio_private.is_trashed(org, 'site', j.site_id)
    and not imprelio_private.is_trashed(org, 'intervention', j.id)
  order by j.due_date, j.time, j.id limit 1
$$;
revoke all on function imprelio_private.vehicle_calendar_booking(uuid,uuid,uuid,uuid,tsrange[]) from public, anon, authenticated;

create function imprelio_private.check_vehicle_calendar_booking()
returns trigger language plpgsql security definer set search_path = '' as $$
declare problem jsonb;
begin
  if tg_op = 'UPDATE' and (new.vehicle_id, new.site_id, new.assignee_id, new.periods)
    is not distinct from (old.vehicle_id, old.site_id, old.assignee_id, old.periods) then return new; end if;
  perform imprelio_private.lock_live_records(new.organization_id);
  problem := imprelio_private.vehicle_calendar_booking(new.organization_id, new.vehicle_id, new.site_id, new.assignee_id,
    array(select imprelio_private.vehicle_booking_window(p.value) from jsonb_array_elements(new.periods) p(value)));
  if problem is not null then perform imprelio_private.raise_schedule_block(problem); end if;
  return new;
end;
$$;
revoke all on function imprelio_private.check_vehicle_calendar_booking() from public, anon, authenticated;
create trigger vehicle_booking_calendar before insert or update of vehicle_id, site_id, assignee_id, periods on public.vehicle_assignments
  for each row execute function imprelio_private.check_vehicle_calendar_booking();

create or replace function imprelio_private.check_vehicle_maintenance()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  maintenance daterange := imprelio_private.vehicle_maintenance_period(new.fields);
  maintenance_window tsrange;
begin
  if maintenance is null then return new; end if;
  if tg_op = 'UPDATE' and maintenance is not distinct from imprelio_private.vehicle_maintenance_period(old.fields) then
    return new;
  end if;
  perform imprelio_private.lock_live_records(new.organization_id);
  maintenance_window := tsrange(lower(maintenance)::timestamp, upper(maintenance)::timestamp, '[)');
  if exists (
    select 1 from public.vehicle_assignments a cross join lateral jsonb_array_elements(a.periods) booked(period)
    where a.organization_id = new.organization_id and a.vehicle_id = new.id
      and imprelio_private.vehicle_booking_window(booked.period) && maintenance_window
  ) or imprelio_private.vehicle_calendar_booking(new.organization_id, new.id, null, null, array[maintenance_window]) is not null then
    raise exception 'Il periodo di manutenzione si sovrappone a un’assegnazione del veicolo' using errcode = '23P01';
  end if;
  return new;
end;
$$;

-- Apply the same rule when the operator starts on the Calendar side.
do $$
declare
  definition text := pg_catalog.pg_get_functiondef('imprelio_private.check_schedule_occupations(uuid,jsonb,uuid)'::regprocedure);
  old_match text := 'or s.site_id is distinct from r.site_id)';
begin
  if strpos(definition, old_match) = 0 then raise exception 'Definizione delle occupazioni del Calendario inattesa'; end if;
  execute replace(definition, old_match, $rule$
    or s.site_id is distinct from r.site_id
    or (intervention is not null and s.source = 'programme' and s.resource_kind = 'vehicle' and exists (
      select from public.vehicle_assignments booked
      join public.interventions pending on pending.organization_id = org and pending.id = intervention
      where booked.organization_id = org and booked.id = s.id
        and not imprelio_private.same_vehicle_deployment(org, s.work_date, booked.site_id, booked.assignee_id,
          pending.site_id, pending.assignee_ids)
    )))
  $rule$);
end;
$$;

-- The active application calls v6. Its owner still invokes these routines
-- internally where the common availability checks run inside the same lock.
revoke all on function public.imprelio_programme_write(uuid,jsonb), public.imprelio_programme_write_v2(uuid,jsonb),
  public.imprelio_programme_write_v3(uuid,jsonb), public.imprelio_programme_write_v4(uuid,jsonb),
  public.imprelio_programme_write_v5(uuid,jsonb), public.imprelio_programme_staff_write_v2(uuid,jsonb),
  public.imprelio_programme_staff_write_v3(uuid,jsonb) from public, anon, authenticated;
