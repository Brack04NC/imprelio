create table imprelio_private.schedule_absence_exclusions (
  organization_id uuid not null references public.organizations on delete cascade,
  source_kind text not null check (source_kind in ('programme', 'intervention')),
  source_key text not null,
  source_id uuid,
  person_id uuid not null,
  work_date date not null,
  windows tsmultirange not null check (not isempty(windows)),
  pending xid8,
  primary key (organization_id, source_kind, source_key, person_id, work_date)
);

alter table imprelio_private.schedule_absence_exclusions enable row level security;
revoke all on imprelio_private.schedule_absence_exclusions from public, anon, authenticated;
create index schedule_absence_exclusions_lookup on imprelio_private.schedule_absence_exclusions
  (organization_id, source_kind, source_id, person_id, work_date) where pending is null;

create function imprelio_private.schedule_exclusion_windows(org uuid, source_kind text, source_id uuid, work_day date, person uuid)
returns tsmultirange language sql stable set search_path = '' as $$
  select coalesce((select e.windows from imprelio_private.schedule_absence_exclusions e
    where e.organization_id = org and e.source_kind = $2 and e.source_id = $3
      and e.person_id = person and e.work_date = work_day and e.pending is null), '{}'::tsmultirange)
$$;

create function imprelio_private.current_schedule_absences(org uuid, person uuid, work_day date)
returns tsmultirange language sql stable set search_path = '' as $$
  select coalesce(range_agg(tsrange(work_day + coalesce(a.start_time, time '00:00'),
    work_day + coalesce(a.end_time, time '24:00'), '[)')), '{}'::tsmultirange)
  from public.attendance_entries a where a.organization_id = org and a.person_id = person
    and a.work_date = work_day and a.kind <> 'work'
$$;

create function imprelio_private.schedule_request_people(org uuid, requests jsonb, intervention uuid)
returns table(source_key text, site_id uuid, work_date date, person_id uuid, resource_kind text, span tsrange)
language sql stable set search_path = '' as $$
  select coalesce(intervention::text, item.site_id::text || '/' || assignee.id::text), item.site_id, item.work_date,
    person.resource_id, person.resource_kind,
    tsrange(item.work_date + coalesce(slot.start_time, time '00:00'), item.work_date + coalesce(slot.end_time, time '24:00'), '[)')
  from jsonb_to_recordset(requests) item(site_id uuid, work_date date, periods jsonb, assignee_ids uuid[])
  cross join lateral jsonb_to_recordset(item.periods) slot(start_time time, end_time time)
  cross join lateral unnest(item.assignee_ids) assignee(id)
  cross join lateral imprelio_private.schedule_resource_ids(org, item.work_date, array[assignee.id], null, null) person
$$;

create function imprelio_private.schedule_absence_review(org uuid, requests jsonb, intervention uuid)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  day_blocks jsonb;
  fully_absent jsonb;
  summaries jsonb;
  warnings jsonb;
