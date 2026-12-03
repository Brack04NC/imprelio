create function imprelio_private.raise_schedule_block(problem jsonb)
returns void language plpgsql set search_path = '' as $$
begin
  raise exception 'La risorsa non è disponibile nella fascia scelta.' using errcode = 'PZ068',
    detail = jsonb_strip_nulls(problem)::text;
end;
$$;

create function imprelio_private.check_scheduling_availability(org uuid, requests jsonb)
returns void language plpgsql stable set search_path = '' as $$
declare problem jsonb;
begin
  with requested as materialized (
    select item.work_date, item.assignee_ids, item.equipment_ids, item.vehicle_ids,
      tsrange(item.work_date + coalesce(slot.start_time, time '00:00'),
        item.work_date + coalesce(slot.end_time, time '24:00'), '[)') as span
    from jsonb_to_recordset(requests) item(work_date date, periods jsonb,
      assignee_ids uuid[], equipment_ids uuid[], vehicle_ids uuid[])
    cross join lateral jsonb_to_recordset(item.periods) slot(start_time time, end_time time)
  ), absences as (
    select jsonb_build_object('resource_kind', 'person', 'reason', 'absence',
      'resource_name', person.title, 'work_date', a.work_date,
      'start_time', to_char(a.start_time, 'HH24:MI'), 'end_time', to_char(a.end_time, 'HH24:MI'),
      'absence_kind', case when imprelio_private.can_manage_attendance(org) then a.kind end) as value,
      a.work_date, a.start_time, person.title
    from requested r
    cross join lateral imprelio_private.schedule_resource_ids(org, r.work_date, r.assignee_ids, null, null) s
    join public.attendance_entries a on a.organization_id = org and a.person_id = s.resource_id
      and a.work_date = r.work_date and a.kind in ('vacation', 'leave', 'sick', 'rest', 'other')
      and r.span && tsrange(a.work_date + coalesce(a.start_time, time '00:00'),
        a.work_date + coalesce(a.end_time, time '24:00'), '[)')
    join public.operation_records person on person.organization_id = org and person.id = s.resource_id and not person.archived
    where s.resource_kind = 'person'
  ), blocked_staff as (
    select jsonb_build_object('resource_kind', 'person', 'reason', 'unavailable',
      'resource_name', coalesce(person.title, 'Persona o squadra selezionata'), 'work_date', r.work_date) as value,
      r.work_date, person.title
    from requested r cross join lateral unnest(r.assignee_ids) selected(id)
    left join public.operation_records person on person.organization_id = org and person.id = selected.id
      and person.kind in ('employee', 'worker', 'crew')
      and not imprelio_private.is_trashed(org, 'operation', person.id)
    where selected.id is not null and (person.id is null or person.archived
      or (person.kind = 'crew' and person.status = 'unavailable')
      or (person.kind in ('worker', 'employee') and person.status <> 'active'))
  ), assets as (
    select distinct r.work_date, choice.id, choice.kind
    from requested r
    cross join lateral (select e as id, 'equipment'::text as kind from unnest(r.equipment_ids) e
      union all select v, 'vehicle' from unnest(r.vehicle_ids) v) choice
    where choice.id is not null
  ), asset_state as (
    select a.*, r.title, r.status, r.archived,
      case when a.kind = 'vehicle' then imprelio_private.vehicle_maintenance_period(r.fields) end as maintenance
    from assets a left join public.operation_records r on r.organization_id = org and r.id = a.id
      and r.kind = 'article' and r.fields->>'category' = case when a.kind = 'vehicle' then 'vehicles' else 'equipment' end
      and not imprelio_private.is_trashed(org, 'operation', r.id)
  ), blocked_assets as (
    select jsonb_build_object('resource_kind', asset.kind,
      'resource_name', coalesce(asset.title, case when asset.kind = 'vehicle' then 'Veicolo selezionato' else 'Attrezzatura selezionata' end),
      'reason', case when asset.maintenance @> asset.work_date then 'maintenance' else 'unavailable' end,
      'work_date', asset.work_date,
      'maintenance_from', case when asset.maintenance @> asset.work_date then lower(asset.maintenance) end,
      'maintenance_to', case when asset.maintenance @> asset.work_date then upper(asset.maintenance) - 1 end) as value,
      asset.work_date, asset.title
    from asset_state asset
    where asset.maintenance @> asset.work_date or asset.status is distinct from 'active' or asset.archived
  )
  select value into problem
  from (select value, work_date, start_time, title, 0 as priority from absences
    union all select value, work_date, null, title, 1 from blocked_staff
    union all select value, work_date, null, title, 1 from blocked_assets) blocks
  order by work_date, priority, start_time nulls first, title, value
  limit 1;
  if problem is not null then perform imprelio_private.raise_schedule_block(problem); end if;
