alter table public.programme_equipment_assignments add column time_slots jsonb;
alter table public.programme_equipment_assignments add constraint programme_equipment_time_slots check (
  time_slots is null or (jsonb_typeof(time_slots) = 'array' and jsonb_array_length(time_slots) between 1 and 50)
);

create function imprelio_private.programme_day_periods(payload jsonb, chosen_day date)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  slots jsonb := payload->'time_slots';
  slot jsonb;
  period jsonb;
  result jsonb := '[]';
  previous_end timestamp;
  booking tsrange;
begin
  if slots is null or slots = 'null'::jsonb or slots = '[]'::jsonb then
    return jsonb_build_array(imprelio_private.programme_asset_period(payload, chosen_day));
  end if;
  if jsonb_typeof(slots) <> 'array' or jsonb_array_length(slots) not between 1 and 50
    or payload->>'start_time' is not null or payload->>'end_time' is not null then
    raise exception 'Inserisci da una a 50 fasce orarie.' using errcode = '22023';
  end if;
  for slot in select value from jsonb_array_elements(slots) order by value->>'start_time', value->>'end_time'
  loop
    if jsonb_typeof(slot) <> 'object' or jsonb_typeof(slot->'start_time') is distinct from 'string'
      or jsonb_typeof(slot->'end_time') is distinct from 'string' then
      raise exception 'Completa inizio e fine di ogni fascia.' using errcode = '22023';
    end if;
    period := imprelio_private.programme_asset_period(slot, chosen_day);
    booking := imprelio_private.vehicle_booking_window(period);
    if lower(booking) < previous_end then
      raise exception 'Le fasce orarie si sovrappongono.' using errcode = '23P01';
    end if;
    previous_end := upper(booking);
    result := result || jsonb_build_array(period);
  end loop;
  return result;
end;
$$;


create function imprelio_private.write_site_staff_assignment_multi(org uuid, payload jsonb, allow_hours boolean)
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
  previous_end timestamp;
  booking tsrange;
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

  for period in select value from jsonb_array_elements(periods) order by value->>'start_date', coalesce(value->>'start_time', '00:00'), value->>'end_date'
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
    booking := imprelio_private.vehicle_booking_window(period);
    if lower(booking) < previous_end then
      raise exception 'I periodi della stessa assegnazione si sovrappongono' using errcode = '23P01';
    end if;
    previous_end := upper(booking);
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

create function public.imprelio_site_staff_assignment_write_v3(org uuid, payload jsonb)
returns jsonb language sql security definer set search_path = '' as $$
  select imprelio_private.write_site_staff_assignment_multi(org, payload, true)
$$;