begin
  with requested as (
    select p.source_key, p.work_date, p.person_id, range_agg(p.span) as scheduled
    from imprelio_private.schedule_request_people(org, requests, intervention) p
    join public.operation_records person on person.organization_id = org and person.id = p.person_id and not person.archived
    where p.resource_kind = 'person' group by p.source_key, p.work_date, p.person_id
  ), partials as (
    select r.*, r.scheduled * imprelio_private.current_schedule_absences(org, r.person_id, r.work_date) as excluded
    from requested r
  ), by_person as (
    select work_date, person_id, range_agg(scheduled) as scheduled, range_agg(excluded) as excluded
    from partials group by work_date, person_id
  )
  select coalesce((select jsonb_agg(to_jsonb(p) order by p.work_date, p.source_key, p.person_id) from partials p
      where not isempty(p.excluded)), '[]'::jsonb),
    coalesce((select jsonb_agg(to_jsonb(p) order by p.work_date, p.person_id) from by_person p
      where not isempty(p.excluded)), '[]'::jsonb)
  into summaries, day_blocks;

  select jsonb_build_object('resource_kind', 'person', 'reason', 'absence', 'resource_name', person.title,
    'work_date', b.work_date, 'start_time', to_char(a.start_time, 'HH24:MI'), 'end_time', to_char(a.end_time, 'HH24:MI'),
    'absence_kind', case when imprelio_private.can_manage_attendance(org) then a.kind end)
  into fully_absent
  from jsonb_to_recordset(day_blocks) b(work_date date, person_id uuid, scheduled tsmultirange, excluded tsmultirange)
  join public.operation_records person on person.organization_id = org and person.id = b.person_id
  left join lateral (
    select att.kind, att.start_time, att.end_time from public.attendance_entries att
    where att.organization_id = org and att.work_date = b.work_date and att.person_id = b.person_id and att.kind <> 'work'
      and b.scheduled && tsmultirange(tsrange(b.work_date + coalesce(att.start_time, time '00:00'),
        b.work_date + coalesce(att.end_time, time '24:00'), '[)'))
    order by att.start_time nulls first, att.id limit 1
  ) a on true
  where isempty(b.scheduled - b.excluded)
  order by b.work_date, person.title, b.person_id limit 1;
  if fully_absent is not null then perform imprelio_private.raise_schedule_block(fully_absent); end if;

  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
    'source', 'absence', 'resource_kind', 'person', 'resource_id', b.person_id,
    'resource_title', person.title, 'site_title', 'Assenza parziale', 'date', b.work_date,
    'start_time', to_char(lower(absent.span), 'HH24:MI'), 'end_time',
      case when upper(absent.span)::date > b.work_date then '24:00' else to_char(upper(absent.span), 'HH24:MI') end,
    'absence_kind', case when imprelio_private.can_manage_attendance(org) then cause.kind end,
    'available_slots', available.slots)) || jsonb_build_object('source_id', null, 'site_id', null)
    order by b.work_date, lower(absent.span), person.title, b.person_id), '[]'::jsonb)
  into warnings
  from jsonb_to_recordset(day_blocks) b(work_date date, person_id uuid, scheduled tsmultirange, excluded tsmultirange)
  join public.operation_records person on person.organization_id = org and person.id = b.person_id
  cross join lateral unnest(b.excluded) absent(span)
  left join lateral (
    select case when count(distinct att.kind) = 1 then min(att.kind) end as kind
    from public.attendance_entries att
    where att.organization_id = org and att.work_date = b.work_date and att.person_id = b.person_id and att.kind <> 'work'
      and tsrange(b.work_date + coalesce(att.start_time, time '00:00'),
        b.work_date + coalesce(att.end_time, time '24:00'), '[)') && absent.span
  ) cause on true
  cross join lateral (select jsonb_agg(jsonb_build_object('start_time', to_char(lower(remaining.span), 'HH24:MI'),
    'end_time', case when upper(remaining.span)::date > b.work_date then '24:00' else to_char(upper(remaining.span), 'HH24:MI') end)
    order by lower(remaining.span)) as slots from unnest(b.scheduled - b.excluded) remaining(span)) available;
  return jsonb_build_object('exclusions', summaries, 'warnings', warnings);
end;
$$;

create function imprelio_private.confirm_schedule_absences(org uuid, mutation jsonb, review jsonb)
returns void language plpgsql stable set search_path = '' as $$
declare
  warnings jsonb := review->'warnings';
  token text := md5(jsonb_build_array(org, auth.uid(), mutation - 'confirm_conflicts', review)::text);
  summary jsonb;
begin
  if mutation ? 'confirm_conflicts' and (jsonb_typeof(mutation->'confirm_conflicts') is distinct from 'string'
    or (mutation->>'confirm_conflicts') !~ '^[0-9a-f]{32}$') then
    raise exception 'Conferma delle assenze parziali non valida.' using errcode = '22023';
  end if;
  if jsonb_array_length(warnings) > 0 and mutation->>'confirm_conflicts' is distinct from token then
    select jsonb_agg(value order by position) into summary
    from jsonb_array_elements(warnings) with ordinality as item(value, position) where position <= 100;
    raise exception 'Il personale è disponibile solo per una parte della fascia.' using errcode = 'P0420',
      detail = jsonb_build_object('token', token, 'conflicts', summary, 'total', jsonb_array_length(warnings))::text;
  end if;
