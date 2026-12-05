-- Reuse Calendar checks for live interventions when restoring an application backup.
create or replace function public.imprelio_restore_backup(org uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  dataset text;
  entry jsonb;
  result jsonb := '{}';
  target uuid;
  linked uuid;
  written uuid;
  selected uuid[];
  equipment uuid[];
  vehicles uuid[];
  name_key text;
  processed_ids uuid[];
  ready integer;
  duplicates integer;
  blocked integer;
  availability_blocked integer;
  preview boolean;
  preview_site_number bigint;
  local_now timestamp := statement_timestamp() at time zone 'Europe/Rome';
  work_day date;
  starts_at time;
  ends_at time;
begin
  if not imprelio_private.has_access(org, true) then
    raise exception 'Il ripristino è riservato agli amministratori' using errcode = '42501';
  end if;
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > 2500000
    or ((payload->>'source_org')::uuid) is distinct from org
    or coalesce(payload->>'operation', '') not in ('preview', 'restore') then
    raise exception 'Backup incompatibile con questa azienda' using errcode = '22023';
  end if;
  preview := payload->>'operation' = 'preview';

  -- A subtransaction gives the preview the same checks and ordering as the
  -- actual restore. All trial changes, including audit entries, roll back.
  begin
    if preview and jsonb_typeof(payload->'sites') = 'array' and jsonb_array_length(payload->'sites') > 0 then
      -- Preview numbers are unique, invisible and leave the real identity sequence alone.
      perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('imprelio:backup:preview-sites', 0));
      select least(coalesce(min(s.number), 0), 0) - 1 into preview_site_number from public.sites s;
    end if;
    perform imprelio_private.lock_live_records(org);

    foreach dataset in array array['clients', 'sites', 'interventions'] loop
      if jsonb_typeof(payload->dataset) is distinct from 'array' or jsonb_array_length(payload->dataset) > 1000 then
        raise exception 'Dati del ripristino non validi' using errcode = '22023';
      end if;
      ready := 0;
      duplicates := 0;
      blocked := 0;
      availability_blocked := 0;
      processed_ids := '{}';
      for entry in select value from jsonb_array_elements(payload->dataset) loop
        target := (entry->>'id')::uuid;
        if target is null or target = any(processed_ids) then
          raise exception 'Identificativi del ripristino non validi' using errcode = '22023';
        end if;
        processed_ids := array_append(processed_ids, target);

        if dataset = 'clients' then
          if exists (select 1 from public.clients c where c.organization_id = org and c.id = target) then
            duplicates := duplicates + 1;
            continue;
          end if;
          name_key := lower(btrim(entry->>'name'));
          if exists (select 1 from public.clients c where c.organization_id = org and lower(c.name) = name_key) then
            duplicates := duplicates + 1;
            continue;
          end if;
          written := null;
          insert into public.clients (id, organization_id, name, contact_name, email, phone, address, notes)
          values (target, org, btrim(entry->>'name'), coalesce(entry->>'contact_name', ''), lower(coalesce(entry->>'email', '')),
            coalesce(entry->>'phone', ''), coalesce(entry->>'address', ''), coalesce(entry->>'notes', ''))
          on conflict do nothing returning id into written;
          if written is null then blocked := blocked + 1; continue; end if;
        elsif dataset = 'sites' then
          if exists (select 1 from public.sites s where s.organization_id = org and s.id = target) then
            duplicates := duplicates + 1;
            continue;
          end if;
          linked := (entry->>'client_id')::uuid;
          if linked is null or imprelio_private.is_trashed(org, 'client', linked)
            or not exists (select 1 from public.clients c where c.organization_id = org and c.id = linked) then
            blocked := blocked + 1;
            continue;
          end if;
          written := null;
          if preview then
            insert into public.sites (id, organization_id, number, client_id, name, city, address, manager, status, region_code)
            overriding system value
            values (target, org, preview_site_number, linked, btrim(entry->>'name'), btrim(entry->>'city'), coalesce(entry->>'address', ''),
              coalesce(entry->>'manager', ''), entry->>'status', entry->>'region_code')
            on conflict do nothing returning id into written;
            preview_site_number := preview_site_number - 1;
          else
            insert into public.sites (id, organization_id, client_id, name, city, address, manager, status, region_code)
            values (target, org, linked, btrim(entry->>'name'), btrim(entry->>'city'), coalesce(entry->>'address', ''),
              coalesce(entry->>'manager', ''), entry->>'status', entry->>'region_code')
            on conflict do nothing returning id into written;
          end if;
          if written is null then blocked := blocked + 1; continue; end if;
        else
          if exists (select 1 from public.interventions j where j.organization_id = org and j.id = target)
            or imprelio_private.is_trashed(org, 'intervention', target) then
            duplicates := duplicates + 1;
            continue;
          end if;
          linked := (entry->>'site_id')::uuid;
          select coalesce(array_agg(distinct value::uuid), '{}'::uuid[])
            into selected from jsonb_array_elements_text(coalesce(entry->'assignee_ids', '[]'::jsonb));
          select coalesce(array_agg(distinct value::uuid), '{}'::uuid[])
            into equipment from jsonb_array_elements_text(coalesce(entry->'equipment_ids', '[]'::jsonb));
          select coalesce(array_agg(distinct value::uuid), '{}'::uuid[])
            into vehicles from jsonb_array_elements_text(coalesce(entry->'vehicle_ids', '[]'::jsonb));
          if linked is null or imprelio_private.is_trashed(org, 'site', linked)
            or not exists (select 1 from public.sites s where s.organization_id = org and s.id = linked)
            or exists (select 1 from unnest(selected) p(id) where not exists (
              select 1 from public.operation_records r where r.organization_id = org and r.id = p.id
                and r.kind in ('crew', 'employee', 'worker') and not imprelio_private.is_trashed(org, 'operation', r.id)
            ))
            or exists (
              select 1
              from (select id, 'equipment' as category from unnest(equipment) ids(id)
                    union all select id, 'vehicles' from unnest(vehicles) ids(id)) resource
              where not exists (select 1 from public.operation_records r
                where r.organization_id = org and r.id = resource.id and r.kind = 'article'
                  and r.fields->>'category' = resource.category and not imprelio_private.is_trashed(org, 'operation', r.id))
            ) then
            blocked := blocked + 1;
            continue;
          end if;
          work_day := (entry->>'due_date')::date;
          starts_at := (entry->>'time')::time;
          ends_at := (entry->>'end_time')::time;
          if work_day < local_now::date or (work_day = local_now::date and ends_at <= local_now::time) then
            -- A concluded interval is historical data, even if its staff or assets have since been archived.
            written := null;
            insert into public.interventions (id, organization_id, site_id, kind, zone, due_date, time, notes, status, end_time, assignee_ids, equipment_ids, vehicle_ids)
            values (target, org, linked, entry->>'kind', coalesce(entry->>'zone', ''), work_day,
              starts_at, coalesce(entry->>'notes', ''), entry->>'status', ends_at, selected, equipment, vehicles)
            on conflict do nothing returning id into written;
            if written is null then blocked := blocked + 1; continue; end if;
          else
            begin
              perform imprelio_private.write_intervention(org, jsonb_build_object(
                'id', target, 'site_id', linked, 'kind', entry->>'kind', 'zone', coalesce(entry->>'zone', ''),
                'due_date', work_day, 'time', starts_at, 'end_time', ends_at, 'notes', coalesce(entry->>'notes', ''),
                'status', entry->>'status', 'assignee_ids', selected, 'equipment_ids', equipment, 'vehicle_ids', vehicles));
            exception when sqlstate 'PZ068' or sqlstate 'P0420' then
              availability_blocked := availability_blocked + 1;
              blocked := blocked + 1;
              continue;
            when sqlstate 'P0002' then
              blocked := blocked + 1;
              continue;
            end;
          end if;
        end if;
        ready := ready + 1;
      end loop;
      result := result || jsonb_build_object(dataset, jsonb_build_object('ready', ready, 'duplicates', duplicates, 'blocked', blocked));
      if availability_blocked > 0 then
        result := jsonb_set(result, array[dataset, 'availability_blocked'], to_jsonb(availability_blocked));
      end if;
    end loop;
    if preview then raise sqlstate 'PZ080'; end if;
  exception when sqlstate 'PZ080' then
    if not preview then raise; end if;
  end;
  return result;
exception
  when invalid_text_representation or invalid_datetime_format or datetime_field_overflow or check_violation or not_null_violation then
    raise exception 'Controlla i dati del ripristino' using errcode = '22023';
end;
$$;
