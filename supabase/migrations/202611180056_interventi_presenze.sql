alter table public.interventions
  add column end_time time,
  add column assignee_ids uuid[],
  add constraint interventions_end_time check (
    end_time is null or (time is not null and time < end_time and end_time < time '24:00'
      and extract(second from time) = 0 and extract(second from end_time) = 0)
  ),
  add constraint interventions_assignees check (cardinality(assignee_ids) <= 100);

create index interventions_incomplete on public.interventions (organization_id, due_date, site_id, id)
  where time is null or end_time is null or coalesce(cardinality(assignee_ids), 0) = 0;

create function imprelio_private.write_intervention(org uuid, payload jsonb)
returns void language plpgsql set search_path = '' as $$
declare
  target uuid := (payload->>'id')::uuid;
  site uuid := (payload->>'site_id')::uuid;
  begins_at time := (payload->>'time')::time;
  ends_at time := (payload->>'end_time')::time;
  selected uuid[];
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

  insert into public.interventions (id, organization_id, site_id, kind, zone, due_date, time, notes, status, end_time, assignee_ids)
    values (target, org, site, payload->>'kind', payload->>'zone', (payload->>'due_date')::date,
      begins_at, payload->>'notes', payload->>'status', ends_at, selected)
    on conflict (id) do update set kind = excluded.kind, zone = excluded.zone, due_date = excluded.due_date,
      time = excluded.time, notes = excluded.notes, status = excluded.status, end_time = excluded.end_time,
      assignee_ids = excluded.assignee_ids
    where interventions.organization_id = org and interventions.site_id = excluded.site_id;
  if not found then raise exception 'Intervento non disponibile.' using errcode = 'P0002'; end if;
end;
$$;

revoke all on function imprelio_private.write_intervention(uuid, jsonb) from public, anon, authenticated;

create or replace function public.imprelio_write(org uuid, payload jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare operation text := payload->>'action';
begin
  if operation in ('site', 'job', 'jobStatus') then
    if not imprelio_private.has_access(org) then
      raise exception 'Accesso negato' using errcode = '42501';
    end if;
    perform imprelio_private.lock_live_records(org);
  end if;
  if operation = 'job' then
    perform imprelio_private.write_intervention(org, payload);
    return;
  end if;
  if operation = 'site' and payload ? 'region_code' and not (
    jsonb_typeof(payload->'region_code') = 'null'
    or (jsonb_typeof(payload->'region_code') = 'string' and payload->>'region_code' ~ '^(0[1-9]|1[0-9]|20)$')
  ) then
    raise exception 'Regione non valida' using errcode = '22023';
  end if;
  perform imprelio_private.imprelio_write(org, payload);
  if operation = 'site' and payload ? 'region_code' then
    update public.sites set region_code = payload->>'region_code'
      where organization_id = org and id = (payload->>'id')::uuid
        and region_code is distinct from (payload->>'region_code');
  end if;
end;
$$;

create function public.imprelio_intervention_staff(org uuid, site uuid)
returns table (id uuid, title text, kind text)
language sql stable security definer set search_path = '' as $$
  select r.id, r.title, r.kind
    from public.operation_records r
    where imprelio_private.has_access(org) and exists (
      select 1 from public.sites s where s.organization_id = org and s.id = site
        and not imprelio_private.is_trashed(org, 'site', s.id)
    ) and r.organization_id = org and r.kind in ('employee', 'worker', 'crew')
      and not r.archived and not imprelio_private.is_trashed(org, 'operation', r.id);
$$;

create function public.imprelio_incomplete_interventions(org uuid, from_day date)
returns table (
  intervention_id uuid, site_id uuid, site_name text, due_date date, kind text, zone text,
  missing_time boolean, missing_staff boolean, historical_count integer
) language sql stable security invoker set search_path = '' as $$
  with incomplete as (
    select j.id, j.site_id, s.name, j.due_date, j.kind, j.zone,
      (j.time is null or j.end_time is null) as missing_time,
      (coalesce(cardinality(j.assignee_ids), 0) = 0) as missing_staff
      from public.interventions j join public.sites s on s.organization_id = j.organization_id and s.id = j.site_id
      where j.organization_id = org and (j.time is null or j.end_time is null or coalesce(cardinality(j.assignee_ids), 0) = 0)
  )
  select i.id, i.site_id, i.name, i.due_date, i.kind, i.zone, i.missing_time, i.missing_staff, 0
    from incomplete i where i.due_date >= from_day
  union all
  select null, i.site_id, i.name, null, null, null, bool_or(i.missing_time), bool_or(i.missing_staff), count(*)::integer
    from incomplete i where i.due_date < from_day group by i.site_id, i.name;
$$;

revoke all on function public.imprelio_intervention_staff(uuid, uuid), public.imprelio_incomplete_interventions(uuid, date)
  from public, anon, authenticated;
grant execute on function public.imprelio_intervention_staff(uuid, uuid), public.imprelio_incomplete_interventions(uuid, date)
  to authenticated;
