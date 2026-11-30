alter table public.programme_equipment_assignments
  add column start_time time without time zone,
  add column end_time time without time zone,
  add constraint programme_equipment_hours check (
    (start_time is null and end_time is null) or
    (start_time is not null and end_time is not null and start_time < end_time
      and end_time < time '24:00' and extract(second from start_time) = 0 and extract(second from end_time) = 0)
  );

alter table public.vehicle_assignments add column booked_by text;

create function imprelio_private.record_vehicle_booker()
returns trigger language plpgsql set search_path = '' as $$
begin
  -- Keep the original display name, including when a colleague edits this booking.
  select coalesce(nullif(btrim(m.profile_alias), ''), left(split_part(m.email, '@', 1), 80))
    into new.booked_by
  from public.organization_members m
  where m.organization_id = new.organization_id and m.user_id = auth.uid() and m.active;
  return new;
end;
$$;

create trigger record_vehicle_booker before insert on public.vehicle_assignments
  for each row execute function imprelio_private.record_vehicle_booker();

revoke all on function imprelio_private.record_vehicle_booker() from public, anon, authenticated;

create function public.imprelio_programme_week_v2(org uuid, week_start date, site_filter uuid default null)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  programme jsonb;
  equipment jsonb;
  vehicles jsonb;
begin
  programme := public.imprelio_programme_week(org, week_start, site_filter);

  select coalesce(jsonb_agg(item.value || jsonb_build_object(
    'start_time', to_char(a.start_time, 'HH24:MI'), 'end_time', to_char(a.end_time, 'HH24:MI')
  ) order by item.ordinality), '[]'::jsonb) into equipment
  from jsonb_array_elements(programme->'equipment') with ordinality as item(value, ordinality)
  join public.programme_equipment_assignments a on a.organization_id = org and a.id = (item.value->>'id')::uuid;

  select coalesce(jsonb_agg(item.value || jsonb_build_object('booked_by', a.booked_by)
    order by item.ordinality), '[]'::jsonb) into vehicles
  from jsonb_array_elements(programme->'vehicleAssignments') with ordinality as item(value, ordinality)
  join public.vehicle_assignments a on a.organization_id = org and a.id = (item.value->>'id')::uuid;

  return programme || jsonb_build_object('equipment', equipment, 'vehicleAssignments', vehicles);
end;
$$;

-- Save the daily writer as a shared routine for the paths whose base data is unchanged.
alter function public.imprelio_programme_write(uuid, jsonb) set schema imprelio_private;
alter function imprelio_private.imprelio_programme_write(uuid, jsonb) rename to programme_write_daily;
revoke all on function imprelio_private.programme_write_daily(uuid, jsonb) from public, anon, authenticated;