end;
$$;

create function imprelio_private.stage_schedule_exclusions(org uuid, source text, intervention uuid, review jsonb)
returns void language sql set search_path = '' as $$
  insert into imprelio_private.schedule_absence_exclusions as saved
    (organization_id, source_kind, source_key, source_id, person_id, work_date, windows, pending)
  select org, source, item.source_key, coalesce(intervention, previous.id), item.person_id, item.work_date,
    item.excluded, pg_current_xact_id()
  from jsonb_to_recordset(review->'exclusions') item(source_key text, person_id uuid, work_date date, excluded tsmultirange)
  left join public.site_staff_assignments previous on source = 'programme' and previous.organization_id = org
    and item.source_key = previous.site_id::text || '/' || previous.assignee_id::text
  on conflict (organization_id, source_kind, source_key, person_id, work_date) do update
    set source_id = excluded.source_id, pending = excluded.pending,
      windows = case when saved.source_id is not distinct from excluded.source_id
        then saved.windows + excluded.windows else excluded.windows end
$$;

create function imprelio_private.finish_schedule_exclusions(org uuid, source text)
returns void language plpgsql set search_path = '' as $$
begin
  if source = 'programme' then
    update imprelio_private.schedule_absence_exclusions e set source_id = a.id, pending = null
    from public.site_staff_assignments a where a.organization_id = org and e.organization_id = org
      and e.source_kind = 'programme' and e.source_key = a.site_id::text || '/' || a.assignee_id::text
      and e.pending = pg_current_xact_id_if_assigned();
  else
    update imprelio_private.schedule_absence_exclusions e set pending = null where e.organization_id = org
      and e.source_kind = 'intervention' and e.pending = pg_current_xact_id_if_assigned();
  end if;
  delete from imprelio_private.schedule_absence_exclusions e where e.organization_id = org
    and e.source_kind = source and e.pending = pg_current_xact_id_if_assigned();
end;
$$;

-- Keep advanced Programme confirmation private to the transaction. Existing
-- roster writers are still blocked by 059 unless the exact range was staged.
create or replace function imprelio_private.check_staff_availability()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  requested tsmultirange;
  previous tsmultirange;
  absence record;
  details jsonb;
