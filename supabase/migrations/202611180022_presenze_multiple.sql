create function public.imprelio_attendance_create_batch(org uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  item jsonb;
  target uuid;
  person uuid;
  site uuid;
  existing public.attendance_entries%rowtype;
  seen uuid[] := '{}';
  saved jsonb[] := '{}';
begin
  if not imprelio_private.has_access(org) then
    raise exception 'Accesso negato' using errcode = '42501';
  end if;
  if jsonb_typeof(payload) is distinct from 'array' or octet_length(payload::text) > 524288 then
    raise exception 'Elenco di presenze non valido' using errcode = '22023';
  end if;
  if jsonb_array_length(payload) not between 1 and 400 then
    raise exception 'Inserisci da una a 400 presenze per volta' using errcode = '22023';
  end if;

  -- Il salvataggio singolo e il cestino acquisiscono lo stesso lock aziendale.
  perform imprelio_private.lock_live_records(org);
  for item in select value from jsonb_array_elements(payload)
  loop
    if item->>'action' is distinct from 'save'
      or jsonb_typeof(item->'id') is distinct from 'string'
      or jsonb_typeof(item->'person_id') is distinct from 'string' then
      raise exception 'Dati della presenza non validi' using errcode = '22023';
    end if;
    target := (item->>'id')::uuid;
    person := (item->>'person_id')::uuid;
    site := (item->>'site_id')::uuid;
    if target = any(seen) then
      raise exception 'Registrazione ripetuta nello stesso invio' using errcode = '23505';
    end if;
    seen := array_append(seen, target);

    if imprelio_private.is_trashed(org, 'operation', person) or imprelio_private.is_trashed(org, 'site', site) then
      raise exception 'Persona o cantiere non disponibile' using errcode = 'P0002';
    end if;

    select * into existing from public.attendance_entries where organization_id = org and id = target;
    if found and (existing.person_id, existing.work_date, existing.kind, existing.start_time, existing.end_time,
      existing.workplace, existing.site_id) is distinct from
      (person, (item->>'work_date')::date, item->>'kind', (item->>'start_time')::time,
       (item->>'end_time')::time, item->>'workplace', site) then
      raise exception 'Identificativo già utilizzato per un’altra registrazione' using errcode = '23505';
    end if;

    -- La RPC singola applica gli stessi controlli anche ai retry con dati identici.
    saved := array_append(saved, public.imprelio_attendance_write(org, item));
  end loop;
  return to_jsonb(saved);
exception
  when exclusion_violation or unique_violation or no_data_found or foreign_key_violation then
    raise exception using errcode = sqlstate, message = sqlerrm, detail = target::text;
  when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
    raise exception 'Dati della presenza non validi' using errcode = '22023';
end;
$$;

revoke all on function public.imprelio_attendance_create_batch(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.imprelio_attendance_create_batch(uuid, jsonb) to authenticated;