create function public.imprelio_programme_write(org uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not imprelio_private.has_access(org) then
    raise exception 'Azienda non accessibile.' using errcode = '42501';
  end if;
  if payload->>'action' in ('equipment_save', 'equipment_remove') and jsonb_typeof(payload->'id') = 'string' then
    perform imprelio_private.lock_live_records(org);
    if exists (
      select from public.programme_equipment_assignments
      where organization_id = org and id = (payload->>'id')::uuid and start_time is not null
    ) then
      raise exception 'Aggiorna Imprelio per modificare l’assegnazione oraria dell’attrezzatura.' using errcode = 'PT409';
    end if;
  end if;
  return imprelio_private.programme_write_daily(org, payload);
exception
  when invalid_text_representation then
    raise exception 'Identificativi del programma non validi.' using errcode = '22023';
end;
$$;

create function imprelio_private.programme_asset_period(payload jsonb, chosen_day date)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  first text := payload->>'start_time';
  last text := payload->>'end_time';
  period jsonb;
begin
  if num_nonnulls(first, last) = 1 or (first is not null and first >= last) then
    raise exception 'Indica l’inizio e la fine della fascia oraria nella stessa giornata.' using errcode = '22023';
  end if;
  period := jsonb_strip_nulls(jsonb_build_object(
    'start_date', chosen_day, 'end_date', chosen_day, 'start_time', first, 'end_time', last));
  perform imprelio_private.vehicle_booking_window(period);
  return period;
end;
$$;

create function imprelio_private.programme_equipment_write_v2(org uuid, payload jsonb, target uuid)
returns jsonb language plpgsql set search_path = '' as $$
declare
  booked public.programme_equipment_assignments%rowtype;
  period jsonb;
  starts time;
  finishes time;
  saved jsonb;
begin
  if payload->>'action' = 'equipment_remove' then
    return imprelio_private.programme_write_daily(org, payload);
  end if;
  period := imprelio_private.programme_asset_period(payload, imprelio_private.programme_date(payload));
  starts := (period->>'start_time')::time;
  finishes := (period->>'end_time')::time;
  select * into booked from public.programme_equipment_assignments where organization_id = org and id = target;
  if booked.id is not null and
    (booked.start_time, booked.end_time) is distinct from (starts, finishes)
    and booked.updated_at is distinct from imprelio_private.programme_version(payload) then
    raise exception 'L’assegnazione dell’attrezzatura è cambiata. Ricarica e riprova.' using errcode = 'PT409';
  end if;

  saved := imprelio_private.programme_write_daily(org, payload - 'start_time' - 'end_time');
  if (booked.start_time, booked.end_time) is distinct from (starts, finishes) then
    update public.programme_equipment_assignments a
      set start_time = starts, end_time = finishes,
          updated_at = greatest(clock_timestamp(), a.updated_at + interval '1 microsecond')
      where a.organization_id = org and a.id = target returning * into booked;
    saved := to_jsonb(booked) || jsonb_build_object('quantity', booked.quantity::text);
  end if;
  return saved || jsonb_build_object('start_time', to_char(starts, 'HH24:MI'), 'end_time', to_char(finishes, 'HH24:MI'));
end;
$$;

create function imprelio_private.programme_vehicle_conflict(org uuid, vehicle uuid, target uuid, requested jsonb)
returns text language sql stable set search_path = '' as $$
  select format('Veicolo già prenotato. %s', concat_ws(' · ',
    case when a.assignee_id is not null then 'Assegnato a ' || coalesce(person.title, 'risorsa non disponibile') end,
    case when a.site_id is not null then 'Cantiere ' || coalesce(s.name, 'non disponibile') end,
    case when a.booked_by is not null then 'Prenotato da ' || a.booked_by end,
    case when slot.period->>'start_time' is null then
      case when span.start_day = span.end_day then span.start_day || ' (giornata intera)'
        else span.start_day || '–' || span.end_day end
      when span.start_day = span.end_day then span.start_day || ' ' || (slot.period->>'start_time') || '–' || (slot.period->>'end_time')
      else span.start_day || ' ' || (slot.period->>'start_time') || '–' || span.end_day || ' ' || (slot.period->>'end_time') end
  ))
  from public.vehicle_assignments a
  cross join lateral jsonb_array_elements(a.periods) as slot(period)
  cross join lateral (select to_char((slot.period->>'start_date')::date, 'DD/MM/YYYY') as start_day,
    to_char((slot.period->>'end_date')::date, 'DD/MM/YYYY') as end_day) span
  left join public.operation_records person on person.organization_id = org and person.id = a.assignee_id
    and not imprelio_private.is_trashed(org, 'operation', person.id)
  left join public.sites s on s.organization_id = org and s.id = a.site_id
    and not imprelio_private.is_trashed(org, 'site', s.id)
  where a.organization_id = org and a.vehicle_id = vehicle and a.id <> target
    and imprelio_private.vehicle_booking_window(slot.period) && imprelio_private.vehicle_booking_window(requested)
  order by imprelio_private.vehicle_booking_window(slot.period) asc, a.id
  limit 1
$$;

create function imprelio_private.programme_vehicle_write_v2(org uuid, payload jsonb, target uuid)
returns jsonb language plpgsql set search_path = '' as $$
declare
  version timestamptz := imprelio_private.programme_version(payload);
  chosen_day date := imprelio_private.programme_date(payload);
  previous_day date := chosen_day;
  booked public.vehicle_assignments%rowtype;
  previous_period jsonb;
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
    period := imprelio_private.programme_asset_period(payload, chosen_day);
    if booked.id is not null and assignee is not null and (booked.vehicle_id, booked.site_id, booked.assignee_id, booked.periods)
      is not distinct from (vehicle, site, assignee, jsonb_build_array(period)) then
      return to_jsonb(booked);
    end if;
  end if;

  if booked.id is not null and (booked.site_id is null or jsonb_array_length(booked.periods) <> 1
    or (previous_period->>'start_date')::date <> previous_day or (previous_period->>'end_date')::date <> previous_day) then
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
    is not distinct from (vehicle, site, assignee, jsonb_build_array(period)) then
    return to_jsonb(booked);
  end if;
  if booked.updated_at is distinct from version then
    raise exception 'L’assegnazione è cambiata. Ricarica i dati e riprova.' using errcode = 'PT409';
  end if;
  if cardinality(roster) = 0 and add_staff then
    perform public.imprelio_programme_staff_write_v2(org, jsonb_build_object(
      'action', 'staff_save', 'site_id', site, 'assignee_id', assignee, 'work_date', chosen_day, 'expected_updated_at', null
    ) || (period - 'start_date' - 'end_date'));
  elsif not assignee = any(roster) then
    raise exception 'Seleziona una persona o una squadra prevista nel cantiere per questa data.' using errcode = 'P0002';
  end if;

  begin
    return public.imprelio_vehicle_assignment_write_v3(org, jsonb_build_object(
      'action', 'save', 'id', target, 'vehicle_id', vehicle, 'site_id', site, 'assignee_id', assignee,
      'expected_updated_at', version, 'periods', jsonb_build_array(period)));
  exception when exclusion_violation then
    if sqlerrm ilike '%manutenzione%' then raise; end if;
    conflict := imprelio_private.programme_vehicle_conflict(org, vehicle, target, period);
    if conflict is null then raise; end if;
    raise exception '%', conflict using errcode = '23P01';
  end;
end;
$$;

create function public.imprelio_programme_write_v2(org uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  operation text := payload->>'action';
  target uuid;
begin
  if not imprelio_private.has_access(org) then
    raise exception 'Azienda non accessibile.' using errcode = '42501';
  end if;
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > 65536
    or coalesce(operation, '') not in ('staff_save', 'staff_remove', 'staff_batch', 'staff_edit',
      'equipment_save', 'equipment_remove', 'vehicle_save', 'vehicle_remove') then
    raise exception 'Dati del programma non validi.' using errcode = '22023';
  end if;
  perform imprelio_private.lock_live_records(org);
  if operation in ('staff_save', 'staff_remove', 'staff_batch', 'staff_edit') then
    return public.imprelio_programme_staff_write_v2(org, payload);
  end if;
  if jsonb_typeof(payload->'id') is distinct from 'string' then
    raise exception 'Indica l’assegnazione da aggiornare.' using errcode = '22023';
  end if;
  target := (payload->>'id')::uuid;
  if operation in ('equipment_save', 'equipment_remove') then
    return imprelio_private.programme_equipment_write_v2(org, payload, target);
  end if;
  return imprelio_private.programme_vehicle_write_v2(org, payload, target);
exception
  when invalid_text_representation or invalid_datetime_format or datetime_field_overflow or numeric_value_out_of_range then
    raise exception 'Identificativi, date, orari o quantità del programma non validi.' using errcode = '22023';
end;
$$;

revoke all on function imprelio_private.programme_asset_period(jsonb, date),
  imprelio_private.programme_equipment_write_v2(uuid, jsonb, uuid),
  imprelio_private.programme_vehicle_conflict(uuid, uuid, uuid, jsonb),
  imprelio_private.programme_vehicle_write_v2(uuid, jsonb, uuid) from public, anon, authenticated;
revoke all on function public.imprelio_programme_week_v2(uuid, date, uuid),
  public.imprelio_programme_write(uuid, jsonb), public.imprelio_programme_write_v2(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.imprelio_programme_week_v2(uuid, date, uuid),
  public.imprelio_programme_write(uuid, jsonb), public.imprelio_programme_write_v2(uuid, jsonb) to authenticated;
