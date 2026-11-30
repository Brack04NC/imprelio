create table public.programme_equipment_assignments (
  organization_id uuid not null references public.organizations on delete cascade,
  id uuid not null,
  site_id uuid not null,
  assignee_id uuid not null,
  article_id uuid not null,
  work_date date not null check (work_date between date '0001-01-01' and date '9999-12-31'),
  quantity numeric(12,3) not null check (quantity > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (organization_id, id),
  unique (organization_id, work_date, site_id, assignee_id, article_id),
  foreign key (organization_id, site_id) references public.sites (organization_id, id),
  foreign key (organization_id, assignee_id) references public.operation_records (organization_id, id),
  foreign key (organization_id, article_id) references public.operation_records (organization_id, id)
);

alter table public.programme_equipment_assignments enable row level security;
create policy programme_equipment_read on public.programme_equipment_assignments for select to authenticated using (
  imprelio_private.has_access(organization_id)
  and not imprelio_private.is_trashed(organization_id, 'site', site_id)
  and not imprelio_private.is_trashed(organization_id, 'operation', assignee_id)
  and not imprelio_private.is_trashed(organization_id, 'operation', article_id)
);
revoke all on public.programme_equipment_assignments from public, anon, authenticated;
grant select on public.programme_equipment_assignments to authenticated;

create function public.imprelio_programme_week(org uuid, week_start date, site_filter uuid default null)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare week_end date;
begin
  if not imprelio_private.has_access(org) then
    raise exception 'Azienda non accessibile.' using errcode = '42501';
  end if;
  if week_start is null or week_start < date '0001-01-01' or week_start > date '9999-12-31'
    or extract(isodow from week_start) <> 1 then
    raise exception 'Seleziona un lunedì valido per il programma.' using errcode = '22023';
  end if;
  if site_filter is not null and not exists (
    select from public.sites where organization_id = org and id = site_filter
  ) then
    raise exception 'Cantiere non disponibile.' using errcode = 'P0002';
  end if;
  week_end := least(week_start + 6, date '9999-12-31');

  -- Keep the rest of the same-company week even when a site is selected, so
  -- the client can show allocation conflicts and availability across sites.
  return (
    with staff as materialized (
      select a.id, a.site_id, a.assignee_id, matching.periods, a.updated_at
      from public.site_staff_assignments a
      cross join lateral (
        select jsonb_agg(p.value order by p.ordinality) as periods
        from jsonb_array_elements(a.periods) with ordinality as p(value, ordinality)
        where (p.value->>'start_date')::date <= week_end and (p.value->>'end_date')::date >= week_start
      ) matching
      where a.organization_id = org and matching.periods is not null
    ), equipment as materialized (
      select a.id, a.site_id, a.assignee_id, a.article_id, a.work_date, a.quantity::text as quantity, a.updated_at
      from public.programme_equipment_assignments a
      where a.organization_id = org and a.work_date between week_start and week_end
    ), bookings as materialized (
      select a.id, a.vehicle_id, a.assignee_id, a.site_id, a.periods, a.updated_at
      from public.vehicle_assignments a
      join public.operation_records v on v.organization_id = a.organization_id and v.id = a.vehicle_id
      left join public.operation_records p on p.organization_id = a.organization_id and p.id = a.assignee_id
      left join public.sites s on s.organization_id = a.organization_id and s.id = a.site_id
      where a.organization_id = org and (a.site_id is null or s.id is not null)
        and (a.assignee_id is null or p.id is not null) and exists (
          select from jsonb_array_elements(a.periods) as p(value)
          where (p.value->>'start_date')::date <= week_end and (p.value->>'end_date')::date >= week_start
        )
    ), assignees as (
      select p.id, p.title, p.kind, p.archived,
        case when p.kind <> 'crew' then p.kind when p.fields->>'team_type' = 'internal' then 'internal' else 'external' end as "group",
        coalesce(p.fields->>(case p.kind when 'employee' then 'role' when 'worker' then 'qualification' else 'specialty' end), '') as detail
      from public.operation_records p
      where p.organization_id = org and p.kind in ('employee', 'worker', 'crew')
        and (not p.archived or p.id in (select assignee_id from staff union select assignee_id from equipment
          union select assignee_id from bookings))
    ), article_options as materialized (
      select a.id, a.title, coalesce(a.fields->>'unit', '') as unit,
        (a.fields->>'category' is not distinct from 'equipment' and a.status = 'active' and not a.archived) as available
      from public.operation_records a
      where a.organization_id = org and a.kind = 'article'
        and ((a.fields->>'category' = 'equipment' and a.status = 'active' and not a.archived)
          or a.id in (select article_id from equipment))
    ), articles as (
      select a.id, a.title, a.unit, a.available, coalesce((stock.millis::numeric / 1000)::numeric(40,3)::text, '0') as quantity
      from article_options a
      left join public.imprelio_stock_millis(org, array(select id from article_options)) stock on stock.article_id = a.id
    ), vehicles as (
      select v.id, v.title, v.kind, v.status, v.archived, jsonb_strip_nulls(jsonb_build_object(
        'category', v.fields->>'category', 'plate', v.fields->>'plate', 'serial_number', v.fields->>'serial_number',
        'maintenance_from', v.fields->>'maintenance_from', 'maintenance_to', v.fields->>'maintenance_to'
      )) as fields
      from public.operation_records v
      where v.organization_id = org and v.kind = 'article'
        and ((v.fields->>'category' = 'vehicles' and not v.archived) or v.id in (select vehicle_id from bookings))
    ), sites as (
      select s.id, s.name, s.city, s.status, s.client_id, s.region_code, coalesce(c.name, '') as client
      from public.sites s left join public.clients c on c.organization_id = s.organization_id and c.id = s.client_id
      where s.organization_id = org
    )
    select jsonb_build_object('weekStart', week_start, 'weekEnd', week_end,
      'sites', coalesce((select jsonb_agg(s order by s.name, s.id) from sites s), '[]'::jsonb),
      'assignees', coalesce((select jsonb_agg(a order by a.title, a.id) from assignees a), '[]'::jsonb),
      'staff', coalesce((select jsonb_agg(s order by s.site_id, s.assignee_id) from staff s), '[]'::jsonb),
      'equipment', coalesce((select jsonb_agg(a order by a.work_date, a.id) from equipment a), '[]'::jsonb),
      'articles', coalesce((select jsonb_agg(a order by a.title, a.id) from articles a), '[]'::jsonb),
      'vehicles', coalesce((select jsonb_agg(v order by v.title, v.id) from vehicles v), '[]'::jsonb),
      'vehicleAssignments', coalesce((select jsonb_agg(b order by b.id) from bookings b), '[]'::jsonb))
  );
end;
$$;

create function imprelio_private.programme_version(payload jsonb)
returns timestamptz language plpgsql immutable set search_path = '' as $$
declare token text := payload->>'expected_updated_at';
begin
  if not (payload ? 'expected_updated_at') or (token is not null and (
    jsonb_typeof(payload->'expected_updated_at') <> 'string'
    or token !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}[Tt][0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]+)?([Zz]|[+-][0-9]{2}:[0-9]{2})$'
  )) then
    raise exception 'Ricarica il programma prima di salvare.' using errcode = '22023';
  end if;
  return token::timestamptz;