end;
$$;

-- Check the saved rows in this transaction. Looking at every reservation start
-- within a requested slot captures the actual peak, including disjoint periods.
create function imprelio_private.check_scheduling_stock(org uuid, requests jsonb, intervention uuid default null)
returns void language plpgsql set search_path = '' as $$
declare problem jsonb;
begin
  with wanted as materialized (
    select distinct item.work_date, article.id as article_id,
      tsrange(item.work_date + coalesce(slot.start_time, time '00:00'),
        item.work_date + coalesce(slot.end_time, time '24:00'), '[)') as span
    from jsonb_to_recordset(requests) item(work_date date, periods jsonb, equipment_ids uuid[])
    cross join lateral jsonb_to_recordset(item.periods) slot(start_time time, end_time time)
    cross join lateral unnest(item.equipment_ids) article(id)
    where article.id is not null
  ), article_days as (
    select distinct work_date, article_id from wanted
  ), programme as (
    select a.article_id, a.work_date, a.site_id, a.quantity,
      tsrange(a.work_date + coalesce(slot.start_time, time '00:00'),
        a.work_date + coalesce(slot.end_time, time '24:00'), '[)') as span
    from article_days d join public.programme_equipment_assignments a
      on a.organization_id = org and a.article_id = d.article_id and a.work_date = d.work_date
    cross join lateral jsonb_to_recordset(coalesce(a.time_slots,
      jsonb_build_array(jsonb_build_object('start_time', a.start_time, 'end_time', a.end_time)))) slot(start_time time, end_time time)
    where not imprelio_private.is_trashed(org, 'site', a.site_id)
      and not imprelio_private.is_trashed(org, 'operation', a.assignee_id)
  ), calendar as (
    select d.article_id, j.due_date as work_date, j.site_id, 1::numeric as quantity,
      case when j.time is not null and j.end_time is not null
        then tsrange(j.due_date + j.time, j.due_date + j.end_time, '[)')
        else tsrange(j.due_date::timestamp, (j.due_date + 1)::timestamp, '[)') end as span
    from article_days d join public.interventions j
      on j.organization_id = org and j.due_date = d.work_date and d.article_id = any(j.equipment_ids)
    where (j.id = intervention or (j.time is not null and j.end_time is not null))
      and not imprelio_private.is_trashed(org, 'site', j.site_id)
      and not imprelio_private.is_trashed(org, 'intervention', j.id)
  ), reservations as materialized (
    select p.*, true as planned from programme p union all select c.*, false from calendar c
  ), boundaries as (
    select article_id, work_date, lower(span) as instant from reservations
    union select article_id, work_date, upper(span) from reservations
    union select article_id, work_date, lower(span) from wanted
    union select article_id, work_date, upper(span) from wanted
  ), points as (
    select b.*
    from boundaries b where exists (
      select from wanted w where (w.article_id, w.work_date) = (b.article_id, b.work_date) and w.span @> b.instant
    )
  ), sites as (
    -- Calendar and Programme may describe the same allocation at one worksite.
    select p.article_id, p.work_date, p.instant, r.site_id, greatest(
      coalesce(sum(r.quantity) filter (where r.planned), 0),
      coalesce(sum(r.quantity) filter (where not r.planned), 0)) as demand
    from points p join reservations r on r.article_id = p.article_id and r.work_date = p.work_date and r.span @> p.instant
    group by p.article_id, p.work_date, p.instant, r.site_id
  ), totals as (
    select article_id, work_date, instant, sum(demand) as demand from sites group by article_id, work_date, instant
  ), stock as (
    select * from public.imprelio_stock_millis(org, array(select distinct article_id from wanted))
  )
  select jsonb_build_object('resource_name', item.title, 'resource_kind', 'equipment',
    'reason', 'insufficient_stock', 'work_date', t.work_date, 'start_time', to_char(t.instant, 'HH24:MI'),
    'end_time', case when next_boundary.instant::date > t.work_date then '24:00' else to_char(next_boundary.instant, 'HH24:MI') end)
    into problem
  from totals t join stock using (article_id)
  join public.operation_records item on item.organization_id = org and item.id = t.article_id
  cross join lateral (select min(b.instant) as instant from boundaries b
    where (b.article_id, b.work_date) = (t.article_id, t.work_date) and b.instant > t.instant) next_boundary
  where t.demand * 1000 > stock.millis::numeric
  order by t.work_date, t.instant, item.title, item.id
  limit 1;
  if problem is not null then perform imprelio_private.raise_schedule_block(problem); end if;