begin
  perform imprelio_private.lock_live_records(new.organization_id);
  select range_agg(imprelio_private.vehicle_booking_window(p.value)) into requested
    from jsonb_array_elements(new.periods) p(value);
  if tg_op = 'UPDATE' then
    if (new.organization_id, new.site_id, new.assignee_id) = (old.organization_id, old.site_id, old.assignee_id) then
      select range_agg(imprelio_private.vehicle_booking_window(p.value)) into previous
        from jsonb_array_elements(old.periods) p(value);
      requested := requested - coalesce(previous, '{}'::tsmultirange);
    end if;
  end if;
  if isempty(requested) then return new; end if;

  with recipients as (
    select staff.id as person_id, requested as windows
    from public.operation_records staff
    where staff.organization_id = new.organization_id and staff.id = new.assignee_id
      and staff.kind in ('employee', 'worker') and not staff.archived
    union all
    select member.person_id, requested * tsmultirange(tsrange(
      member.start_date::timestamp, (member.end_date + 1)::timestamp, '[)'))
    from public.crew_memberships member
    where member.organization_id = new.organization_id and member.crew_id = new.assignee_id
  )
  select entry.id, entry.person_id, entry.work_date, entry.kind, entry.start_time, entry.end_time, person.title
    into absence
  from recipients recipient
  join public.operation_records person on person.organization_id = new.organization_id and person.id = recipient.person_id
    and not person.archived and not imprelio_private.is_trashed(new.organization_id, 'operation', person.id)
  cross join lateral unnest(recipient.windows) as requested_window(span)
  join public.attendance_entries entry on entry.organization_id = new.organization_id and entry.person_id = recipient.person_id
    and entry.work_date between lower(requested_window.span)::date and upper(requested_window.span)::date
    and entry.kind <> 'work'
    and requested_window.span && tsrange(entry.work_date + coalesce(entry.start_time, time '00:00'),
      entry.work_date + coalesce(entry.end_time, time '24:00'), '[)')
  where not exists (
    select from imprelio_private.schedule_absence_exclusions x where x.organization_id = new.organization_id
      and x.source_kind = 'programme' and x.source_key = new.site_id::text || '/' || new.assignee_id::text
      and x.person_id = recipient.person_id and x.work_date = entry.work_date and x.pending = pg_current_xact_id_if_assigned()
      and x.windows @> (requested_window.span * tsrange(entry.work_date + coalesce(entry.start_time, time '00:00'),
        entry.work_date + coalesce(entry.end_time, time '24:00'), '[)'))
  )
  order by entry.work_date, entry.start_time nulls first, person.title, entry.id limit 1;

  if found then
    details := jsonb_build_object('person_name', absence.title, 'work_date', absence.work_date,
      'start_time', to_char(absence.work_date + absence.start_time, 'HH24:MI'),
      'end_time', to_char(absence.work_date + absence.end_time, 'HH24:MI'));
    if imprelio_private.can_manage_attendance(new.organization_id) then
      details := details || jsonb_build_object('absence', jsonb_build_object(
        'entry_id', absence.id, 'person_id', absence.person_id, 'kind', absence.kind));
    end if;
    raise exception 'La persona non è disponibile nelle ore selezionate.' using errcode = 'PZ059', detail = details::text;
  end if;
  return new;
end;
$$;

