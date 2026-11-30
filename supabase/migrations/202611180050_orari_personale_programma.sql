-- Un periodo con orari occupa una giornata, quindi un cantiere lungo richiede
-- più periodi del registro storico, che conservava soprattutto intervalli consecutivi.
alter table public.site_staff_assignments
  drop constraint site_staff_assignments_periods_check,
  add constraint site_staff_assignments_periods_check check (
    case when jsonb_typeof(periods) = 'array' then jsonb_array_length(periods) between 1 and 500 else false end
  );

create function imprelio_private.require_site_staff_assignee(org uuid, assignee uuid)
returns void language plpgsql stable set search_path = '' as $$
begin
  if not exists (
    select from public.operation_records where organization_id = org and id = assignee
      and kind in ('crew', 'worker', 'employee') and not archived
  ) or imprelio_private.is_trashed(org, 'operation', assignee) then
    raise exception 'Persona o squadra non disponibile.' using errcode = 'P0002';
  end if;
end;
$$;

create function imprelio_private.write_site_staff_assignment(org uuid, payload jsonb, allow_hours boolean)
returns jsonb language plpgsql set search_path = '' as $$
declare
  operation text := payload->>'action';
  target uuid;
  site uuid;
  assignee uuid;
  expected_version timestamptz;
  existing public.site_staff_assignments%rowtype;
  periods jsonb := payload->'periods';
  period jsonb;
  start_day date;
  end_day date;
  previous_end date;
  normalized jsonb := '[]';
  max_periods constant integer := case when allow_hours then 500 else 50 end;
  max_payload constant integer := case when allow_hours then 65536 else 16384 end;
begin
  if not imprelio_private.has_access(org) then
    raise exception 'Accesso negato' using errcode = '42501';
  end if;
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > max_payload
    or coalesce(operation, '') not in ('save', 'remove')
    or jsonb_typeof(payload->'id') is distinct from 'string'
    or jsonb_typeof(payload->'site_id') is distinct from 'string'
    or coalesce(jsonb_typeof(payload->'expected_updated_at'), 'null') not in ('null', 'string') then
    raise exception 'Dati dell’assegnazione non validi' using errcode = '22023';
  end if;
  target := (payload->>'id')::uuid;
  site := (payload->>'site_id')::uuid;
  expected_version := (payload->>'expected_updated_at')::timestamptz;

  perform imprelio_private.lock_live_records(org);
  perform imprelio_private.programme_check_site(org, site);

  select * into existing from public.site_staff_assignments where organization_id = org and id = target;
  if found and (existing.site_id <> site or not exists (
    select 1 from public.operation_records where organization_id = org and id = existing.assignee_id and not archived
  ) or imprelio_private.is_trashed(org, 'operation', existing.assignee_id)) then
    raise exception 'Assegnazione non disponibile per le modifiche' using errcode = 'P0002';
  end if;
  if not allow_hours and (jsonb_array_length(existing.periods) > max_periods or exists (
    select from jsonb_array_elements(existing.periods) as slot(value) where slot.value->>'start_time' is not null
  )) then
    raise exception 'Aggiorna l’applicazione per modificare questa assegnazione' using errcode = 'PT409';
  end if;

  if operation = 'remove' then
    if existing.id is not null and existing.updated_at is distinct from expected_version then
      raise exception 'L’assegnazione è stata modificata. Ricarica i periodi e riprova.' using errcode = 'PT409';
    end if;
    delete from public.site_staff_assignments where organization_id = org and site_id = site and id = target;
    return null;
  end if;

  if jsonb_typeof(payload->'assignee_id') is distinct from 'string' or jsonb_typeof(periods) is distinct from 'array' then
    raise exception 'Dati dell’assegnazione non validi' using errcode = '22023';
  end if;
  if jsonb_array_length(periods) not between 1 and max_periods then
    raise exception 'Inserisci da uno a % periodi', max_periods using errcode = '22023';
  end if;
  assignee := (payload->>'assignee_id')::uuid;
  perform imprelio_private.require_site_staff_assignee(org, assignee);

  for period in select value from jsonb_array_elements(periods) order by value->>'start_date', value->>'end_date'
  loop
    if jsonb_typeof(period) is distinct from 'object'
      or jsonb_typeof(period->'start_date') is distinct from 'string'
      or jsonb_typeof(period->'end_date') is distinct from 'string'
      or (period->>'start_date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      or (period->>'end_date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      raise exception 'Inserisci date di inizio e fine valide' using errcode = '22023';
    end if;
    start_day := (period->>'start_date')::date;
    end_day := (period->>'end_date')::date;
    if end_day < start_day then
      raise exception 'La fine del periodo precede l’inizio' using errcode = '22023';
    end if;
    if period->>'start_time' is not null or period->>'end_time' is not null then
      if not allow_hours or start_day <> end_day then
        raise exception 'Inserisci gli orari del personale in una singola giornata' using errcode = '22023';
      end if;
      perform imprelio_private.vehicle_booking_window(period);
    end if;
    if start_day <= previous_end then
      raise exception 'I periodi della stessa assegnazione si sovrappongono' using errcode = '23P01';
    end if;
    previous_end := end_day;
    normalized := normalized || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
      'start_date', start_day, 'end_date', end_day, 'start_time', period->>'start_time', 'end_time', period->>'end_time')));
  end loop;

  if existing.id is null then
    if expected_version is not null then
      raise exception 'L’assegnazione è stata rimossa. Ricarica i dati del cantiere.' using errcode = 'PT409';
    end if;
    insert into public.site_staff_assignments (organization_id, id, site_id, assignee_id, periods)
      values (org, target, site, assignee, normalized) returning * into existing;
  elsif (existing.assignee_id, existing.periods) is distinct from (assignee, normalized) then
    if existing.updated_at is distinct from expected_version then
      raise exception 'L’assegnazione è stata modificata. Ricarica i periodi e riprova.' using errcode = 'PT409';
    end if;
    update public.site_staff_assignments set assignee_id = assignee, periods = normalized,
      updated_at = greatest(clock_timestamp(), existing.updated_at + interval '1 microsecond')
      where organization_id = org and id = target returning * into existing;
  end if;
  return to_jsonb(existing);