end;
$$;

create or replace function imprelio_private.intervention_resources(org uuid, incoming jsonb, previous uuid[], category text)
returns uuid[] language plpgsql stable set search_path = '' as $$
declare selected uuid[];
begin
  if incoming is null then return previous; end if;
  if jsonb_typeof(incoming) is distinct from 'array' or jsonb_array_length(incoming) > 100 then
    raise exception 'Seleziona al massimo 100 risorse per tipo.' using errcode = '22023';
  end if;
  select coalesce(array_agg(distinct value::uuid order by value::uuid), '{}'::uuid[]) into selected
  from jsonb_array_elements_text(incoming);
  if array_position(selected, null) is not null or exists (
    select from unnest(selected) choice(id)
    where not coalesce(choice.id = any(previous), false) and not exists (
      select from public.operation_records r where r.organization_id = org and r.id = choice.id
        and r.kind = 'article' and r.fields->>'category' = category
    )
  ) then raise exception 'L’attrezzatura o il veicolo selezionato non è disponibile.' using errcode = 'P0002'; end if;
  return selected;
end;
$$;

create or replace function imprelio_private.write_intervention(org uuid, payload jsonb)
returns void language plpgsql set search_path = '' as $$
declare
  target uuid := (payload->>'id')::uuid;
  site uuid := (payload->>'site_id')::uuid;
  work_day date := (payload->>'due_date')::date;
  begins_at time := (payload->>'time')::time;
  ends_at time := (payload->>'end_time')::time;
  selected uuid[];
  equipment uuid[];
  vehicles uuid[];
  requests jsonb;
  previous public.interventions%rowtype;
begin
  select j.* into previous from public.interventions j
    where j.organization_id = org and j.id = target and j.site_id = site;

  if payload ? 'assignee_ids' then
    if jsonb_typeof(payload->'assignee_ids') is distinct from 'array'
      or jsonb_array_length(payload->'assignee_ids') > 100 then
      raise exception 'Seleziona al massimo 100 persone o squadre.' using errcode = '22023';
    end if;
    select coalesce(array_agg(distinct value::uuid order by value::uuid), '{}'::uuid[])
      into selected from jsonb_array_elements_text(payload->'assignee_ids');
    if array_position(selected, null) is not null then
      raise exception 'La persona o la squadra selezionata non è disponibile.' using errcode = 'P0002';
    end if;
  else
    selected := previous.assignee_ids;
  end if;

  if not (payload ? 'end_time') and begins_at < previous.end_time
    and extract(second from begins_at) = 0 then
    ends_at := previous.end_time;
  end if;
  if ends_at is not null and (begins_at is null or begins_at >= ends_at or ends_at >= time '24:00'
    or extract(second from begins_at) <> 0 or extract(second from ends_at) <> 0) then
    raise exception 'L’ora di fine deve seguire l’ora di inizio.' using errcode = '22023';
  end if;

  equipment := imprelio_private.intervention_resources(org, payload->'equipment_ids', previous.equipment_ids, 'equipment');
  vehicles := imprelio_private.intervention_resources(org, payload->'vehicle_ids', previous.vehicle_ids, 'vehicles');

  if (work_day, begins_at, ends_at, coalesce(selected, '{}'::uuid[]), coalesce(equipment, '{}'::uuid[]), coalesce(vehicles, '{}'::uuid[]))
    is distinct from (previous.due_date, previous.time, previous.end_time, coalesce(previous.assignee_ids, '{}'::uuid[]),
      coalesce(previous.equipment_ids, '{}'::uuid[]), coalesce(previous.vehicle_ids, '{}'::uuid[])) then
    requests := jsonb_build_array(jsonb_build_object(
      'site_id', site, 'work_date', work_day, 'periods', jsonb_build_array(case when ends_at is null then '{}'::jsonb
        else jsonb_build_object('start_time', begins_at, 'end_time', ends_at) end),
      'assignee_ids', selected, 'equipment_ids', equipment, 'vehicle_ids', vehicles));
    perform imprelio_private.check_scheduling_availability(org, requests);
  end if;

  insert into public.interventions (id, organization_id, site_id, kind, zone, due_date, time, notes, status, end_time,
    assignee_ids, equipment_ids, vehicle_ids)
    values (target, org, site, payload->>'kind', payload->>'zone', work_day, begins_at, payload->>'notes',
      payload->>'status', ends_at, selected, equipment, vehicles)
    on conflict (id) do update set kind = excluded.kind, zone = excluded.zone, due_date = excluded.due_date,
      time = excluded.time, notes = excluded.notes, status = excluded.status, end_time = excluded.end_time,
      assignee_ids = excluded.assignee_ids, equipment_ids = excluded.equipment_ids, vehicle_ids = excluded.vehicle_ids
    where interventions.organization_id = org and interventions.site_id = excluded.site_id;
  if not found then raise exception 'Intervento non disponibile.' using errcode = 'P0002'; end if;
  if requests is not null then
    perform imprelio_private.check_scheduling_stock(org, requests, target);
    if ends_at is not null then perform imprelio_private.check_schedule_conflicts(org, requests, payload, target); end if;
  end if;
