create function public.imprelio_programme_write_v4(org uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  entries jsonb := payload->'entries';
  equipment jsonb := payload->'equipment';
  vehicle jsonb := payload->'vehicle';
  entry jsonb;
  entry_site uuid;
  entry_day date;
  entry_periods jsonb;
  assignee uuid;
  recipients uuid[] := '{}';
  chosen_site uuid;
  chosen_day date;
  periods jsonb;
  slots jsonb;
  schedule jsonb;
  saved_equipment jsonb;
  saved_vehicle jsonb;
begin
  if not imprelio_private.has_access(org) then
    raise exception 'Azienda non accessibile.' using errcode = '42501';
  end if;
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > 1048576
    or payload->>'action' is distinct from 'staff_with_resources'
    or jsonb_typeof(entries) is distinct from 'array' or num_nonnulls(equipment, vehicle) = 0 then
    raise exception 'Seleziona il personale e almeno un’attrezzatura o un veicolo.' using errcode = '22023';
  end if;
  if payload - array['action', 'entries', 'equipment', 'vehicle'] <> '{}'::jsonb
    or jsonb_array_length(entries) not between 1 and 100 then
    raise exception 'Inserisci da 1 a 100 assegnazioni di personale con dati validi.' using errcode = '22023';
  end if;

  for entry in select value from jsonb_array_elements(entries)
  loop
    if jsonb_typeof(entry) is distinct from 'object' or entry->>'action' is distinct from 'staff_save'
      or jsonb_typeof(entry->'site_id') is distinct from 'string'
      or jsonb_typeof(entry->'assignee_id') is distinct from 'string' then
      raise exception 'Seleziona cantiere, data e persona o squadra.' using errcode = '22023';
    end if;
    entry_site := (entry->>'site_id')::uuid;
    assignee := (entry->>'assignee_id')::uuid;
    entry_day := imprelio_private.programme_date(entry);
    entry_periods := imprelio_private.programme_day_periods(entry, entry_day);
    if chosen_day is null then
      chosen_site := entry_site;
      chosen_day := entry_day;
      periods := entry_periods;
    elsif (entry_site, entry_day, entry_periods) is distinct from (chosen_site, chosen_day, periods) then
      raise exception 'Personale e risorse devono avere lo stesso cantiere, giorno e orari.' using errcode = '22023';
    end if;
    if assignee = any(recipients) then
      raise exception 'Seleziona ogni persona o squadra una sola volta.' using errcode = '22023';
    end if;
    recipients := array_append(recipients, assignee);
  end loop;

  if equipment is not null then
    if jsonb_typeof(equipment) is distinct from 'object' then
      raise exception 'Controlla i dati dell’attrezzatura.' using errcode = '22023';
    end if;
    if equipment - array['id', 'assignee_id', 'article_id', 'quantity'] <> '{}'::jsonb
      or jsonb_typeof(equipment->'assignee_id') is distinct from 'string'
      or not ((equipment->>'assignee_id')::uuid = any(recipients)) then
      raise exception 'Assegna l’attrezzatura a una persona o squadra selezionata.' using errcode = '22023';
    end if;
  end if;
  if vehicle is not null then
    if jsonb_typeof(vehicle) is distinct from 'object' then
      raise exception 'Controlla i dati del veicolo.' using errcode = '22023';
    end if;
    if vehicle - array['id', 'assignee_id', 'vehicle_id'] <> '{}'::jsonb
      or jsonb_typeof(vehicle->'assignee_id') is distinct from 'string'
      or not ((vehicle->>'assignee_id')::uuid = any(recipients)) then
      raise exception 'Assegna il veicolo a una persona o squadra selezionata.' using errcode = '22023';
    end if;
  end if;

  select jsonb_agg(p.value - 'start_date' - 'end_date' order by p.ordinality) into slots
    from jsonb_array_elements(periods) with ordinality p(value, ordinality);
  perform imprelio_private.lock_live_records(org);
  perform public.imprelio_programme_staff_write_v3(org, jsonb_build_object('action', 'staff_batch', 'entries', entries));

  -- An all-day addition may have become a no-op, or merged with adjacent days.
  -- Compare the hours for this day independently of the stored date range.
  if exists (
    select from unnest(recipients) recipient(id)
    left join public.site_staff_assignments a
      on a.organization_id = org and a.site_id = chosen_site and a.assignee_id = recipient.id
    where slots is distinct from (
      select jsonb_agg(jsonb_strip_nulls(p.value - 'start_date' - 'end_date') order by p.value->>'start_time')
      from jsonb_array_elements(a.periods) p(value)
      where chosen_day between (p.value->>'start_date')::date and (p.value->>'end_date')::date
    )
  ) then
    raise exception 'Gli orari del personale sono cambiati. Ricarica il programma e riprova.' using errcode = 'PT409';
  end if;

  schedule := jsonb_build_object('site_id', chosen_site, 'work_date', chosen_day,
    'time_slots', case when slots = '[{}]'::jsonb then null else slots end, 'expected_updated_at', null);
  if equipment is not null then
    saved_equipment := public.imprelio_programme_write_v3(org,
      equipment || schedule || jsonb_build_object('action', 'equipment_save'));
  end if;
  if vehicle is not null then
    saved_vehicle := public.imprelio_programme_write_v3(org,
      vehicle || schedule || jsonb_build_object('action', 'vehicle_save'));
  end if;
  return jsonb_build_object('equipment', saved_equipment, 'vehicle', saved_vehicle);
exception
  when invalid_text_representation or invalid_datetime_format or datetime_field_overflow or numeric_value_out_of_range then
    raise exception 'Identificativi, date, orari o quantità del programma non validi.' using errcode = '22023';
end;
$$;

revoke all on function public.imprelio_programme_write_v4(uuid,jsonb) from public, anon, authenticated;
grant execute on function public.imprelio_programme_write_v4(uuid,jsonb) to authenticated;
