create table public.site_scaffold_records (
  id uuid not null,
  organization_id uuid not null,
  site_id uuid not null,
  label text not null check (length(btrim(label)) between 1 and 160),
  area_hundredths integer not null check (area_hundredths between 1 and 100000000),
  planned_mount_on date,
  mounted_on date,
  dismantled_on date,
  rental_start_on date,
  rental_end_on date,
  monthly_rate_cents integer check (monthly_rate_cents between 0 and 1000000),
  notes text not null default '' check (length(notes) <= 2000),
  extensions jsonb not null default '[]'::jsonb,
  removed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (organization_id, id),
  foreign key (organization_id, site_id) references public.sites (organization_id, id) on delete cascade,
  constraint scaffold_dismantling_dates check (
    dismantled_on is null or (mounted_on is not null and dismantled_on >= mounted_on)
  ),
  constraint scaffold_rental_dates check (
    (rental_start_on is null and rental_end_on is null and monthly_rate_cents is null)
    or (rental_start_on is not null and rental_end_on is not null and rental_end_on >= rental_start_on)
  ),
  constraint scaffold_extensions_history check (jsonb_typeof(extensions) = 'array' and jsonb_array_length(extensions) <= 100)
);

create index scaffold_records_site on public.site_scaffold_records (organization_id, site_id, id);

alter table public.site_scaffold_records enable row level security;
create policy scaffold_records_read on public.site_scaffold_records for select to authenticated using (
  imprelio_private.has_access(organization_id) and not imprelio_private.is_trashed(organization_id, 'site', site_id)
);
revoke all on public.site_scaffold_records from public, anon, authenticated;
grant select on public.site_scaffold_records to authenticated;