end;
$$;

create function imprelio_private.programme_date(payload jsonb)
returns date language plpgsql immutable set search_path = '' as $$
begin
  if jsonb_typeof(payload->'work_date') is distinct from 'string'
    or (payload->>'work_date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    raise exception 'Seleziona una data valida.' using errcode = '22023';
  end if;
  return (payload->>'work_date')::date;
end;
$$;

create function imprelio_private.programme_check_site(org uuid, site uuid)
returns void language plpgsql stable set search_path = '' as $$
begin
  if not exists (
    select from public.sites where organization_id = org and id = site
  ) or imprelio_private.is_trashed(org, 'site', site) then
    raise exception 'Cantiere non disponibile per questa assegnazione.' using errcode = 'P0002';
  end if;
end;
$$;

create function imprelio_private.programme_check_staff_day(org uuid, site uuid, assignee uuid, chosen_day date)
returns void language plpgsql stable set search_path = '' as $$
begin
  if not exists (
    select from public.site_staff_assignments a
    join public.operation_records p on p.organization_id = a.organization_id and p.id = a.assignee_id
    cross join lateral jsonb_array_elements(a.periods) as slot(value)
    where a.organization_id = org and a.site_id = site and a.assignee_id = assignee
      and not p.archived and p.kind in ('employee', 'worker', 'crew')
      and chosen_day between (slot.value->>'start_date')::date and (slot.value->>'end_date')::date
  ) or imprelio_private.is_trashed(org, 'operation', assignee) then
    raise exception 'La persona o la squadra deve essere in programma nel cantiere per questa data.' using errcode = 'P0002';
  end if;
end;
$$;

create function imprelio_private.programme_staff_write(org uuid, site uuid, assignee uuid, days date[],
  version timestamptz, remove_day boolean)
returns jsonb language plpgsql set search_path = '' as $$
declare
  previous public.site_staff_assignments%rowtype;
  result_periods jsonb;
  chosen_day date;
  first_day date;
  last_day date;
begin
  perform imprelio_private.programme_check_site(org, site);
  if not exists (
    select from public.operation_records where organization_id = org and id = assignee
      and kind in ('employee', 'worker', 'crew') and not archived
  ) or imprelio_private.is_trashed(org, 'operation', assignee) then
    raise exception 'Persona o squadra non disponibile.' using errcode = 'P0002';
  end if;

  select * into previous from public.site_staff_assignments
    where organization_id = org and site_id = site and assignee_id = assignee;
  result_periods := coalesce(previous.periods, '[]');
  for chosen_day in select d from unnest(days) as chosen(d) order by d
  loop
    if remove_day then
      select coalesce(jsonb_agg(piece.value), '[]') into result_periods
      from jsonb_array_elements(result_periods) p(value)
      cross join lateral (select (p.value->>'start_date')::date as first, (p.value->>'end_date')::date as last) span
      cross join lateral (
        select p.value where chosen_day not between span.first and span.last
        union all select jsonb_build_object('start_date', span.first, 'end_date', chosen_day - 1)
          where chosen_day > span.first and chosen_day <= span.last
        union all select jsonb_build_object('start_date', chosen_day + 1, 'end_date', span.last)
          where chosen_day >= span.first and chosen_day < span.last
      ) piece(value);
    elsif not exists (
      select from jsonb_array_elements(result_periods) p(value)
      where chosen_day between (p.value->>'start_date')::date and (p.value->>'end_date')::date
    ) then
      -- Only coalesce intervals touched by the newly added day.
      select coalesce(min(span.first) filter (where span.last = chosen_day - 1), chosen_day),
        coalesce(max(span.last) filter (where span.first = chosen_day + 1), chosen_day),
        coalesce(jsonb_agg(p.value) filter (where span.last <> chosen_day - 1 and span.first <> chosen_day + 1), '[]')
      into first_day, last_day, result_periods
      from jsonb_array_elements(result_periods) p(value)
      cross join lateral (select (p.value->>'start_date')::date as first, (p.value->>'end_date')::date as last) span;
      result_periods := result_periods || jsonb_build_array(jsonb_build_object('start_date', first_day, 'end_date', last_day));
    end if;
  end loop;
  select coalesce(jsonb_agg(p.value order by p.value->>'start_date'), '[]') into result_periods
  from jsonb_array_elements(result_periods) p(value);
  if result_periods = coalesce(previous.periods, '[]') then
    return to_jsonb(previous);
  end if;
  -- An addition may target an older assignment outside the loaded week.
  -- Null for that additive write still merges with the latest known dates.
  if (remove_day or version is not null) and previous.updated_at is distinct from version then
    raise exception 'Il programma del personale è cambiato. Ricarica e riprova.' using errcode = 'PT409';
  end if;
  if result_periods = '[]'::jsonb then
    return public.imprelio_site_staff_assignment_write(org, jsonb_build_object(
      'action', 'remove', 'id', previous.id, 'site_id', site, 'expected_updated_at', previous.updated_at
    ));
  end if;
  if jsonb_array_length(result_periods) > 50 then
    raise exception 'L’assegnazione risultante supera i 50 periodi consentiti.' using errcode = '22023';
  end if;
  return public.imprelio_site_staff_assignment_write(org, jsonb_build_object(
    'action', 'save', 'id', coalesce(previous.id, gen_random_uuid()), 'site_id', site, 'assignee_id', assignee,
    'periods', result_periods, 'expected_updated_at', previous.updated_at
  ));
end;
$$;

create function public.imprelio_programme_write(org uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  operation text := payload->>'action';
  target uuid;
  site uuid;
  assignee uuid;
  article uuid;
  vehicle uuid;
  chosen_day date;
  version timestamptz;
  amount numeric(12,3);
  existing_equipment public.programme_equipment_assignments%rowtype;
  existing_vehicle public.vehicle_assignments%rowtype;
  entry jsonb;
  entries jsonb;
  staff_group record;
  result jsonb;
begin
  if not imprelio_private.has_access(org) then
    raise exception 'Azienda non accessibile.' using errcode = '42501';
  end if;
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > 65536
    or coalesce(operation, '') not in ('staff_save', 'staff_remove', 'staff_batch',
      'equipment_save', 'equipment_remove', 'vehicle_save', 'vehicle_remove') then
    raise exception 'Dati del programma non validi.' using errcode = '22023';
  end if;
  perform imprelio_private.lock_live_records(org);

  if operation in ('staff_save', 'staff_remove', 'staff_batch') then
    entries := case when operation = 'staff_batch' then payload->'entries' else jsonb_build_array(payload) end;
    if jsonb_typeof(entries) is distinct from 'array' then
      raise exception 'Seleziona le persone o squadre da inserire.' using errcode = '22023';
    end if;
    if jsonb_array_length(entries) not between 1 and 100 then
      raise exception 'Inserisci da 1 a 100 assegnazioni alla volta.' using errcode = '22023';
    end if;
    for entry in select value from jsonb_array_elements(entries)
    loop
      if jsonb_typeof(entry) is distinct from 'object'
        or entry->>'action' is distinct from (case when operation = 'staff_remove' then 'staff_remove' else 'staff_save' end)
        or jsonb_typeof(entry->'site_id') is distinct from 'string'
        or jsonb_typeof(entry->'assignee_id') is distinct from 'string' then
        raise exception 'Seleziona cantiere, data e persona o squadra.' using errcode = '22023';
      end if;
      perform imprelio_private.programme_date(entry), imprelio_private.programme_version(entry);
    end loop;
    -- Check one version per site/person against their original date coverage.
    for staff_group in
      with validated as (
        select (value->>'site_id')::uuid as site_id, (value->>'assignee_id')::uuid as assignee_id,
          (value->>'work_date')::date as work_date, (value->>'expected_updated_at')::timestamptz as updated_at
        from jsonb_array_elements(entries)
      )
      select site_id, assignee_id, array_agg(distinct work_date) as days,
        min(updated_at) as version, count(distinct updated_at) + (count(updated_at) < count(*))::int as version_count
      from validated group by site_id, assignee_id order by site_id, assignee_id
    loop
      if staff_group.version_count <> 1 then
        raise exception 'Ricarica il programma prima di salvare.' using errcode = 'PT409';
      end if;
      result := imprelio_private.programme_staff_write(
        org, staff_group.site_id, staff_group.assignee_id, staff_group.days, staff_group.version, operation = 'staff_remove');
    end loop;
    return case when operation = 'staff_batch' then null else result end;
  end if;

  if jsonb_typeof(payload->'id') is distinct from 'string' then
    raise exception 'Indica l’assegnazione da aggiornare.' using errcode = '22023';
  end if;
  target := (payload->>'id')::uuid;
  version := imprelio_private.programme_version(payload);

  if operation in ('equipment_save', 'equipment_remove') then
    select * into existing_equipment from public.programme_equipment_assignments
      where organization_id = org and id = target;
    if operation = 'equipment_remove' then
      if existing_equipment.id is null then return null; end if;
      if existing_equipment.updated_at is distinct from version then
        raise exception 'L’assegnazione dell’attrezzatura è cambiata. Ricarica e riprova.' using errcode = 'PT409';
      end if;
      delete from public.programme_equipment_assignments where organization_id = org and id = target;
      return null;
    end if;

    chosen_day := imprelio_private.programme_date(payload);
    if jsonb_typeof(payload->'site_id') is distinct from 'string'
      or jsonb_typeof(payload->'assignee_id') is distinct from 'string'
      or jsonb_typeof(payload->'article_id') is distinct from 'string'
      or jsonb_typeof(payload->'quantity') is distinct from 'string'
      or btrim(payload->>'quantity') !~ '^[0-9]{1,9}([.,][0-9]{1,3})?$' then
      raise exception 'Seleziona cantiere, risorsa, attrezzatura e quantità valida.' using errcode = '22023';
    end if;
    site := (payload->>'site_id')::uuid;
    assignee := (payload->>'assignee_id')::uuid;
    article := (payload->>'article_id')::uuid;
    amount := replace(btrim(payload->>'quantity'), ',', '.')::numeric;
    if amount <= 0 then raise exception 'Indica una quantità maggiore di zero.' using errcode = '22023'; end if;

    perform imprelio_private.programme_check_site(org, site);
    perform imprelio_private.programme_check_staff_day(org, site, assignee, chosen_day);
    if not exists (
      select from public.operation_records where organization_id = org and id = article
        and kind = 'article' and fields->>'category' = 'equipment' and status = 'active' and not archived
    ) or imprelio_private.is_trashed(org, 'operation', article) then
      raise exception 'Attrezzatura non disponibile.' using errcode = 'P0002';
    end if;

    if existing_equipment.id is not null and
      (existing_equipment.site_id, existing_equipment.assignee_id, existing_equipment.article_id,
        existing_equipment.work_date, existing_equipment.quantity) = (site, assignee, article, chosen_day, amount) then
      return to_jsonb(existing_equipment) || jsonb_build_object('quantity', existing_equipment.quantity::text);
    end if;
    if existing_equipment.updated_at is distinct from version then
      raise exception 'L’assegnazione dell’attrezzatura è cambiata. Ricarica e riprova.' using errcode = 'PT409';
    end if;
    -- A planned allocation never creates, changes or vetoes a real stock movement.
    insert into public.programme_equipment_assignments as a
      (organization_id, id, site_id, assignee_id, article_id, work_date, quantity)
    values (org, target, site, assignee, article, chosen_day, amount)
    on conflict (organization_id, id) do update set
      site_id = excluded.site_id, assignee_id = excluded.assignee_id, article_id = excluded.article_id,
      work_date = excluded.work_date, quantity = excluded.quantity,
      updated_at = greatest(clock_timestamp(), a.updated_at + interval '1 microsecond')
    returning * into existing_equipment;
    return to_jsonb(existing_equipment) || jsonb_build_object('quantity', existing_equipment.quantity::text);
  end if;

  chosen_day := imprelio_private.programme_date(payload);
  select * into existing_vehicle from public.vehicle_assignments where organization_id = org and id = target;
  if existing_vehicle.id is not null and (existing_vehicle.site_id is null or
    existing_vehicle.periods <> jsonb_build_array(jsonb_build_object('start_date', chosen_day, 'end_date', chosen_day))) then
    raise exception 'Modifica questo periodo dalla sezione Assegnazioni veicoli.' using errcode = 'PT409';
  end if;
  if operation = 'vehicle_remove' then
    if existing_vehicle.id is null then return null; end if;
    return public.imprelio_vehicle_assignment_write_v3(org, jsonb_build_object(
      'action', 'remove', 'id', target, 'expected_updated_at', version
    ));
  end if;
  if jsonb_typeof(payload->'site_id') is distinct from 'string'
    or jsonb_typeof(payload->'vehicle_id') is distinct from 'string'
    or coalesce(jsonb_typeof(payload->'assignee_id'), 'absent') not in ('null', 'string') then
    raise exception 'Indica un cantiere e un veicolo validi.' using errcode = '22023';
  end if;
  site := (payload->>'site_id')::uuid;
  vehicle := (payload->>'vehicle_id')::uuid;
  assignee := (payload->>'assignee_id')::uuid;
  perform imprelio_private.programme_check_site(org, site);
  if assignee is not null then
    perform imprelio_private.programme_check_staff_day(org, site, assignee, chosen_day);
  end if;
  return public.imprelio_vehicle_assignment_write_v3(org, jsonb_build_object(
    'action', 'save', 'id', target, 'vehicle_id', vehicle, 'site_id', site, 'assignee_id', assignee,
    'expected_updated_at', version, 'periods', jsonb_build_array(jsonb_build_object('start_date', chosen_day, 'end_date', chosen_day))
  ));
exception
  when invalid_text_representation or invalid_datetime_format or datetime_field_overflow or numeric_value_out_of_range then
    raise exception 'Identificativi, date o quantità del programma non validi.' using errcode = '22023';
end;
$$;

revoke all on function imprelio_private.programme_version(jsonb), imprelio_private.programme_date(jsonb),
  imprelio_private.programme_check_site(uuid, uuid), imprelio_private.programme_check_staff_day(uuid, uuid, uuid, date),
  imprelio_private.programme_staff_write(uuid, uuid, uuid, date[], timestamptz, boolean) from public, anon, authenticated;
revoke all on function public.imprelio_programme_week(uuid, date, uuid), public.imprelio_programme_write(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.imprelio_programme_week(uuid, date, uuid), public.imprelio_programme_write(uuid, jsonb) to authenticated;
