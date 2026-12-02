create table public.crew_memberships (
  organization_id uuid not null references public.organizations on delete cascade,
  id uuid not null,
  crew_id uuid not null,
  person_id uuid not null,
  start_date date not null,
  end_date date,
  updated_at timestamptz not null default now(),
  primary key (organization_id, id),
  foreign key (organization_id, crew_id) references public.operation_records (organization_id, id),
  foreign key (organization_id, person_id) references public.operation_records (organization_id, id),
  check (start_date >= date '0001-01-01' and (end_date is null or end_date >= start_date)),
  exclude using gist (
    organization_id with =, crew_id with =, person_id with =,
    daterange(start_date, end_date, '[]') with &&
  )
);

create index crew_memberships_by_crew on public.crew_memberships (organization_id, crew_id, start_date desc, id);
create index crew_memberships_by_person on public.crew_memberships (organization_id, person_id, start_date);

create function imprelio_private.can_read_crew_memberships(org uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select imprelio_private.has_access(org)
$$;

create function imprelio_private.can_write_crew_memberships(org uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select imprelio_private.has_access(org, true)
$$;

alter table public.crew_memberships enable row level security;
create policy crew_memberships_read on public.crew_memberships for select to authenticated using (
  imprelio_private.can_read_crew_memberships(organization_id)
  and not imprelio_private.is_trashed(organization_id, 'operation', crew_id)
);
revoke all on table public.crew_memberships from public, anon, authenticated;
grant select on table public.crew_memberships to authenticated;

-- Historical rosters keep resolving archived people. Planning callers check current eligibility.
create function imprelio_private.crew_members_on(org uuid, crew uuid, work_day date)
returns table(person_id uuid) language sql stable security definer set search_path = '' as $$
  select member.person_id from public.crew_memberships member
  where member.organization_id = org and member.crew_id = crew
    and member.start_date <= work_day and (member.end_date is null or member.end_date >= work_day)
$$;

create function public.imprelio_crew_membership_write(org uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  operation text := payload->>'action';
  target uuid;
  crew uuid;
  person uuid;
  begins_on date;
  ends_on date;
  expected_version timestamptz;
  existing public.crew_memberships%rowtype;
begin
  if not imprelio_private.can_write_crew_memberships(org) then
    raise exception 'Accesso negato' using errcode = '42501';
  end if;
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > 2048
    or coalesce(operation, '') not in ('save', 'remove')
    or jsonb_typeof(payload->'id') is distinct from 'string'
    or jsonb_typeof(payload->'crew_id') is distinct from 'string'
    or coalesce(jsonb_typeof(payload->'expected_updated_at'), 'null') not in ('string', 'null') then
    raise exception 'Dati della squadra non validi' using errcode = '22023';
  end if;

  target := (payload->>'id')::uuid;
  crew := (payload->>'crew_id')::uuid;
  expected_version := (payload->>'expected_updated_at')::timestamptz;
  perform imprelio_private.lock_live_records(org);
  if not exists (select 1 from public.operation_records
    where organization_id = org and id = crew and kind = 'crew' and not archived)
    or imprelio_private.is_trashed(org, 'operation', crew) then
    raise exception 'Squadra non disponibile' using errcode = 'P0002';
  end if;

  select * into existing from public.crew_memberships where organization_id = org and id = target;
  if found and existing.crew_id <> crew then
    raise exception 'Componente non disponibile' using errcode = 'P0002';
  end if;
  if operation = 'remove' then
    if existing.id is not null and existing.updated_at is distinct from expected_version then
      raise exception 'Il periodo è stato modificato' using errcode = 'PT409';
    end if;
    delete from public.crew_memberships where organization_id = org and id = target;
    return null;
  end if;

  if jsonb_typeof(payload->'person_id') is distinct from 'string'
    or jsonb_typeof(payload->'start_date') is distinct from 'string'
    or (payload->>'start_date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or coalesce(jsonb_typeof(payload->'end_date'), 'null') not in ('string', 'null')
    or (payload->>'end_date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    raise exception 'Inserisci una persona e date valide' using errcode = '22023';
  end if;
  person := (payload->>'person_id')::uuid;
  begins_on := (payload->>'start_date')::date;
  ends_on := (payload->>'end_date')::date;
  if ends_on < begins_on then
    raise exception 'La data di uscita precede quella di ingresso' using errcode = '22023';
  end if;
  if existing.id is not null and existing.person_id <> person then
    raise exception 'Per cambiare persona aggiungi un nuovo periodo' using errcode = '22023';
  end if;
  if existing.id is null and (not exists (select 1 from public.operation_records
    where organization_id = org and id = person and kind in ('employee', 'worker') and not archived)
    or imprelio_private.is_trashed(org, 'operation', person)) then
    raise exception 'Persona non disponibile' using errcode = 'P0002';
  end if;

  if existing.id is null then
    if expected_version is not null then
      raise exception 'Il periodo è stato rimosso' using errcode = 'PT409';
    end if;
    insert into public.crew_memberships (organization_id, id, crew_id, person_id, start_date, end_date)
      values (org, target, crew, person, begins_on, ends_on) returning * into existing;
  elsif (existing.start_date, existing.end_date) is distinct from (begins_on, ends_on) then
    if existing.updated_at is distinct from expected_version then
      raise exception 'Il periodo è stato modificato' using errcode = 'PT409';
    end if;
    update public.crew_memberships set start_date = begins_on, end_date = ends_on,
      updated_at = greatest(clock_timestamp(), existing.updated_at + interval '1 microsecond')
      where organization_id = org and id = target returning * into existing;
  end if;
  return to_jsonb(existing) - 'organization_id';
exception
  when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
    raise exception 'Identificativi o date non validi' using errcode = '22023';
end;
$$;

revoke all on function imprelio_private.can_read_crew_memberships(uuid), imprelio_private.can_write_crew_memberships(uuid),
  imprelio_private.crew_members_on(uuid, uuid, date), public.imprelio_crew_membership_write(uuid, jsonb) from public, anon, authenticated;
grant execute on function imprelio_private.can_read_crew_memberships(uuid), public.imprelio_crew_membership_write(uuid, jsonb) to authenticated;
