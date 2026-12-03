alter table public.interventions
  add column equipment_ids uuid[] check (cardinality(equipment_ids) <= 100 and array_position(equipment_ids, null) is null),
  add column vehicle_ids uuid[] check (cardinality(vehicle_ids) <= 100 and array_position(vehicle_ids, null) is null);

create function public.imprelio_intervention_resources(org uuid, site uuid)
returns table (id uuid, title text, kind text)
language sql stable security definer set search_path = '' as $$
  select r.id, r.title, case r.fields->>'category' when 'vehicles' then 'vehicle' else 'equipment' end
  from public.operation_records r
  where r.organization_id = org and r.kind = 'article' and r.status = 'active' and not r.archived
    and r.fields->>'category' in ('equipment', 'vehicles')
    and not imprelio_private.is_trashed(org, 'operation', r.id)
    and imprelio_private.can_plan_site(org, site) and exists (
      select from public.sites s where s.organization_id = org and s.id = site
        and not imprelio_private.is_trashed(org, 'site', s.id)
    )
$$;

-- A crew reserves both its own identity and the time of its members on that date.
create function imprelio_private.schedule_resource_ids(org uuid, work_day date, staff uuid[], equipment uuid[], vehicles uuid[])
returns table (resource_kind text, resource_id uuid)
language sql stable set search_path = '' as $$
  select case a.kind when 'crew' then 'crew' else 'person' end, a.id
  from public.operation_records a
  where a.organization_id = org and a.id = any(staff) and a.kind in ('crew','worker','employee')
    and not imprelio_private.is_trashed(org, 'operation', a.id)
  union
  select 'person', p.id
  from public.operation_records a
  cross join lateral imprelio_private.crew_members_on(org, a.id, work_day) member
  join public.operation_records p on p.organization_id = org and p.id = member.person_id
  where a.organization_id = org and a.id = any(staff) and a.kind = 'crew'
    and not imprelio_private.is_trashed(org, 'operation', a.id)
    and not imprelio_private.is_trashed(org, 'operation', p.id)
  union
  select 'equipment', id from unnest(equipment) ids(id)
  union
  select 'vehicle', id from unnest(vehicles) ids(id)
$$;

create function imprelio_private.check_schedule_conflicts(org uuid, requests jsonb, mutation jsonb, intervention uuid default null)
returns void language plpgsql stable set search_path = '' as $$
declare
  submitted text := mutation->>'confirm_conflicts';
  token text;
  details jsonb;
  total integer;