create function imprelio_private.check_schedule_occupations(org uuid, requests jsonb, intervention uuid default null)
returns void language plpgsql set search_path = '' as $$
declare problem jsonb;
begin
  with requested_people as materialized (
    select p.source_key, p.site_id, p.work_date, p.resource_kind, p.person_id as resource_id,
      tsmultirange(p.span) - case when p.resource_kind = 'person' then
        imprelio_private.current_schedule_absences(org, p.person_id, p.work_date) +
          imprelio_private.schedule_exclusion_windows(org, case when intervention is null then 'programme' else 'intervention' end,
            coalesce(intervention, a.id), p.work_date, p.person_id) else '{}'::tsmultirange end as spans
    from imprelio_private.schedule_request_people(org, requests, intervention) p
    left join public.site_staff_assignments a on intervention is null and a.organization_id = org
      and p.source_key = a.site_id::text || '/' || a.assignee_id::text
  ), requested as materialized (
    select * from requested_people
    union all
    select null, item.site_id, item.work_date, 'vehicle', vehicle.id,
      tsmultirange(tsrange(item.work_date + coalesce(slot.start_time, time '00:00'),
        item.work_date + coalesce(slot.end_time, time '24:00'), '[)'))
    from jsonb_to_recordset(requests) item(site_id uuid, work_date date, periods jsonb, vehicle_ids uuid[])
    cross join lateral jsonb_to_recordset(item.periods) slot(start_time time, end_time time)
    cross join lateral unnest(item.vehicle_ids) vehicle(id)
    where vehicle.id is not null
  ), days as (
    select distinct work_date from requested where not isempty(spans)
  ), calendar as (
    select 'intervention'::text as source, j.id, j.id::text as source_key, j.site_id, j.due_date as work_date,
      r.resource_kind, r.resource_id, tsmultirange(tsrange(j.due_date + j.time, j.due_date + j.end_time, '[)')) as spans
    from days d join public.interventions j on j.organization_id = org and j.due_date = d.work_date
    cross join lateral imprelio_private.schedule_resource_ids(org, d.work_date, j.assignee_ids, null, j.vehicle_ids) r
    where j.id is distinct from intervention and j.time is not null and j.end_time is not null
      and not imprelio_private.is_trashed(org, 'site', j.site_id)
      and not imprelio_private.is_trashed(org, 'intervention', j.id)
  ), staffing as (
    select 'programme'::text, a.id, a.site_id::text || '/' || a.assignee_id::text, a.site_id, d.work_date,
      r.resource_kind, r.resource_id, tsmultirange(tsrange(d.work_date + coalesce(slot.start_time, time '00:00'),
        d.work_date + coalesce(slot.end_time, time '24:00'), '[)'))
    from public.site_staff_assignments a
    cross join lateral jsonb_to_recordset(a.periods) slot(start_date date, end_date date, start_time time, end_time time)
    join days d on d.work_date between slot.start_date and slot.end_date
    cross join lateral imprelio_private.schedule_resource_ids(org, d.work_date, array[a.assignee_id], null, null) r
    where a.organization_id = org and not imprelio_private.is_trashed(org, 'site', a.site_id)
  ), vehicle_assignments as (
    select 'programme'::text, a.id, a.id::text, a.site_id, d.work_date, 'vehicle'::text, a.vehicle_id,
      tsmultirange(imprelio_private.vehicle_booking_window(p.value) *
        tsrange(d.work_date::timestamp, (d.work_date + 1)::timestamp, '[)'))
    from public.vehicle_assignments a cross join lateral jsonb_array_elements(a.periods) p(value)
    join days d on d.work_date between (p.value->>'start_date')::date and (p.value->>'end_date')::date
    where intervention is not null and a.organization_id = org and not imprelio_private.is_trashed(org, 'site', a.site_id)
  ), sources as (
    select * from calendar union all select * from staffing union all select * from vehicle_assignments
  ), actual as (
    select s.*, s.spans - case when s.resource_kind = 'person' then
      imprelio_private.current_schedule_absences(org, s.resource_id, s.work_date) +
      imprelio_private.schedule_exclusion_windows(org, s.source, s.id, s.work_date, s.resource_id)
      else '{}'::tsmultirange end as actual_spans
    from sources s
  ), matching as (
    select s.*, other.span
    from actual s join requested r using (work_date, resource_kind, resource_id)
    cross join lateral unnest(s.actual_spans) other(span)
    where r.spans && tsmultirange(other.span)
      and (s.source = case when intervention is null then 'programme' else 'intervention' end
        or s.site_id is distinct from r.site_id)
      and (intervention is not null or s.source <> 'programme' or s.source_key is distinct from r.source_key)
  )
  select jsonb_build_object('resource_kind', case when m.resource_kind = 'crew' then 'person' else m.resource_kind end,
    'reason', 'occupied', 'resource_name', person.title, 'work_date', m.work_date,
    'site_title', case when m.site_id is null then 'Senza cantiere' when imprelio_private.can_plan_site(org, m.site_id)
      then site.name else 'Altro cantiere' end,
    'start_time', to_char(lower(m.span), 'HH24:MI'), 'end_time',
      case when upper(m.span)::date > m.work_date then '24:00' else to_char(upper(m.span), 'HH24:MI') end)
  into problem
  from matching m join public.operation_records person on person.organization_id = org and person.id = m.resource_id
  left join public.sites site on site.organization_id = org and site.id = m.site_id
  order by m.work_date, lower(m.span), person.title, m.id limit 1;
  if problem is not null then perform imprelio_private.raise_schedule_block(problem); end if;
end;
$$;

