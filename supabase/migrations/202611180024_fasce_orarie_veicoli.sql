-- L'assegnazione usa sempre l'ora civile di Roma, indipendentemente dal fuso della sessione.
create function imprelio_private.vehicle_booking_window(period jsonb)
returns tsrange language plpgsql stable set search_path = '' as $$
declare
  first_day date;
  last_day date;
  begins_at timestamp;
  ends_at timestamp;
  boundary timestamp;
  instant timestamptz;
  alternative timestamptz;
begin
  if jsonb_typeof(period) is distinct from 'object'
    or jsonb_typeof(period->'start_date') is distinct from 'string'
    or jsonb_typeof(period->'end_date') is distinct from 'string'
    or (period->>'start_date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or (period->>'end_date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    raise exception 'Inserisci date valide per il veicolo' using errcode = '22023';
  end if;
  first_day := (period->>'start_date')::date;
  last_day := (period->>'end_date')::date;
  if last_day < first_day then
    raise exception 'La fine del periodo precede l’inizio' using errcode = '22023';
  end if;
  if period->>'start_time' is null and period->>'end_time' is null then
    return tsrange(first_day::timestamp, (last_day + 1)::timestamp, '[)');
  end if;
  if jsonb_typeof(period->'start_time') is distinct from 'string'
    or jsonb_typeof(period->'end_time') is distinct from 'string'
    or (period->>'start_time') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    or (period->>'end_time') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
    raise exception 'Inserisci entrambi gli orari nel formato HH:mm' using errcode = '22023';
  end if;
  begins_at := first_day + (period->>'start_time')::time;
  ends_at := last_day + (period->>'end_time')::time;
  if begins_at >= ends_at then
    raise exception 'La fine della fascia deve essere successiva all’inizio' using errcode = '22023';
  end if;
  foreach boundary in array array[begins_at, ends_at] loop
    instant := boundary at time zone 'Europe/Rome';
    if instant at time zone 'Europe/Rome' <> boundary then
      raise exception 'Orario inesistente per il cambio d’ora in Italia' using errcode = '22023';
    end if;
    -- Proietta entrambi gli offset dei giorni vicini sullo stesso orario.
    -- Due istanti distinti per quel minuto rendono ambigua la prenotazione.
    foreach alternative in array array[
      ((boundary - interval '1 day') at time zone 'Europe/Rome') + interval '24 hours',
      ((boundary + interval '1 day') at time zone 'Europe/Rome') - interval '24 hours'
    ] loop
      if alternative <> instant and alternative at time zone 'Europe/Rome' = boundary then
        raise exception 'Orario ambiguo per il cambio d’ora in Italia' using errcode = '22023';
      end if;
    end loop;
  end loop;
  return tsrange(begins_at, ends_at, '[)');
exception when invalid_datetime_format or datetime_field_overflow then
  raise exception 'Inserisci date e orari validi per il veicolo' using errcode = '22023';
end;
$$;
revoke all on function imprelio_private.vehicle_booking_window(jsonb) from public, anon, authenticated;

create or replace function imprelio_private.check_vehicle_maintenance()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  maintenance daterange := imprelio_private.vehicle_maintenance_period(new.fields);
begin
  if maintenance is null then return new; end if;
  perform imprelio_private.lock_live_records(new.organization_id);
  if exists (
    select 1 from public.vehicle_assignments as a cross join lateral jsonb_array_elements(a.periods) as booked(period)
    where a.organization_id = new.organization_id and a.vehicle_id = new.id
      and imprelio_private.vehicle_booking_window(booked.period) &&
        tsrange(lower(maintenance)::timestamp, upper(maintenance)::timestamp, '[)')
  ) then
    raise exception 'Il periodo di manutenzione si sovrappone a un’assegnazione del veicolo' using errcode = '23P01';
  end if;
  return new;
end;
$$;

create function imprelio_private.write_vehicle_booking(org uuid, payload jsonb, legacy boolean)
returns jsonb language plpgsql set search_path = '' as $$
declare
  operation text := payload->>'action';
  target uuid;
  vehicle uuid;
  assignee uuid;
  site uuid;
  expected_version timestamptz;
  existing public.vehicle_assignments%rowtype;
  periods jsonb := payload->'periods';
  normalized jsonb := '[]';
  requested tsrange[] := '{}';
  booking record;
  previous_end timestamp;
  maintenance daterange;
begin
  if not imprelio_private.has_access(org) then
    raise exception 'Accesso negato' using errcode = '42501';
  end if;
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > 16384
    or coalesce(operation, '') not in ('save', 'remove')
    or jsonb_typeof(payload->'id') is distinct from 'string'
    or coalesce(jsonb_typeof(payload->'expected_updated_at'), 'null') not in ('null','string') then
    raise exception 'Dati dell’assegnazione non validi' using errcode = '22023';
  end if;
  target := (payload->>'id')::uuid;
  expected_version := (payload->>'expected_updated_at')::timestamptz;
  if legacy and jsonb_typeof(periods) = 'array' then
    if exists (select 1 from jsonb_array_elements(periods) as p where p->>'start_time' is not null or p->>'end_time' is not null) then
      raise exception 'Per assegnare un veicolo a ore usa la versione aggiornata' using errcode = '22023';
    end if;
  end if;
  perform imprelio_private.lock_live_records(org);
  select * into existing from public.vehicle_assignments where organization_id = org and id = target;
  if legacy and exists (
    select 1 from jsonb_array_elements(existing.periods) as p where p->>'start_time' is not null
  ) then
    raise exception 'Aggiorna l’applicazione per modificare un’assegnazione a ore' using errcode = 'PT409';
  end if;
  if operation = 'remove' then
    if not legacy and existing.id is not null and existing.updated_at is distinct from expected_version then
      raise exception 'L’assegnazione è cambiata. Ricarica i dati e riprova.' using errcode = 'PT409';
    end if;
    delete from public.vehicle_assignments where organization_id = org and id = target;
    return null;
  end if;

  if jsonb_typeof(payload->'vehicle_id') is distinct from 'string'
    or coalesce(jsonb_typeof(payload->'assignee_id'), 'null') not in ('string', 'null')
    or coalesce(jsonb_typeof(payload->'site_id'), 'null') not in ('string', 'null')
    or jsonb_typeof(periods) is distinct from 'array' then
    raise exception 'Dati dell’assegnazione non validi' using errcode = '22023';
  end if;
  if jsonb_array_length(periods) not between 1 and 50 then
    raise exception 'Inserisci da uno a 50 periodi' using errcode = '22023';
  end if;
  vehicle := (payload->>'vehicle_id')::uuid;
  assignee := (payload->>'assignee_id')::uuid;
  site := (payload->>'site_id')::uuid;
  if num_nonnulls(assignee, site) <> 1 then
    raise exception 'Seleziona un assegnatario o un cantiere' using errcode = '22023';
  end if;
  select imprelio_private.vehicle_maintenance_period(fields) into maintenance from public.operation_records
    where organization_id = org and id = vehicle and kind = 'article' and fields->>'category' = 'vehicles'
      and status = 'active' and not archived;
  if not found then raise exception 'Veicolo non disponibile' using errcode = 'P0002'; end if;
  if assignee is not null and not exists (
    select 1 from public.operation_records where organization_id = org and id = assignee
      and kind in ('employee','worker','crew') and not archived
  ) then
    raise exception 'Assegnatario non disponibile' using errcode = 'P0002';
  end if;
  if site is not null and (imprelio_private.is_trashed(org, 'site', site) or not exists (
    select 1 from public.sites where organization_id = org and id = site
  )) then
    raise exception 'Cantiere non disponibile' using errcode = 'P0002';
  end if;

  for booking in select p, imprelio_private.vehicle_booking_window(p) as span
    from jsonb_array_elements(periods) as p order by span
  loop
    if lower(booking.span) < previous_end then
      raise exception 'I periodi della stessa assegnazione si sovrappongono' using errcode = '23P01';
    end if;
    previous_end := upper(booking.span);
    requested := array_append(requested, booking.span);
    normalized := normalized || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
      'start_date', booking.p->>'start_date', 'end_date', booking.p->>'end_date',
      'start_time', booking.p->>'start_time', 'end_time', booking.p->>'end_time'
    )));
  end loop;
  if existing.id is not null and
    (existing.vehicle_id, existing.assignee_id, existing.site_id, existing.periods) is not distinct from
    (vehicle, assignee, site, normalized) then
    return to_jsonb(existing);
  end if;
  if not legacy and existing.updated_at is distinct from expected_version then
    raise exception 'L’assegnazione è cambiata. Ricarica i dati e riprova.' using errcode = 'PT409';
  end if;
  if maintenance is not null and tsrange(lower(maintenance)::timestamp, upper(maintenance)::timestamp, '[)') && any(requested) then
    raise exception 'Il veicolo è in manutenzione in uno dei periodi scelti' using errcode = '23P01';
  end if;
  if exists (
    select 1 from public.vehicle_assignments as a cross join lateral jsonb_array_elements(a.periods) as booked(period)
    where a.organization_id = org and a.vehicle_id = vehicle and a.id <> target
      and imprelio_private.vehicle_booking_window(booked.period) && any(requested)
  ) then
    raise exception 'Il veicolo è già assegnato in uno dei periodi scelti' using errcode = '23P01';
  end if;
  if existing.id is null then
    insert into public.vehicle_assignments (organization_id, id, vehicle_id, assignee_id, site_id, periods)
      values (org, target, vehicle, assignee, site, normalized) returning * into existing;
  else
    update public.vehicle_assignments set vehicle_id = vehicle, assignee_id = assignee, site_id = site,
      periods = normalized, updated_at = greatest(clock_timestamp(), existing.updated_at + interval '1 microsecond')
      where organization_id = org and id = target returning * into existing;
  end if;
  return to_jsonb(existing);
exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
  raise exception 'Dati dell’assegnazione non validi' using errcode = '22023';
end;
$$;
revoke all on function imprelio_private.write_vehicle_booking(uuid, jsonb, boolean) from public, anon, authenticated;

create or replace function public.imprelio_vehicle_assignment_write(org uuid, payload jsonb)
returns jsonb language sql security definer set search_path = '' as $$
  select imprelio_private.write_vehicle_booking(org, payload, true);
$$;
create function public.imprelio_vehicle_assignment_write_v2(org uuid, payload jsonb)
returns jsonb language sql security definer set search_path = '' as $$
  select imprelio_private.write_vehicle_booking(org, payload, false);
$$;
revoke all on function public.imprelio_vehicle_assignment_write_v2(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.imprelio_vehicle_assignment_write_v2(uuid, jsonb) to authenticated;