exception
  when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
    raise exception 'Identificativi, date o orari dell’assegnazione non validi' using errcode = '22023';
end;
$$;

create or replace function public.imprelio_site_staff_assignment_write(org uuid, payload jsonb)
returns jsonb language sql security definer set search_path = '' as $$
  select imprelio_private.write_site_staff_assignment(org, payload, false)
$$;

create function public.imprelio_site_staff_assignment_write_v2(org uuid, payload jsonb)
returns jsonb language sql security definer set search_path = '' as $$
  select imprelio_private.write_site_staff_assignment(org, payload, true)
$$;

create function imprelio_private.programme_staff_remove_day(periods jsonb, chosen_day date)
returns jsonb language sql immutable set search_path = '' as $$
  select coalesce(jsonb_agg(piece.value order by piece.value->>'start_date'), '[]'::jsonb)
  from jsonb_array_elements(coalesce(periods, '[]')) p(value)
  cross join lateral (select (p.value->>'start_date')::date as first, (p.value->>'end_date')::date as last) span
  cross join lateral (
    select p.value where chosen_day not between span.first and span.last
    union all select jsonb_build_object('start_date', span.first, 'end_date', chosen_day - 1)
      where chosen_day > span.first and chosen_day <= span.last
    union all select jsonb_build_object('start_date', chosen_day + 1, 'end_date', span.last)
      where chosen_day >= span.first and chosen_day < span.last
  ) piece(value)
$$;