end;
$$;

create function imprelio_private.programme_availability_requests(payload jsonb, saved jsonb, requests jsonb)
returns jsonb language sql stable set search_path = '' as $$
  select case when payload->>'action' in ('equipment_save', 'vehicle_save') then
    requests || jsonb_build_array((requests->0) || jsonb_build_object(
      'assignee_ids', jsonb_build_array(coalesce(nullif(saved->'assignee_id', 'null'), payload->'assignee_id')),
      'equipment_ids', null, 'vehicle_ids', null))
    else requests end
$$;

create or replace function public.imprelio_programme_write_v6(org uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  operation text := payload->>'action';
  unconfirmed jsonb := payload - 'confirm_conflicts';
  saved jsonb;
  requests jsonb;
  absence_detail text;
  absence jsonb;
begin
  if not imprelio_private.can_plan(org) then
    raise exception 'Azienda non accessibile.' using errcode = '42501';
  end if;
  perform imprelio_private.lock_live_records(org);
  begin
    if operation = 'staff_with_resources' then
      if payload ? 'equipment_items' then
        saved := public.imprelio_programme_write_v5(org, unconfirmed);
      else
        saved := public.imprelio_programme_write_v4(org, unconfirmed);
      end if;
    else
      saved := public.imprelio_programme_write_v3(org, unconfirmed);
    end if;
  exception
    when sqlstate 'PZ059' then
      get stacked diagnostics absence_detail = pg_exception_detail;
      absence := absence_detail::jsonb;
      perform imprelio_private.raise_schedule_block(jsonb_build_object(
        'resource_kind', 'person', 'resource_name', absence->'person_name', 'reason', 'absence',
        'work_date', absence->'work_date', 'start_time', absence->'start_time', 'end_time', absence->'end_time',
        'absence_kind', absence#>'{absence,kind}'));
    when sqlstate 'P0002' or exclusion_violation then
      -- Translate existing maintenance and unavailable-resource failures into the
      -- structured response. A conflicting warehouse booking retains its own guard.
      if operation in ('staff_save', 'staff_edit', 'staff_batch', 'equipment_save', 'vehicle_save', 'staff_with_resources') then
        requests := imprelio_private.programme_conflict_requests(unconfirmed);
        perform imprelio_private.check_scheduling_availability(org,
          imprelio_private.programme_availability_requests(unconfirmed, null, requests));
      end if;
      raise;
  end;
  requests := imprelio_private.programme_conflict_requests(unconfirmed);
  perform imprelio_private.check_scheduling_availability(org,
    imprelio_private.programme_availability_requests(unconfirmed, saved, requests));
  perform imprelio_private.check_scheduling_stock(org, requests);
  perform imprelio_private.check_schedule_conflicts(org, requests, payload);
  return saved;
end;
$$;

revoke all on function imprelio_private.raise_schedule_block(jsonb), imprelio_private.check_scheduling_availability(uuid,jsonb),
  imprelio_private.check_scheduling_stock(uuid,jsonb,uuid), imprelio_private.programme_availability_requests(jsonb,jsonb,jsonb)
  from public, anon, authenticated;