begin
  if mutation ? 'confirm_conflicts' and (jsonb_typeof(mutation->'confirm_conflicts') is distinct from 'string'
    or submitted !~ '^[0-9a-f]{32}$') then
    raise exception 'Conferma delle sovrapposizioni non valida.' using errcode = '22023';
  end if;
  if requests is null or requests = '[]'::jsonb then return; end if;

  with requested as materialized (
    select item.site_id, item.work_date, r.resource_kind, r.resource_id,
      tsrange(item.work_date + coalesce(slot.start_time, time '00:00'),
        item.work_date + coalesce(slot.end_time, time '24:00'), '[)') as span
    from jsonb_to_recordset(requests) item(site_id uuid, work_date date, periods jsonb,
      assignee_ids uuid[], equipment_ids uuid[], vehicle_ids uuid[])
    cross join lateral jsonb_to_recordset(item.periods) slot(start_time time, end_time time)
    cross join lateral imprelio_private.schedule_resource_ids(org, item.work_date,
      item.assignee_ids, item.equipment_ids, item.vehicle_ids) r
  ), days as (
    select distinct work_date from requested
  ), calendar_slots as (
    select 'intervention'::text as source, j.id, j.site_id, j.due_date as work_date,
      tsrange(j.due_date + j.time, j.due_date + j.end_time, '[)') as span, r.resource_kind, r.resource_id
    from days d
    join public.interventions j on j.organization_id = org and j.due_date = d.work_date
    cross join lateral imprelio_private.schedule_resource_ids(org, j.due_date,
      j.assignee_ids, j.equipment_ids, j.vehicle_ids) r
    where j.id is distinct from intervention and j.time is not null and j.end_time is not null
      and not imprelio_private.is_trashed(org, 'site', j.site_id)
      and not imprelio_private.is_trashed(org, 'intervention', j.id)
  ), programme_staff_slots as (
    select 'programme'::text, a.id, a.site_id, d.work_date,
      tsrange(d.work_date + coalesce(slot.start_time, time '00:00'),
        d.work_date + coalesce(slot.end_time, time '24:00'), '[)'), r.resource_kind, r.resource_id
    from public.site_staff_assignments a
    cross join lateral jsonb_to_recordset(a.periods) slot(start_date date, end_date date, start_time time, end_time time)
    join days d on d.work_date between slot.start_date and slot.end_date
    cross join lateral imprelio_private.schedule_resource_ids(org, d.work_date, array[a.assignee_id], null, null) r
    where intervention is not null and a.organization_id = org
      and not imprelio_private.is_trashed(org, 'site', a.site_id)
  ), programme_equipment_slots as (
    select 'programme'::text, a.id, a.site_id, a.work_date,
      tsrange(a.work_date + coalesce(slot.start_time, time '00:00'),
        a.work_date + coalesce(slot.end_time, time '24:00'), '[)'), 'equipment'::text, a.article_id
    from days d
    join public.programme_equipment_assignments a on a.organization_id = org and a.work_date = d.work_date
    cross join lateral jsonb_to_recordset(coalesce(a.time_slots,
      jsonb_build_array(jsonb_build_object('start_time', a.start_time, 'end_time', a.end_time)))) slot(start_time time, end_time time)
    where intervention is not null
      and not imprelio_private.is_trashed(org, 'site', a.site_id)
      and not imprelio_private.is_trashed(org, 'operation', a.assignee_id)
  ), programme_vehicle_slots as (
    select 'programme'::text, a.id, a.site_id, d.work_date,
      imprelio_private.vehicle_booking_window(p.value) * tsrange(d.work_date::timestamp, (d.work_date + 1)::timestamp, '[)'),
      'vehicle'::text, a.vehicle_id
    from public.vehicle_assignments a
    cross join lateral jsonb_array_elements(a.periods) p(value)
    join days d on d.work_date between (p.value->>'start_date')::date and (p.value->>'end_date')::date
    where intervention is not null and a.organization_id = org
      and not imprelio_private.is_trashed(org, 'site', a.site_id)
  ), scheduled as (
    select * from calendar_slots union all select * from programme_staff_slots
    union all select * from programme_equipment_slots union all select * from programme_vehicle_slots
  ), matches as (
    select distinct s.*
    from scheduled s join requested r using (work_date, resource_kind, resource_id)
    where s.span && r.span and s.site_id is distinct from r.site_id
  ), ordered as (
    select m.*, row_number() over (order by m.work_date, lower(m.span), upper(m.span),
      m.source, m.id, m.resource_kind, m.resource_id) as position
    from matches m
  )
  select md5(jsonb_build_array(org, auth.uid(), mutation - 'confirm_conflicts', jsonb_agg(
      jsonb_build_array(m.source, m.id, m.site_id, m.work_date, m.span, m.resource_kind, m.resource_id) order by m.position))::text),
    jsonb_agg(jsonb_build_object(
      'source', m.source, 'source_id', case when access.permitted then m.id end,
      'resource_kind', m.resource_kind, 'resource_id', m.resource_id, 'resource_title', reference.title,
      'site_id', case when access.permitted then m.site_id end,
      'site_title', case when m.site_id is null then 'Senza cantiere' when access.permitted then s.name else 'Altro cantiere' end,
      'date', m.work_date,
      'start_time', case when m.span <> tsrange(m.work_date::timestamp, (m.work_date + 1)::timestamp, '[)')
        then to_char(lower(m.span), 'HH24:MI') end,
      'end_time', case when m.span = tsrange(m.work_date::timestamp, (m.work_date + 1)::timestamp, '[)') then null
        when upper(m.span)::date > m.work_date then '24:00' else to_char(upper(m.span), 'HH24:MI') end
    ) order by m.position) filter (where m.position <= 100), count(*)::integer
    into token, details, total
  from ordered m
  join public.operation_records reference on reference.organization_id = org and reference.id = m.resource_id
  left join public.sites s on s.organization_id = org and s.id = m.site_id
  cross join lateral (select case when m.site_id is null then imprelio_private.can_use_stock(org)
    else imprelio_private.can_plan_site(org, m.site_id) end as permitted) access;

  if total > 0 and submitted is distinct from token then
    raise exception 'Alcune risorse sono già impegnate nella fascia scelta.' using errcode = 'P0420',
      detail = jsonb_build_object('token', token, 'conflicts', details, 'total', total)::text;
  end if;
end;
$$;