create function imprelio_private.programme_staff_put_day(periods jsonb, chosen_day date, new_period jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  with intervals as (
    select p.value, (p.value->>'start_date')::date as first, (p.value->>'end_date')::date as last,
      p.value->>'start_time' is null and new_period->>'start_time' is null as mergeable
    from jsonb_array_elements(coalesce(periods, '[]')) p(value)
  ), pieces as (
    select i.value from intervals i
    where not (i.mergeable and (i.last = chosen_day - 1 or i.first = chosen_day + 1))
    union all
    select new_period || jsonb_build_object(
      'start_date', coalesce(min(i.first) filter (where i.mergeable and i.last = chosen_day - 1), chosen_day),
      'end_date', coalesce(max(i.last) filter (where i.mergeable and i.first = chosen_day + 1), chosen_day))
    from intervals i
  )
  select jsonb_agg(p.value order by p.value->>'start_date') from pieces p
$$;

create function imprelio_private.programme_staff_save_periods(org uuid, site uuid, assignee uuid,
  previous public.site_staff_assignments, periods jsonb)
returns jsonb language plpgsql set search_path = '' as $$
begin
  if periods = coalesce(previous.periods, '[]'::jsonb) then return to_jsonb(previous); end if;
  if jsonb_array_length(periods) > 500 then
    raise exception 'L’assegnazione risultante supera i 500 periodi consentiti.' using errcode = '22023';
  end if;
  if periods = '[]'::jsonb then
    return public.imprelio_site_staff_assignment_write_v2(org, jsonb_build_object(
      'action', 'remove', 'id', previous.id, 'site_id', site, 'expected_updated_at', previous.updated_at));
  end if;
  return public.imprelio_site_staff_assignment_write_v2(org, jsonb_build_object(
    'action', 'save', 'id', coalesce(previous.id, gen_random_uuid()), 'site_id', site, 'assignee_id', assignee,
    'periods', periods, 'expected_updated_at', previous.updated_at));
end;
$$;

create function public.imprelio_programme_staff_write_v2(org uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  operation text := payload->>'action';
  entries jsonb;
  entry jsonb;
  staff_group record;
  version timestamptz;
  previous_site uuid;
  previous_assignee uuid;
  previous_day date;
  previous public.site_staff_assignments%rowtype;
  current_assignment public.site_staff_assignments%rowtype;
  chosen_day date;
  destination_site uuid;
  destination_assignee uuid;
  current_period jsonb;
  new_period jsonb;
  result_periods jsonb;
  in_same_assignment boolean := false;
  result jsonb;
begin
  if not imprelio_private.has_access(org) then
    raise exception 'Azienda non accessibile.' using errcode = '42501';
  end if;
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > 65536
    or coalesce(operation, '') not in ('staff_save', 'staff_remove', 'staff_batch', 'staff_edit') then
    raise exception 'Dati del programma del personale non validi.' using errcode = '22023';
  end if;
  perform imprelio_private.lock_live_records(org);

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
      or entry->>'action' is distinct from (case when operation = 'staff_batch' then 'staff_save' else operation end)
      or jsonb_typeof(entry->'site_id') is distinct from 'string'
      or jsonb_typeof(entry->'assignee_id') is distinct from 'string' then
      raise exception 'Seleziona cantiere, data e persona o squadra.' using errcode = '22023';
    end if;
    chosen_day := imprelio_private.programme_date(entry);
    perform imprelio_private.programme_version(entry);
    if operation <> 'staff_remove' then
      perform imprelio_private.vehicle_booking_window(
        jsonb_build_object('start_date', chosen_day, 'end_date', chosen_day,
          'start_time', entry->'start_time', 'end_time', entry->'end_time'));
    end if;
  end loop;

  if operation = 'staff_edit' then
    if jsonb_typeof(payload->'previous_site_id') is distinct from 'string'
      or jsonb_typeof(payload->'previous_assignee_id') is distinct from 'string' then
      raise exception 'Indica l’assegnazione da modificare.' using errcode = '22023';
    end if;
    previous_site := (payload->>'previous_site_id')::uuid;
    previous_assignee := (payload->>'previous_assignee_id')::uuid;
    previous_day := imprelio_private.programme_date(jsonb_build_object('work_date', payload->'previous_work_date'));
    perform imprelio_private.programme_check_site(org, previous_site);
    perform imprelio_private.require_site_staff_assignee(org, previous_assignee);
    destination_site := (payload->>'site_id')::uuid;
    destination_assignee := (payload->>'assignee_id')::uuid;
    in_same_assignment := (previous_site, previous_assignee) = (destination_site, destination_assignee);
    select * into previous from public.site_staff_assignments
      where organization_id = org and site_id = previous_site and assignee_id = previous_assignee;
    select p.value into current_period from jsonb_array_elements(previous.periods) p(value)
      where previous_day between (p.value->>'start_date')::date and (p.value->>'end_date')::date;
    if current_period is null then
      raise exception 'L’assegnazione originale è cambiata. Ricarica il programma.' using errcode = 'PT409';
    end if;
    if in_same_assignment and previous_day = chosen_day
      and (current_period->>'start_time', current_period->>'end_time')
        is not distinct from (payload->>'start_time', payload->>'end_time') then
      return to_jsonb(previous);
    end if;
    if previous.updated_at is distinct from imprelio_private.programme_version(payload) then
      raise exception 'L’assegnazione originale è cambiata. Ricarica il programma.' using errcode = 'PT409';
    end if;
    result_periods := imprelio_private.programme_staff_remove_day(previous.periods, previous_day);
    if not in_same_assignment then
      perform imprelio_private.programme_staff_save_periods(org, previous_site, previous_assignee, previous, result_periods);
    end if;
  end if;

  for staff_group in
    select (e.value->>'site_id')::uuid as site_id, (e.value->>'assignee_id')::uuid as assignee_id,
      min((e.value->>'expected_updated_at')::timestamptz) as version,
      count(distinct coalesce(e.value->>'expected_updated_at', '')) as version_count,
      jsonb_agg(e.value order by e.value->>'work_date') as requests
    from jsonb_array_elements(entries) e(value)
    group by 1, 2 order by 1, 2
  loop
    if staff_group.version_count <> 1 then
      raise exception 'Ricarica il programma prima di salvare.' using errcode = 'PT409';
    end if;
    destination_site := staff_group.site_id;
    destination_assignee := staff_group.assignee_id;
    perform imprelio_private.programme_check_site(org, destination_site);
    perform imprelio_private.require_site_staff_assignee(org, destination_assignee);
    select * into current_assignment from public.site_staff_assignments
      where organization_id = org and site_id = destination_site and assignee_id = destination_assignee;
    if not in_same_assignment then result_periods := coalesce(current_assignment.periods, '[]'); end if;
    version := staff_group.version;

    for entry in select value from jsonb_array_elements(staff_group.requests)
    loop
      chosen_day := imprelio_private.programme_date(entry);
      select p.value into current_period from jsonb_array_elements(result_periods) p(value)
        where chosen_day between (p.value->>'start_date')::date and (p.value->>'end_date')::date;
      if operation = 'staff_remove' then
        result_periods := imprelio_private.programme_staff_remove_day(result_periods, chosen_day);
      elsif current_period is null then
        new_period := jsonb_strip_nulls(jsonb_build_object('start_date', chosen_day, 'end_date', chosen_day,
          'start_time', entry->'start_time', 'end_time', entry->'end_time'));
        result_periods := imprelio_private.programme_staff_put_day(result_periods, chosen_day, new_period);
      elsif operation = 'staff_edit' or (entry->>'start_time' is not null and
        (current_period->>'start_time', current_period->>'end_time') is distinct from (entry->>'start_time', entry->>'end_time')) then
        raise exception 'La risorsa è già in programma nel cantiere per quella data.' using errcode = '23505';
      end if;
    end loop;
    if operation <> 'staff_edit' and result_periods <> coalesce(current_assignment.periods, '[]')
      and (operation = 'staff_remove' or version is not null) and current_assignment.updated_at is distinct from version then
      raise exception 'Il programma del personale è cambiato. Ricarica e riprova.' using errcode = 'PT409';
    end if;
    result := imprelio_private.programme_staff_save_periods(org, destination_site, destination_assignee, current_assignment, result_periods);
  end loop;
  return case when operation = 'staff_batch' then null else result end;
exception
  when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
    raise exception 'Identificativi, date o orari del personale non validi.' using errcode = '22023';
end;
$$;

revoke all on function imprelio_private.require_site_staff_assignee(uuid, uuid),
  imprelio_private.write_site_staff_assignment(uuid, jsonb, boolean),
  imprelio_private.programme_staff_remove_day(jsonb, date),
  imprelio_private.programme_staff_put_day(jsonb, date, jsonb),
  imprelio_private.programme_staff_save_periods(uuid, uuid, uuid, public.site_staff_assignments, jsonb)
  from public, anon, authenticated;
revoke all on function public.imprelio_site_staff_assignment_write_v2(uuid, jsonb),
  public.imprelio_programme_staff_write_v2(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.imprelio_site_staff_assignment_write_v2(uuid, jsonb),
  public.imprelio_programme_staff_write_v2(uuid, jsonb) to authenticated;