create function public.imprelio_scaffold_write(org uuid, site uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  operation text := payload->>'action';
  target uuid;
  version timestamptz;
  changed_at timestamptz;
  today date;
  existing public.site_scaffold_records%rowtype;
  draft public.site_scaffold_records%rowtype;
  new_end date;
  extension_note text;
  unchanged boolean;
begin
  if not imprelio_private.has_access(org) then
    raise exception 'Azienda non accessibile.' using errcode = '42501';
  end if;
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > 16000
    or coalesce(operation, '') not in ('save', 'extend', 'remove', 'restore')
    or jsonb_typeof(payload->'id') is distinct from 'string' or not (payload ? 'expected_updated_at')
    or jsonb_typeof(payload->'expected_updated_at') not in ('null', 'string') then
    raise exception 'Dati del registro non validi.' using errcode = '22023';
  end if;
  if payload->>'expected_updated_at' is not null and payload->>'expected_updated_at'
    !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}[Tt][0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]+)?([Zz]|[+-][0-9]{2}:[0-9]{2})$' then
    raise exception 'Versione della registrazione non valida.' using errcode = '22023';
  end if;
  if exists (
    select from jsonb_each(payload) item(key, value)
    where item.key in ('planned_mount_on', 'mounted_on', 'dismantled_on', 'rental_start_on', 'rental_end_on', 'end_on')
      and item.value <> 'null'::jsonb
      and (jsonb_typeof(item.value) <> 'string' or (item.value #>> '{}') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
  ) then
    raise exception 'Controlla le date della registrazione.' using errcode = '22023';
  end if;
  target := (payload->>'id')::uuid;
  version := (payload->>'expected_updated_at')::timestamptz;

  perform imprelio_private.lock_live_records(org);
  if not exists (select from public.sites s where s.organization_id = org and s.id = site)
    or imprelio_private.is_trashed(org, 'site', site) then
    raise exception 'Cantiere non disponibile.' using errcode = 'P0002';
  end if;
  select * into existing from public.site_scaffold_records r where r.organization_id = org and r.id = target;
  if (existing.id is not null and existing.site_id <> site) or (existing.id is null and operation <> 'save') then
    raise exception 'Registrazione non disponibile in questo cantiere.' using errcode = 'P0002';
  end if;
  changed_at := greatest(clock_timestamp(), existing.updated_at + interval '1 microsecond');
  today := (clock_timestamp() at time zone 'Europe/Rome')::date;

  if operation = 'save' then
    if existing.removed_at is not null then
      raise exception 'Ripristina questa registrazione prima di modificarla.' using errcode = 'P0002';
    end if;
    if jsonb_typeof(payload->'label') is distinct from 'string'
      or jsonb_typeof(payload->'area_hundredths') is distinct from 'number'
      or (payload->>'area_hundredths') !~ '^[0-9]{1,9}$'
      or coalesce(jsonb_typeof(payload->'notes'), 'null') not in ('null', 'string')
      or coalesce(jsonb_typeof(payload->'monthly_rate_cents'), 'null') not in ('null', 'number')
      or (payload->>'monthly_rate_cents') !~ '^[0-9]{1,7}$' then
      raise exception 'Indica una zona, una superficie e una tariffa valide.' using errcode = '22023';
    end if;
    draft.label := btrim(payload->>'label', E' \t\n\r\f');
    draft.area_hundredths := (payload->>'area_hundredths')::integer;
    draft.planned_mount_on := (payload->>'planned_mount_on')::date;
    draft.mounted_on := (payload->>'mounted_on')::date;
    draft.dismantled_on := (payload->>'dismantled_on')::date;
    draft.rental_start_on := (payload->>'rental_start_on')::date;
    draft.rental_end_on := (payload->>'rental_end_on')::date;
    draft.monthly_rate_cents := (payload->>'monthly_rate_cents')::integer;
    draft.notes := btrim(coalesce(payload->>'notes', ''), E' \t\n\r\f');

    if length(draft.label) not between 1 and 160 or draft.area_hundredths not between 1 and 100000000
      or draft.monthly_rate_cents not between 0 and 1000000 or length(draft.notes) > 2000 then
      raise exception 'Controlla zona, superficie, tariffa e note.' using errcode = '22023';
    end if;
    if draft.mounted_on > today or draft.dismantled_on > today then
      raise exception 'Le date effettive non possono essere future.' using errcode = '22023';
    end if;
    if draft.dismantled_on is not null and (draft.mounted_on is null or draft.dismantled_on < draft.mounted_on) then
      raise exception 'Lo smontaggio richiede una data di montaggio effettivo uguale o precedente.' using errcode = '22023';
    end if;
    if (draft.rental_start_on is null) <> (draft.rental_end_on is null) or draft.rental_end_on < draft.rental_start_on
      or (draft.rental_start_on is null and draft.monthly_rate_cents is not null) then
      raise exception 'Indica inizio e fine noleggio in ordine. La tariffa richiede un periodo di noleggio.' using errcode = '22023';
    end if;
    unchanged := (existing.label, existing.area_hundredths, existing.planned_mount_on, existing.mounted_on,
      existing.dismantled_on, existing.rental_start_on, existing.rental_end_on, existing.monthly_rate_cents, existing.notes)
      is not distinct from (draft.label, draft.area_hundredths, draft.planned_mount_on, draft.mounted_on,
      draft.dismantled_on, draft.rental_start_on, draft.rental_end_on, draft.monthly_rate_cents, draft.notes);
    if unchanged and (version is null or version = existing.updated_at) then
      return to_jsonb(existing);
    end if;
    if existing.updated_at is distinct from version then
      raise exception 'La registrazione è cambiata. Aggiorna il registro e riprova.' using errcode = 'PT409';
    end if;
    if jsonb_array_length(existing.extensions) > 0 and (draft.rental_start_on, draft.rental_end_on)
      is distinct from (existing.rental_start_on, existing.rental_end_on) then
      raise exception 'Le date di un noleggio con proroghe si aggiornano dal suo storico.' using errcode = '22023';
    end if;

    if existing.id is null then
      insert into public.site_scaffold_records (organization_id, site_id, id, label, area_hundredths, planned_mount_on,
        mounted_on, dismantled_on, rental_start_on, rental_end_on, monthly_rate_cents, notes, created_at, updated_at)
      values (org, site, target, draft.label, draft.area_hundredths, draft.planned_mount_on,
        draft.mounted_on, draft.dismantled_on, draft.rental_start_on, draft.rental_end_on, draft.monthly_rate_cents, draft.notes,
        changed_at, changed_at) returning * into existing;
    else
      update public.site_scaffold_records r set label = draft.label, area_hundredths = draft.area_hundredths,
        planned_mount_on = draft.planned_mount_on, mounted_on = draft.mounted_on, dismantled_on = draft.dismantled_on,
        rental_start_on = draft.rental_start_on, rental_end_on = draft.rental_end_on,
        monthly_rate_cents = draft.monthly_rate_cents, notes = draft.notes, updated_at = changed_at
      where r.organization_id = org and r.id = target returning * into existing;
    end if;
    return to_jsonb(existing);
  end if;

  if existing.updated_at is distinct from version then
    raise exception 'La registrazione è cambiata. Aggiorna il registro e riprova.' using errcode = 'PT409';
  end if;
  if operation = 'extend' then
    new_end := (payload->>'end_on')::date;
    extension_note := btrim(coalesce(payload->>'note', ''), E' \t\n\r\f');
    if existing.removed_at is not null or existing.dismantled_on is not null or existing.rental_end_on is null then
      raise exception 'Il noleggio non è disponibile per una proroga.' using errcode = 'P0002';
    end if;
    if jsonb_array_length(existing.extensions) >= 100 then
      raise exception 'Hai raggiunto il limite di proroghe per questa registrazione.' using errcode = '22023';
    end if;
    if new_end is null or new_end <= existing.rental_end_on or length(extension_note) > 500
      or coalesce(jsonb_typeof(payload->'note'), 'null') not in ('null', 'string') then
      raise exception 'Indica una scadenza successiva a quella attuale e controlla la nota della proroga.' using errcode = '22023';
    end if;
    update public.site_scaffold_records r set rental_end_on = new_end, updated_at = changed_at,
      extensions = existing.extensions || jsonb_build_array(jsonb_build_object(
        'previous_end_on', existing.rental_end_on, 'end_on', new_end, 'note', extension_note, 'extended_at', changed_at
      ))
    where r.organization_id = org and r.id = target returning * into existing;
  elsif (existing.removed_at is null) = (operation = 'remove') then
    update public.site_scaffold_records r
    set removed_at = case when operation = 'remove' then changed_at else null end, updated_at = changed_at
    where r.organization_id = org and r.id = target returning * into existing;
  end if;
  return to_jsonb(existing);
exception
  when invalid_text_representation or invalid_datetime_format or datetime_field_overflow or numeric_value_out_of_range then
    raise exception 'Identificativi, date o importi del registro non validi.' using errcode = '22023';
end;
$$;

revoke all on function public.imprelio_scaffold_write(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.imprelio_scaffold_write(uuid, uuid, jsonb) to authenticated;