-- An earlier client can edit its single-slot rows without discarding newly stored shifts.
create or replace function public.imprelio_site_staff_assignment_write_v2(org uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not imprelio_private.has_access(org) then raise exception 'Azienda non accessibile.' using errcode = '42501'; end if;
  perform imprelio_private.lock_live_records(org);
  if exists (
    select from public.site_staff_assignments a cross join lateral jsonb_array_elements(a.periods) p(value)
    where a.organization_id = org and a.id = (payload->>'id')::uuid
    group by p.value->>'start_date' having count(*) > 1
  ) then raise exception 'Aggiorna Imprelio per modificare le fasce multiple.' using errcode = 'PT409'; end if;
  return imprelio_private.write_site_staff_assignment(org, payload, true);
end;
$$;

create function imprelio_private.programme_staff_put_periods(periods jsonb, chosen_day date, new_periods jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select case when new_periods->0->>'start_time' is null
    then imprelio_private.programme_staff_put_day(periods, chosen_day, new_periods->0)
    else (select jsonb_agg(p.value order by p.value->>'start_date', p.value->>'start_time')
      from jsonb_array_elements(periods || new_periods) p(value)) end
$$;


create function imprelio_private.programme_staff_save_periods_v3(org uuid, site uuid, assignee uuid,
  previous public.site_staff_assignments, periods jsonb)
returns jsonb language plpgsql set search_path = '' as $$
begin
  if periods = coalesce(previous.periods, '[]'::jsonb) then return to_jsonb(previous); end if;
  if jsonb_array_length(periods) > 500 then
    raise exception 'L’assegnazione risultante supera i 500 periodi consentiti.' using errcode = '22023';
  end if;
  if periods = '[]'::jsonb then
    return public.imprelio_site_staff_assignment_write_v3(org, jsonb_build_object(
      'action', 'remove', 'id', previous.id, 'site_id', site, 'expected_updated_at', previous.updated_at));
  end if;
  return public.imprelio_site_staff_assignment_write_v3(org, jsonb_build_object(
    'action', 'save', 'id', coalesce(previous.id, gen_random_uuid()), 'site_id', site, 'assignee_id', assignee,
    'periods', periods, 'expected_updated_at', previous.updated_at));
end;
$$;

create function public.imprelio_programme_staff_write_v3(org uuid, payload jsonb)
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
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > 1048576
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
      perform imprelio_private.programme_day_periods(entry, chosen_day);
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
    select jsonb_agg(p.value order by p.value->>'start_time') into current_period from jsonb_array_elements(previous.periods) p(value)
      where previous_day between (p.value->>'start_date')::date and (p.value->>'end_date')::date;
    if current_period is null then
      raise exception 'L’assegnazione originale è cambiata. Ricarica il programma.' using errcode = 'PT409';
    end if;
    if in_same_assignment and previous_day = chosen_day
      and current_period = imprelio_private.programme_day_periods(payload, chosen_day) then
      return to_jsonb(previous);
    end if;
    if previous.updated_at is distinct from imprelio_private.programme_version(payload) then
      raise exception 'L’assegnazione originale è cambiata. Ricarica il programma.' using errcode = 'PT409';
    end if;
    result_periods := imprelio_private.programme_staff_remove_day(previous.periods, previous_day);
    if not in_same_assignment then
      perform imprelio_private.programme_staff_save_periods_v3(org, previous_site, previous_assignee, previous, result_periods);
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
      select jsonb_agg(p.value order by p.value->>'start_time') into current_period from jsonb_array_elements(result_periods) p(value)
        where chosen_day between (p.value->>'start_date')::date and (p.value->>'end_date')::date;
      if operation = 'staff_remove' then
        result_periods := imprelio_private.programme_staff_remove_day(result_periods, chosen_day);
      elsif current_period is null then
        new_period := imprelio_private.programme_day_periods(entry, chosen_day);
        result_periods := imprelio_private.programme_staff_put_periods(result_periods, chosen_day, new_period);
      elsif operation = 'staff_edit' or ((entry->>'start_time' is not null or jsonb_array_length(coalesce(nullif(entry->'time_slots','null'::jsonb),'[]')) > 0) and
        current_period is distinct from imprelio_private.programme_day_periods(entry, chosen_day)) then
        raise exception 'La risorsa è già in programma nel cantiere per quella data.' using errcode = '23505';
      end if;
    end loop;
    if operation <> 'staff_edit' and result_periods <> coalesce(current_assignment.periods, '[]')
      and (operation = 'staff_remove' or version is not null) and current_assignment.updated_at is distinct from version then
      raise exception 'Il programma del personale è cambiato. Ricarica e riprova.' using errcode = 'PT409';
    end if;
    result := imprelio_private.programme_staff_save_periods_v3(org, destination_site, destination_assignee, current_assignment, result_periods);
  end loop;
  return case when operation = 'staff_batch' then null else result end;
exception
  when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
    raise exception 'Identificativi, date o orari del personale non validi.' using errcode = '22023';
end;
$$;

alter function public.imprelio_programme_staff_write_v2(uuid,jsonb) set schema imprelio_private;
alter function imprelio_private.imprelio_programme_staff_write_v2(uuid,jsonb) rename to programme_staff_write_single;
revoke all on function imprelio_private.programme_staff_write_single(uuid,jsonb) from public, anon, authenticated;
create function public.imprelio_programme_staff_write_v2(org uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not imprelio_private.has_access(org) then raise exception 'Azienda non accessibile.' using errcode = '42501'; end if;
  perform imprelio_private.lock_live_records(org);
  if exists (
    select from public.site_staff_assignments a cross join lateral jsonb_array_elements(a.periods) p(value)
    where a.organization_id = org and exists (
      select from jsonb_array_elements(case when payload->>'action'='staff_batch' then payload->'entries' else jsonb_build_array(payload) end) e(value)
      where (a.site_id::text, a.assignee_id::text) in ((e.value->>'site_id', e.value->>'assignee_id'),
        (e.value->>'previous_site_id', e.value->>'previous_assignee_id'))
    ) group by a.id,p.value->>'start_date' having count(*) > 1
  ) then raise exception 'Aggiorna Imprelio per modificare le fasce multiple.' using errcode = 'PT409'; end if;
  return imprelio_private.programme_staff_write_single(org,payload);
end;
$$;


create function imprelio_private.programme_equipment_write_v3(org uuid,payload jsonb,target uuid)
returns jsonb language plpgsql set search_path = '' as $$
declare
  booked public.programme_equipment_assignments%rowtype;
  periods jsonb;
  slots jsonb;
  single_payload jsonb;
  saved jsonb;
begin
  select * into booked from public.programme_equipment_assignments where organization_id=org and id=target;
  if payload->>'action'='equipment_remove' then
    return imprelio_private.programme_write_daily(org,payload);
  end if;
  periods := imprelio_private.programme_day_periods(payload,imprelio_private.programme_date(payload));
  select jsonb_agg(p.value - 'start_date' - 'end_date' order by p.ordinality) into slots
    from jsonb_array_elements(periods) with ordinality p(value,ordinality);
  if slots->0->>'start_time' is null or jsonb_array_length(slots) = 1 then slots := null; end if;
  if booked.id is not null and booked.time_slots is distinct from slots
    and booked.updated_at is distinct from imprelio_private.programme_version(payload) then
    raise exception 'Le fasce dell’attrezzatura sono cambiate. Ricarica il programma.' using errcode='PT409';
  end if;
  single_payload := (payload - 'time_slots' - 'start_time' - 'end_time') || ((periods->0) - 'start_date' - 'end_date');
  saved := imprelio_private.programme_equipment_write_v2(org,single_payload,target);
  if booked.time_slots is distinct from slots then
    update public.programme_equipment_assignments a set time_slots=slots,
      updated_at=greatest(clock_timestamp(),a.updated_at+interval '1 microsecond')
      where organization_id=org and id=target returning * into booked;
    saved := to_jsonb(booked) || jsonb_build_object('quantity',booked.quantity::text,
      'start_time',to_char(booked.start_time,'HH24:MI'),'end_time',to_char(booked.end_time,'HH24:MI'));
  end if;
  return saved || jsonb_build_object('time_slots',slots);
end;
$$;


create function imprelio_private.programme_vehicle_write_v3(org uuid, payload jsonb, target uuid)
returns jsonb language plpgsql set search_path = '' as $$
declare
  version timestamptz := imprelio_private.programme_version(payload);
  chosen_day date := imprelio_private.programme_date(payload);
  previous_day date := chosen_day;
  booked public.vehicle_assignments%rowtype;
  previous_period jsonb;
  periods jsonb;
  period jsonb;
  roster uuid[];
  site uuid;
  vehicle uuid;
  assignee uuid;
  add_staff boolean := false;
  conflict text;
begin
  if payload ? 'previous_work_date' then
    previous_day := imprelio_private.programme_date(jsonb_build_object('work_date', payload->'previous_work_date'));
  end if;
  select * into booked from public.vehicle_assignments where organization_id = org and id = target;
  previous_period := booked.periods->0;

  if payload->>'action' = 'vehicle_save' then
    if jsonb_typeof(payload->'site_id') is distinct from 'string'
      or jsonb_typeof(payload->'vehicle_id') is distinct from 'string'
      or coalesce(jsonb_typeof(payload->'assignee_id'), 'null') not in ('string', 'null')
      or coalesce(jsonb_typeof(payload->'add_staff'), 'boolean') <> 'boolean' then
      raise exception 'Indica cantiere, veicolo e destinatario validi.' using errcode = '22023';
    end if;
    site := (payload->>'site_id')::uuid;
    vehicle := (payload->>'vehicle_id')::uuid;
    assignee := (payload->>'assignee_id')::uuid;
    add_staff := coalesce((payload->>'add_staff')::boolean, false);
    periods := imprelio_private.programme_day_periods(payload, chosen_day);
    if booked.id is not null and assignee is not null and (booked.vehicle_id, booked.site_id, booked.assignee_id, booked.periods)
      is not distinct from (vehicle, site, assignee, periods) then
      return to_jsonb(booked);
    end if;
  end if;

  if booked.id is not null and (booked.site_id is null or exists (select from jsonb_array_elements(booked.periods) p(value)
      where (p.value->>'start_date')::date <> previous_day or (p.value->>'end_date')::date <> previous_day)) then
    raise exception 'Modifica questo periodo dalla sezione Assegnazioni veicoli.' using errcode = 'PT409';
  end if;
  if payload->>'action' = 'vehicle_remove' then
    return public.imprelio_vehicle_assignment_write_v3(org,
      jsonb_build_object('action', 'remove', 'id', target, 'expected_updated_at', version));
  end if;
  perform imprelio_private.programme_check_site(org, site);
  select coalesce(array_agg(a.assignee_id), '{}'::uuid[]) into roster
  from public.site_staff_assignments a
  join public.operation_records p on p.organization_id = org and p.id = a.assignee_id
  where a.organization_id = org and a.site_id = site
    and p.kind in ('employee','worker','crew') and not p.archived
    and not imprelio_private.is_trashed(org, 'operation', p.id)
    and exists (
      select from jsonb_array_elements(a.periods) as slot(value)
      where chosen_day between (slot.value->>'start_date')::date and (slot.value->>'end_date')::date
    );
  if assignee is null and cardinality(roster) = 1 then
    assignee := roster[1];
  end if;
  if assignee is null then
    raise exception 'Seleziona la persona o la squadra che userà il veicolo.' using errcode = 'P0002';
  end if;
  if booked.id is not null and (booked.vehicle_id, booked.site_id, booked.assignee_id, booked.periods)
    is not distinct from (vehicle, site, assignee, periods) then
    return to_jsonb(booked);
  end if;
  if booked.updated_at is distinct from version then
    raise exception 'L’assegnazione è cambiata. Ricarica i dati e riprova.' using errcode = 'PT409';
  end if;
  if cardinality(roster) = 0 and add_staff then
    perform public.imprelio_programme_staff_write_v3(org, jsonb_build_object(
      'action', 'staff_save', 'site_id', site, 'assignee_id', assignee, 'work_date', chosen_day, 'expected_updated_at', null
    ) || jsonb_build_object('time_slots', coalesce(payload->'time_slots', '[]'::jsonb),
      'start_time',payload->'start_time','end_time',payload->'end_time'));
  elsif not assignee = any(roster) then
    raise exception 'Seleziona una persona o una squadra prevista nel cantiere per questa data.' using errcode = 'P0002';
  end if;

  begin
    return public.imprelio_vehicle_assignment_write_v3(org, jsonb_build_object(
      'action', 'save', 'id', target, 'vehicle_id', vehicle, 'site_id', site, 'assignee_id', assignee,
      'expected_updated_at', version, 'periods', periods));
  exception when exclusion_violation then
    if sqlerrm ilike '%manutenzione%' then raise; end if;
    for period in select value from jsonb_array_elements(periods) loop
      conflict := imprelio_private.programme_vehicle_conflict(org, vehicle, target, period);
      exit when conflict is not null;
    end loop;
    if conflict is null then raise; end if;
    raise exception '%', conflict using errcode = '23P01';
  end;
end;
$$;

create function public.imprelio_programme_write_v3(org uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  operation text := payload->>'action';
  target uuid;
begin
  if not imprelio_private.has_access(org) then
    raise exception 'Azienda non accessibile.' using errcode = '42501';
  end if;
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > 1048576
    or coalesce(operation, '') not in ('staff_save', 'staff_remove', 'staff_batch', 'staff_edit',
      'equipment_save', 'equipment_remove', 'vehicle_save', 'vehicle_remove') then
    raise exception 'Dati del programma non validi.' using errcode = '22023';
  end if;
  perform imprelio_private.lock_live_records(org);
  if operation in ('staff_save', 'staff_remove', 'staff_batch', 'staff_edit') then
    return public.imprelio_programme_staff_write_v3(org, payload);
  end if;
  if jsonb_typeof(payload->'id') is distinct from 'string' then
    raise exception 'Indica l’assegnazione da aggiornare.' using errcode = '22023';
  end if;
  target := (payload->>'id')::uuid;
  if operation in ('equipment_save', 'equipment_remove') then
    return imprelio_private.programme_equipment_write_v3(org, payload, target);
  end if;
  return imprelio_private.programme_vehicle_write_v3(org, payload, target);
exception
  when invalid_text_representation or invalid_datetime_format or datetime_field_overflow or numeric_value_out_of_range then
    raise exception 'Identificativi, date, orari o quantità del programma non validi.' using errcode = '22023';
end;
$$;

alter function public.imprelio_programme_write_v2(uuid,jsonb) set schema imprelio_private;
alter function imprelio_private.imprelio_programme_write_v2(uuid,jsonb) rename to programme_write_single;
revoke all on function imprelio_private.programme_write_single(uuid,jsonb) from public,anon,authenticated;
create function public.imprelio_programme_write_v2(org uuid,payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if not imprelio_private.has_access(org) then raise exception 'Azienda non accessibile.' using errcode='42501'; end if;
  perform imprelio_private.lock_live_records(org);
  if payload->>'action' in ('equipment_save','equipment_remove') and exists (
    select from public.programme_equipment_assignments a where a.organization_id=org
      and a.id=(payload->>'id')::uuid and jsonb_array_length(a.time_slots)>1
  ) then raise exception 'Aggiorna Imprelio per modificare le fasce multiple.' using errcode='PT409'; end if;
  return imprelio_private.programme_write_single(org,payload);
end;
$$;

create function public.imprelio_programme_week_v3(org uuid,week_start date,site_filter uuid default null)
returns jsonb language sql stable security invoker set search_path='' as $$
  with programme as (select public.imprelio_programme_week_v2(org,week_start,site_filter) as data)
  select data || jsonb_build_object('equipment',coalesce((
    select jsonb_agg(e.value || jsonb_build_object('time_slots',a.time_slots) order by e.ordinality)
    from jsonb_array_elements(data->'equipment') with ordinality e(value,ordinality)
    join public.programme_equipment_assignments a on a.organization_id=org and a.id=(e.value->>'id')::uuid
  ),'[]'::jsonb)) from programme
$$;


revoke all on function imprelio_private.programme_day_periods(jsonb,date),
  imprelio_private.write_site_staff_assignment_multi(uuid,jsonb,boolean),
  imprelio_private.programme_staff_put_periods(jsonb,date,jsonb),
  imprelio_private.programme_staff_save_periods_v3(uuid,uuid,uuid,public.site_staff_assignments,jsonb),
  imprelio_private.programme_equipment_write_v3(uuid,jsonb,uuid),
  imprelio_private.programme_vehicle_write_v3(uuid,jsonb,uuid) from public,anon,authenticated;
revoke all on function public.imprelio_programme_week_v3(uuid,date,uuid),public.imprelio_programme_write_v3(uuid,jsonb),
  public.imprelio_programme_staff_write_v3(uuid,jsonb),public.imprelio_site_staff_assignment_write_v3(uuid,jsonb),
  public.imprelio_programme_write_v2(uuid,jsonb),public.imprelio_programme_staff_write_v2(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.imprelio_programme_week_v3(uuid,date,uuid),public.imprelio_programme_write_v3(uuid,jsonb),
  public.imprelio_programme_staff_write_v3(uuid,jsonb),public.imprelio_site_staff_assignment_write_v3(uuid,jsonb),
  public.imprelio_programme_write_v2(uuid,jsonb),public.imprelio_programme_staff_write_v2(uuid,jsonb) to authenticated;