create or replace function imprelio_private.check_scheduling_availability(org uuid, requests jsonb)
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
  from (select value, work_date, title from blocked_staff
    union all select value, work_date, title from blocked_assets) blocks
  order by work_date, title, value
  limit 1;
  if problem is not null then perform imprelio_private.raise_schedule_block(problem); end if;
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
  review jsonb;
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
    review := imprelio_private.schedule_absence_review(org, requests, target);
    perform imprelio_private.stage_schedule_exclusions(org, 'intervention', target, review);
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
    perform imprelio_private.finish_schedule_exclusions(org, 'intervention');
    delete from imprelio_private.schedule_absence_exclusions e where e.organization_id = org
      and e.source_kind = 'intervention' and e.source_id = target and e.work_date <> work_day;
    if ends_at is not null then perform imprelio_private.check_schedule_occupations(org, requests, target); end if;
    perform imprelio_private.confirm_schedule_absences(org, payload, review);
  end if;
end;
$$;

create or replace function public.imprelio_programme_write_v6(org uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  operation text := payload->>'action';
  unconfirmed jsonb := payload - 'confirm_conflicts';
  saved jsonb;
  requests jsonb;
  availability jsonb;
  review jsonb;
  requested_site uuid;
  absence_detail text;
  absence jsonb;
begin
  if not imprelio_private.can_plan(org) then
    raise exception 'Azienda non accessibile.' using errcode = '42501';
  end if;
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > 1048576 then
    raise exception 'Dati del programma non validi.' using errcode = '22023';
  end if;
  perform imprelio_private.lock_live_records(org);
  requests := imprelio_private.programme_conflict_requests(unconfirmed);
  for requested_site in select distinct (item->>'site_id')::uuid from jsonb_array_elements(requests) item loop
    perform imprelio_private.programme_check_site(org, requested_site);
  end loop;
  if operation = 'staff_edit' then
    perform imprelio_private.programme_check_site(org, (unconfirmed->>'previous_site_id')::uuid);
  end if;
  availability := imprelio_private.programme_availability_requests(unconfirmed, null, requests);
  perform imprelio_private.check_scheduling_availability(org, availability);
  review := imprelio_private.schedule_absence_review(org, availability, null);
  perform imprelio_private.stage_schedule_exclusions(org, 'programme', null, review);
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
  end;
  availability := imprelio_private.programme_availability_requests(unconfirmed, saved, requests);
  perform imprelio_private.check_scheduling_availability(org, availability);
  review := imprelio_private.schedule_absence_review(org, availability, null);
  perform imprelio_private.stage_schedule_exclusions(org, 'programme', null, review);
  perform imprelio_private.finish_schedule_exclusions(org, 'programme');
  if operation = 'staff_remove' or (
    operation = 'staff_edit' and (unconfirmed->>'previous_site_id', unconfirmed->>'previous_assignee_id', unconfirmed->>'previous_work_date')
      is distinct from (unconfirmed->>'site_id', unconfirmed->>'assignee_id', unconfirmed->>'work_date')
  ) then
    delete from imprelio_private.schedule_absence_exclusions e where e.organization_id = org and e.source_kind = 'programme'
      and e.source_key = coalesce(unconfirmed->>'previous_site_id', unconfirmed->>'site_id')
        || '/' || coalesce(unconfirmed->>'previous_assignee_id', unconfirmed->>'assignee_id')
      and e.work_date = coalesce(unconfirmed->>'previous_work_date', unconfirmed->>'work_date')::date;
  end if;
  perform imprelio_private.check_scheduling_stock(org, requests);
  perform imprelio_private.check_schedule_occupations(org, requests);
  perform imprelio_private.confirm_schedule_absences(org, payload, review);
  return saved;
end;
$$;


revoke all on function imprelio_private.schedule_exclusion_windows(uuid,text,uuid,date,uuid),
  imprelio_private.current_schedule_absences(uuid,uuid,date), imprelio_private.schedule_request_people(uuid,jsonb,uuid),
  imprelio_private.schedule_absence_review(uuid,jsonb,uuid), imprelio_private.confirm_schedule_absences(uuid,jsonb,jsonb),
  imprelio_private.stage_schedule_exclusions(uuid,text,uuid,jsonb), imprelio_private.finish_schedule_exclusions(uuid,text),
  imprelio_private.check_schedule_occupations(uuid,jsonb,uuid)
  from public, anon, authenticated;
