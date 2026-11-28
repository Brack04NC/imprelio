create function imprelio_private.advance_operation_version()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := greatest(clock_timestamp(), old.updated_at + interval '1 microsecond');
  return new;
end;
$$;

revoke all on function imprelio_private.advance_operation_version() from public, anon, authenticated;

create trigger operation_records_version before update on public.operation_records
  for each row execute function imprelio_private.advance_operation_version();

create function public.imprelio_operation_write_checked(org uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  target uuid;
  previous_version timestamptz;
  result jsonb;
begin
  if not imprelio_private.has_access(org) then
    raise exception 'Accesso negato' using errcode = '42501';
  end if;
  perform imprelio_private.lock_live_records(org);
  if payload->>'action' in ('save', 'archive', 'restore') and jsonb_typeof(payload->'id') = 'string' then
    target := (payload->>'id')::uuid;
    if imprelio_private.is_trashed(org, 'operation', target) then
      raise exception 'La scheda è nel cestino' using errcode = 'P0002';
    end if;
  end if;
  if payload->>'action' = 'save' then
    if coalesce(jsonb_typeof(payload->'expected_updated_at'), 'null') not in ('null', 'string') then
      raise exception 'Versione della scheda non valida' using errcode = '22023';
    end if;
    select r.updated_at into previous_version from public.operation_records r
      where r.id = target and r.organization_id = org and r.kind = payload->>'kind' for update;
    if previous_version is distinct from (payload->>'expected_updated_at')::timestamptz then
      raise exception 'Versione della scheda cambiata' using errcode = 'PT409';
    end if;
  end if;
  perform imprelio_private.imprelio_operation_write(org, payload);
  select to_jsonb(r) - 'organization_id' into result from public.operation_records r
    where r.id = target and r.organization_id = org and r.kind = payload->>'kind';
  return result;
exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
  raise exception 'Dati della scheda non validi' using errcode = '22023';
end;
$$;

create or replace function public.imprelio_operation_write(org uuid, payload jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.imprelio_operation_write_checked(org, payload);
end;
$$;

revoke all on function public.imprelio_operation_write_checked(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.imprelio_operation_write_checked(uuid, jsonb) to authenticated;