create function imprelio_private.intervention_resources(org uuid, incoming jsonb, previous uuid[], category text)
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
        and r.kind = 'article' and r.fields->>'category' = category and r.status = 'active'
        and not r.archived and not imprelio_private.is_trashed(org, 'operation', r.id)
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
  maintained text;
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
    if array_position(selected, null) is not null or exists (
      select 1 from unnest(selected) as choice(id)
      where not coalesce(choice.id = any(previous.assignee_ids), false) and not exists (
        select 1 from public.operation_records r where r.organization_id = org and r.id = choice.id
          and r.kind in ('employee', 'worker', 'crew') and not r.archived
          and not imprelio_private.is_trashed(org, 'operation', r.id)
      )
    ) then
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
    select r.title into maintained from public.operation_records r
    where r.organization_id = org and r.id = any(vehicles)
      and imprelio_private.vehicle_maintenance_period(r.fields) @> work_day
    order by r.id limit 1;
    if maintained is not null then
      raise exception 'Veicolo in manutenzione nel giorno scelto. %', maintained using errcode = '23P01';
    end if;
    if begins_at is not null and ends_at is not null then
      perform imprelio_private.check_schedule_conflicts(org, jsonb_build_array(jsonb_build_object(
        'site_id', site, 'work_date', work_day, 'periods', jsonb_build_array(jsonb_build_object('start_time', begins_at, 'end_time', ends_at)),
        'assignee_ids', selected, 'equipment_ids', equipment, 'vehicle_ids', vehicles)), payload, target);
    end if;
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
end;
$$;

create function imprelio_private.programme_conflict_requests(payload jsonb)
returns jsonb language sql stable set search_path = '' as $$
  with subjects as (
    select row.value as item, jsonb_build_array(row.value->'assignee_id') as staff, null::jsonb as equipment, null::jsonb as vehicles
    from jsonb_array_elements(case payload->>'action'
      when 'staff_with_resources' then payload->'entries' when 'staff_batch' then payload->'entries'
      when 'staff_save' then jsonb_build_array(payload) when 'staff_edit' then jsonb_build_array(payload)
      else '[]'::jsonb end) row(value)
    union all
    select payload, null, jsonb_build_array(payload->'article_id'), null where payload->>'action' = 'equipment_save'
    union all
    select payload, case when (payload->>'add_staff')::boolean then jsonb_build_array(payload->'assignee_id') end,
      null, jsonb_build_array(payload->'vehicle_id') where payload->>'action' = 'vehicle_save'
    union all
    select payload #> '{entries,0}', null,
      case when payload ? 'equipment_items' then (select jsonb_agg(e.value->'article_id')
        from jsonb_array_elements(payload->'equipment_items') e(value))
        when payload ? 'equipment' then jsonb_build_array(payload #> '{equipment,article_id}') end,
      case when payload ? 'vehicle' then jsonb_build_array(payload #> '{vehicle,vehicle_id}') end
    where payload->>'action' = 'staff_with_resources'
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'site_id', item->>'site_id', 'work_date', item->>'work_date',
    'periods', imprelio_private.programme_day_periods(item, (item->>'work_date')::date),
    'assignee_ids', staff, 'equipment_ids', equipment, 'vehicle_ids', vehicles)), '[]'::jsonb)
  from subjects
$$;

create function public.imprelio_programme_write_v6(org uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  operation text := payload->>'action';
  unconfirmed jsonb := payload - 'confirm_conflicts';
  saved jsonb;
begin
  if not imprelio_private.can_plan(org) then
    raise exception 'Azienda non accessibile.' using errcode = '42501';
  end if;
  perform imprelio_private.lock_live_records(org);
  if operation = 'staff_with_resources' then
    if payload ? 'equipment_items' then
      saved := public.imprelio_programme_write_v5(org, unconfirmed);
    else
      saved := public.imprelio_programme_write_v4(org, unconfirmed);
    end if;
  else
    saved := public.imprelio_programme_write_v3(org, unconfirmed);
  end if;
  -- The existing writers validate maintenance, absences, permissions and stock first.
  -- A warning aborts this transaction, including all writes in a resource bundle.
  perform imprelio_private.check_schedule_conflicts(org, imprelio_private.programme_conflict_requests(unconfirmed), payload);
  return saved;
end;
$$;

revoke all on function imprelio_private.schedule_resource_ids(uuid,date,uuid[],uuid[],uuid[]),
  imprelio_private.check_schedule_conflicts(uuid,jsonb,jsonb,uuid), imprelio_private.intervention_resources(uuid,jsonb,uuid[],text),
  imprelio_private.write_intervention(uuid,jsonb), imprelio_private.programme_conflict_requests(jsonb)
  from public, anon, authenticated;
revoke all on function public.imprelio_intervention_resources(uuid,uuid), public.imprelio_programme_write_v6(uuid,jsonb)
  from public, anon, authenticated;
grant execute on function public.imprelio_intervention_resources(uuid,uuid), public.imprelio_programme_write_v6(uuid,jsonb)
  to authenticated;
