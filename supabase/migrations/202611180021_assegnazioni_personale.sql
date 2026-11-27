create table public.site_staff_assignments (
  organization_id uuid not null references public.organizations on delete cascade,
  id uuid not null,
  site_id uuid not null,
  assignee_id uuid not null,
  periods jsonb not null check (
    case when jsonb_typeof(periods) = 'array' then jsonb_array_length(periods) between 1 and 50 else false end
  ),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (organization_id, id),
  unique (organization_id, site_id, assignee_id),
  foreign key (organization_id, site_id) references public.sites (organization_id, id),
  foreign key (organization_id, assignee_id) references public.operation_records (organization_id, id)
);

create index site_staff_assignments_assignee on public.site_staff_assignments (organization_id, assignee_id);

alter table public.site_staff_assignments enable row level security;
create policy site_staff_assignments_read on public.site_staff_assignments for select to authenticated using (
  imprelio_private.has_access(organization_id)
  and not imprelio_private.is_trashed(organization_id, 'site', site_id)
  and not imprelio_private.is_trashed(organization_id, 'operation', assignee_id)
);
revoke all on public.site_staff_assignments from public, anon, authenticated;
grant select on public.site_staff_assignments to authenticated;

create function public.imprelio_site_staff_assignment_write(org uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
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
begin
  if not imprelio_private.has_access(org) then
    raise exception 'Accesso negato' using errcode = '42501';
  end if;
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > 16384
    or coalesce(operation, '') not in ('save', 'remove')
    or jsonb_typeof(payload->'id') is distinct from 'string'
    or jsonb_typeof(payload->'site_id') is distinct from 'string'
    or coalesce(jsonb_typeof(payload->'expected_updated_at'), 'null') not in ('null', 'string') then
    raise exception 'Dati dell’assegnazione non validi' using errcode = '22023';
  end if;
  target := (payload->>'id')::uuid;
  site := (payload->>'site_id')::uuid;
  expected_version := (payload->>'expected_updated_at')::timestamptz;

  -- Coordina la scrittura con archiviazioni, cestino e altre assegnazioni della stessa azienda.
  perform imprelio_private.lock_live_records(org);
  if not exists (select 1 from public.sites where organization_id = org and id = site)
    or imprelio_private.is_trashed(org, 'site', site) then
    raise exception 'Cantiere non disponibile' using errcode = 'P0002';
  end if;

  select * into existing from public.site_staff_assignments where organization_id = org and id = target;
  if found and (existing.site_id <> site or not exists (
    select 1 from public.operation_records where organization_id = org and id = existing.assignee_id and not archived
  ) or imprelio_private.is_trashed(org, 'operation', existing.assignee_id)) then
    raise exception 'Assegnazione non disponibile per le modifiche' using errcode = 'P0002';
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
  if jsonb_array_length(periods) not between 1 and 50 then
    raise exception 'Inserisci da uno a 50 periodi' using errcode = '22023';
  end if;
  assignee := (payload->>'assignee_id')::uuid;
  if not exists (
    select 1 from public.operation_records
    where organization_id = org and id = assignee and kind in ('crew', 'worker', 'employee') and not archived
  ) or imprelio_private.is_trashed(org, 'operation', assignee) then
    raise exception 'Squadra o persona non disponibile' using errcode = 'P0002';
  end if;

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
    if start_day <= previous_end then
      raise exception 'I periodi della stessa assegnazione si sovrappongono' using errcode = '23P01';
    end if;
    previous_end := end_day;
    normalized := normalized || jsonb_build_array(jsonb_build_object('start_date', period->>'start_date', 'end_date', period->>'end_date'));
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
    raise exception 'Identificativi o date dell’assegnazione non validi' using errcode = '22023';
end;
$$;

revoke all on function public.imprelio_site_staff_assignment_write(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.imprelio_site_staff_assignment_write(uuid, jsonb) to authenticated;
