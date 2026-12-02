create table imprelio_private.attendance_reviews (
  organization_id uuid not null references public.organizations on delete cascade,
  proposal_id text not null,
  person_id uuid not null,
  work_date date not null,
  site_id uuid not null,
  decision text not null check (decision in ('confirm', 'dismiss')),
  replacement jsonb,
  sources jsonb not null,
  attendance_id uuid,
  reviewed_by uuid,
  reviewed_at timestamptz not null default now(),
  primary key (organization_id, proposal_id)
);

create index attendance_reviews_period on imprelio_private.attendance_reviews
  (organization_id, work_date, person_id);
alter table imprelio_private.attendance_reviews enable row level security;
revoke all on imprelio_private.attendance_reviews from public, anon, authenticated;

create table imprelio_private.attendance_changes (
  id bigint generated always as identity primary key,
  organization_id uuid not null references public.organizations on delete cascade,
  attendance_id uuid not null,
  changed_by uuid,
  changed_at timestamptz not null default now(),
  previous_entry jsonb,
  current_entry jsonb
);
create index attendance_changes_entry on imprelio_private.attendance_changes
  (organization_id, attendance_id, id);
alter table imprelio_private.attendance_changes enable row level security;
revoke all on imprelio_private.attendance_changes from public, anon, authenticated;

create function imprelio_private.record_attendance_change()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old is distinct from new then
    insert into imprelio_private.attendance_changes
      (organization_id, attendance_id, changed_by, previous_entry, current_entry)
    values (coalesce(new.organization_id, old.organization_id), coalesce(new.id, old.id),
      auth.uid(), to_jsonb(old), to_jsonb(new));
  end if;
  return coalesce(new, old);
end;
$$;
create trigger attendance_track_change after insert or update or delete on public.attendance_entries
  for each row execute function imprelio_private.record_attendance_change();

alter function public.imprelio_attendance_write(uuid,jsonb) set schema imprelio_private;
revoke all on function imprelio_private.imprelio_attendance_write(uuid,jsonb) from public, anon, authenticated;

create function public.imprelio_attendance_write(org uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not imprelio_private.can_manage_attendance(org) then
    raise exception 'Rettifica riservata alla gestione del personale.' using errcode = '42501';
  end if;
  perform imprelio_private.lock_live_records(org);
  if payload->'acknowledged_medical_change' is distinct from 'true'::jsonb
    and exists (
      select 1 from public.attendance_entries e
      where e.organization_id = org and e.id = (payload->>'id')::uuid
        and (e.kind = 'sick' or (payload->>'action' = 'save' and payload->>'kind' = 'sick'))
    ) then
    raise exception 'Conferma espressamente la rettifica della malattia.' using errcode = 'PT422';
  end if;
  return imprelio_private.imprelio_attendance_write(org, payload - 'acknowledged_medical_change');
exception when invalid_text_representation then
  raise exception 'Identificativo della registrazione non valido.' using errcode = '22023';
end;
$$;
revoke all on function public.imprelio_attendance_write(uuid,jsonb) from public, anon, authenticated;
grant execute on function public.imprelio_attendance_write(uuid,jsonb) to authenticated;

create function imprelio_private.attendance_hhmm(minutes integer)
returns text language sql immutable strict set search_path = '' as $$
  select lpad((minutes / 60)::text, 2, '0') || ':' || lpad((minutes % 60)::text, 2, '0')
$$;

-- Programma and Cantieri both write site_staff_assignments. Resources never create time candidates.
create function imprelio_private.attendance_sources(org uuid, first_day date, last_day date,
  only_person uuid)
returns table (person_id uuid, work_date date, site_id uuid, starts integer, ends integer,
  source jsonb, signature text, issue text)
language sql stable set search_path = '' as $$
  with scheduled as (
    select 'programme'::text as kind, assignment.id, assignment.site_id,
      day.value::date as work_date, assignment.assignee_id,
      (period.value->>'start_time')::time as begins, (period.value->>'end_time')::time as finishes
    from public.site_staff_assignments assignment
    cross join lateral jsonb_array_elements(assignment.periods) period(value)
    cross join lateral generate_series(
      greatest(first_day, (period.value->>'start_date')::date)::timestamp,
      least(last_day, (period.value->>'end_date')::date)::timestamp, interval '1 day') day(value)
    where assignment.organization_id = org
      and not imprelio_private.is_trashed(org, 'site', assignment.site_id)
      and (imprelio_private.can_read_attendance(org) or imprelio_private.can_plan_site(org, assignment.site_id))
    union all
    select 'intervention', job.id, job.site_id, job.due_date, assignee.id, job.time, job.end_time
    from public.interventions job left join lateral unnest(job.assignee_ids) assignee(id) on true
    where job.organization_id = org and job.due_date between first_day and last_day
      and job.status in ('scheduled', 'progress', 'done')
      and not imprelio_private.is_trashed(org, 'site', job.site_id)
      and (imprelio_private.can_read_attendance(org) or imprelio_private.can_plan_site(org, job.site_id))
  ), resolved as (
    select s.*, person.id as person_id, case
      when s.assignee_id is null or assignee.id is null then 'missing_person'
      when assignee.kind = 'crew' and member.person_id is null then 'missing_roster'
      when person.id is null or person.archived or imprelio_private.is_trashed(org, 'operation', person.id) then 'unavailable_person'
      when s.begins is null or s.finishes is null or s.finishes <= s.begins then 'missing_hours'
      end as issue
    from scheduled s
    left join public.operation_records assignee on assignee.organization_id = org and assignee.id = s.assignee_id
    left join lateral imprelio_private.crew_members_on(org, s.assignee_id, s.work_date) member
      on assignee.kind = 'crew'
    left join public.operation_records person on person.organization_id = org
      and person.id = case when assignee.kind = 'crew' then member.person_id else assignee.id end
      and person.kind in ('employee', 'worker')
    where only_person is null or person.id = only_person
  )
  select distinct r.person_id, r.work_date, r.site_id,
    (extract(epoch from r.begins) / 60)::integer, (extract(epoch from r.finishes) / 60)::integer,
    jsonb_build_object('kind', r.kind, 'id', r.id, 'site_id', r.site_id),
    md5(jsonb_build_array(r.kind, r.id, r.site_id, r.work_date, r.person_id, r.begins, r.finishes)::text), r.issue
  from resolved r
$$;

create function imprelio_private.attendance_proposals(org uuid, first_day date, last_day date,
  only_person uuid, local_now timestamp)
returns table (item jsonb, signatures text[])
language sql stable set search_path = '' as $$
  with sources as materialized (
    select * from imprelio_private.attendance_sources(org, first_day, last_day, only_person)
  ), timed as materialized (
    select * from sources where issue is null
  ), official as materialized (
    select a.person_id, a.work_date, a.kind, a.site_id,
      coalesce((extract(epoch from a.start_time) / 60)::integer, 0) as starts,
      coalesce((extract(epoch from a.end_time) / 60)::integer, 1440) as ends
    from public.attendance_entries a where a.organization_id = org
      and a.work_date between first_day and last_day
      and (only_person is null or a.person_id = only_person)
  ), reviewed_ranges as materialized (
    select r.person_id, r.work_date,
      (extract(epoch from (c.item->>'start_time')::time) / 60)::integer as starts,
      (extract(epoch from (c.item->>'end_time')::time) / 60)::integer as ends
    from imprelio_private.attendance_reviews r
    cross join lateral (select r.sources->'proposal' as item) c
    where r.organization_id = org and r.work_date between first_day and last_day
      and (only_person is null or r.person_id = only_person)
  ), boundaries as (
    select t.person_id, t.work_date, t.starts as minute from timed t
    union select t.person_id, t.work_date, t.ends from timed t
    union select a.person_id, a.work_date, a.starts from official a
    union select a.person_id, a.work_date, a.ends from official a
    union select r.person_id, r.work_date, r.starts from reviewed_ranges r
    union select r.person_id, r.work_date, r.ends from reviewed_ranges r
  ), segments as (
    select b.person_id, b.work_date, b.minute as starts,
      lead(b.minute) over (partition by b.person_id, b.work_date order by b.minute) as ends
    from boundaries b
  ), contributions as materialized (
    select x.person_id, x.work_date, t.site_id, x.starts, x.ends, t.ends as source_end, t.source, t.signature
    from segments x
    join timed t on (t.person_id, t.work_date) = (x.person_id, x.work_date)
      and t.starts <= x.starts and t.ends >= x.ends
    where not exists (select 1 from imprelio_private.attendance_reviews r
      where r.organization_id = org and r.person_id = x.person_id and r.work_date = x.work_date
        and (r.sources->'proposal'->>'site_id')::uuid = t.site_id
        and (extract(epoch from (r.sources->'proposal'->>'start_time')::time) / 60)::integer <= x.starts
        and (extract(epoch from (r.sources->'proposal'->>'end_time')::time) / 60)::integer >= x.ends
        and (r.sources->'signatures') ? t.signature)
  ), with_competition as (
    select c.*, min(c.site_id::text) over slot <> max(c.site_id::text) over slot as conflicts
    from contributions c
    window slot as (partition by c.person_id, c.work_date, c.starts, c.ends)
  ), covered as (
    select x.person_id, x.work_date, x.site_id, x.starts, x.ends,
      case
        when not bool_or(x.work_date + make_interval(mins => x.source_end) <= local_now) then 'planned'
        when a.kind is not null or x.conflicts then 'conflict'
        else 'pending'
      end as status,
      case when a.kind = 'work' then 'confirmed_elsewhere'
        when a.kind is not null then 'registered_absence'
        when x.conflicts then 'multiple_sites' end as reason,
      jsonb_agg(distinct jsonb_build_object('ref', x.source, 'signature', x.signature)) as refs
    from with_competition x
    left join lateral (
      select a.kind, a.site_id from public.attendance_entries a
      where a.organization_id = org and a.person_id = x.person_id and a.work_date = x.work_date
        and coalesce((extract(epoch from a.start_time) / 60)::integer, 0) <= x.starts
        and coalesce((extract(epoch from a.end_time) / 60)::integer, 1440) >= x.ends
      limit 1
    ) a on true
    where x.ends is not null
      and not (a.kind is not distinct from 'work' and a.site_id is not distinct from x.site_id)
    group by x.person_id, x.work_date, x.site_id, x.starts, x.ends, x.conflicts, a.kind
  ), islands as (
    select c.*, sum(gap) over (
      partition by person_id, work_date, site_id, status, reason order by starts) as island
    from (
      select c.*, case when lag(ends) over
        (partition by person_id, work_date, site_id, status, reason order by starts) = starts then 0 else 1 end as gap
      from covered c
    ) c
  ), candidates as (
    select c.person_id, c.work_date, c.site_id, min(c.starts) as starts, max(c.ends) as ends, c.status, c.reason,
      jsonb_agg(distinct t.value->'ref' order by t.value->'ref') as refs,
      array_agg(distinct t.value->>'signature' order by t.value->>'signature') as fingerprints
    from islands c cross join lateral jsonb_array_elements(c.refs) t(value)
    group by c.person_id, c.work_date, c.site_id, c.status, c.reason, c.island
    union all
    select s.person_id, s.work_date, s.site_id, s.starts, s.ends, 'incomplete', s.issue,
      jsonb_build_array(s.source), array[s.signature]
    from sources s where s.issue is not null
  ), identified as (
    select c.*, md5(jsonb_build_array(org, c.person_id, c.work_date, c.site_id, c.starts, c.ends,
      c.fingerprints, c.reason)::text) as proposal_id
    from candidates c
  ), current_signatures as (
    select t.person_id, t.work_date, jsonb_agg(t.signature) as signatures
    from timed t group by t.person_id, t.work_date
  ), changed as (
    select r.proposal_id, r.person_id, r.work_date, r.site_id, r.sources
    from imprelio_private.attendance_reviews r
    join public.attendance_entries a on a.organization_id = org and a.id = r.attendance_id
    left join current_signatures s on s.person_id = r.person_id and s.work_date = r.work_date
    where r.organization_id = org and r.decision = 'confirm' and r.work_date between first_day and last_day
      and (only_person is null or r.person_id = only_person)
      and (imprelio_private.can_read_attendance(org) or imprelio_private.can_plan_site(org, r.site_id))
      and not (coalesce(s.signatures, '[]'::jsonb) @> (r.sources->'signatures'))
  )
  select jsonb_build_object('id', p.proposal_id, 'person_id', coalesce(p.person_id::text, ''),
    'work_date', p.work_date, 'site_id', p.site_id, 'start_time', imprelio_private.attendance_hhmm(p.starts),
    'end_time', imprelio_private.attendance_hhmm(p.ends), 'status', p.status, 'reason', p.reason, 'sources', p.refs),
    p.fingerprints
  from identified p
  where not exists (select 1 from imprelio_private.attendance_reviews r
    where r.organization_id = org and r.proposal_id = p.proposal_id)
  union all
  select jsonb_build_object('id', md5(c.proposal_id || ':changed'), 'person_id', c.person_id,
    'work_date', c.work_date, 'site_id', c.site_id, 'start_time', null, 'end_time', null,
    'status', 'incomplete', 'reason', 'source_changed', 'sources', c.sources->'refs'), array[]::text[]
  from changed c
$$;

create function public.imprelio_attendance_proposals(org uuid, date_from date, date_to date,
  person uuid default null, site uuid default null, chosen_day date default null, after_id text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  result jsonb;
  local_now timestamp := statement_timestamp() at time zone 'Europe/Rome';
  cursor_day date;
  cursor_id text := after_id;
begin
  if not (imprelio_private.can_read_attendance(org)
    or (site is not null and imprelio_private.can_plan_site(org, site))) then
    raise exception 'Presenze non accessibili.' using errcode = '42501';
  end if;
  if date_from is null or date_to is null or date_to - date_from not between 0 and 30
    or (chosen_day is not null and chosen_day not between date_from and date_to)
    or (after_id is not null and after_id !~ '^([0-9]{4}-[0-9]{2}-[0-9]{2}~)?[0-9a-f]{32}$') then
    raise exception 'Periodo non valido.' using errcode = '22023';
  end if;
  if strpos(after_id, '~') > 0 then
    cursor_day := split_part(after_id, '~', 1)::date;
    cursor_id := split_part(after_id, '~', 2);
    if cursor_day not between date_from and date_to or (chosen_day is not null and cursor_day <> chosen_day) then
      raise exception 'Pagina non disponibile per il periodo selezionato.' using errcode = '22023';
    end if;
  end if;
  with proposals as materialized (
    select distinct p.item from imprelio_private.attendance_proposals(org,
      case when after_id is not null then coalesce(chosen_day, cursor_day, date_from) else date_from end,
      case when after_id is not null then coalesce(chosen_day, date_to) else date_to end, person, local_now) p
    where site is null or (p.item->>'site_id')::uuid = site
  ), current_page as (
    select item, item->>'work_date' as work_day, item->>'id' as id from proposals
    where (chosen_day is null or item->>'work_date' = chosen_day::text)
      and (cursor_id is null or
        (cursor_day is null and item->>'id' > cursor_id) or
        (cursor_day is not null and (item->>'work_date', item->>'id') > (cursor_day::text, cursor_id)))
    order by work_day, id limit 501
  ), page_data as (
    select item, work_day || '~' || id as cursor, row_number() over (order by work_day, id) as position from current_page
  ), day_counts as (
    select item->>'work_date' as work_day, jsonb_build_object(
      'planned', count(*) filter (where item->>'status' = 'planned'),
      'pending', count(*) filter (where item->>'status' = 'pending'),
      'issue', count(*) filter (where item->>'status' in ('conflict', 'incomplete'))) as counts
    from proposals where after_id is null group by item->>'work_date'
  )
  select jsonb_build_object('proposals', coalesce(jsonb_agg(item order by position) filter (where position <= 500), '[]'::jsonb),
    'next', case when count(*) > 500 then max(cursor) filter (where position = 500) end,
    'counts', coalesce((select jsonb_object_agg(d.work_day, d.counts) from day_counts d), '{}'::jsonb),
    'confirmedMinutes', case when after_id is null then coalesce((select sum(extract(epoch from (a.end_time - a.start_time)) / 60)
      from public.attendance_entries a where a.organization_id = org and a.kind = 'work'
        and a.work_date between date_from and date_to
        and (person is null or a.person_id = person) and (site is null or a.site_id = site)), 0) end)
  into result from page_data;
  return result;
exception when invalid_datetime_format or datetime_field_overflow then
  raise exception 'Data della pagina non valida.' using errcode = '22023';
end;
$$;

create function public.imprelio_review_attendance_proposals(org uuid, decision text, items jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  proposal jsonb;
  request_item jsonb;
  replacement jsonb;
  saved jsonb;
  previous imprelio_private.attendance_reviews%rowtype;
  source_signatures text[];
  unique_ids text[] := array[]::text[];
  entries jsonb := '[]'::jsonb;
  target text;
  day date;
  person uuid;
  local_now timestamp := statement_timestamp() at time zone 'Europe/Rome';
  starts text;
  ends text;
  site uuid;
begin
  if not imprelio_private.can_manage_attendance(org) then
    raise exception 'Conferma riservata alla gestione del personale.' using errcode = '42501';
  end if;
  if decision is null or decision not in ('confirm', 'dismiss') or jsonb_typeof(items) is distinct from 'array' then
    raise exception 'Richiesta non valida.' using errcode = '22023';
  end if;
  if jsonb_array_length(items) not between 1 and 400 or octet_length(items::text) > 160000 then
    raise exception 'Numero di fasce non valido.' using errcode = '22023';
  end if;
  perform imprelio_private.lock_live_records(org);
  -- Resolve one snapshot per requested day. Earlier confirmations in this same
  -- batch may split later rows; validate the selection before making any change.
  with targets as (
    select (i.value->>'work_date')::date as work_day,
      case when count(distinct i.value->>'person_id') = 1 then min(i.value->>'person_id')::uuid end as person_id
    from jsonb_array_elements(items) i(value) group by (i.value->>'work_date')::date
  ), candidates as (
    select p.item, p.signatures
    from targets t cross join lateral imprelio_private.attendance_proposals(
      org, t.work_day, t.work_day, t.person_id, local_now) p
  )
  select coalesce(jsonb_object_agg(c.item->>'id', jsonb_build_object('item', c.item, 'signatures', c.signatures)), '{}'::jsonb)
  into saved from candidates c
  where (c.item->>'id') in (select i.value->>'id' from jsonb_array_elements(items) i(value));

  for request_item in select value from jsonb_array_elements(items) loop
    target := request_item->>'id';
    day := (request_item->>'work_date')::date;
    person := (request_item->>'person_id')::uuid;
    replacement := nullif(request_item->'replacement', 'null'::jsonb);
    if target is null or target !~ '^[0-9a-f]{32}$' or target = any(unique_ids) or day is null or person is null
      or (replacement is not null and (decision = 'dismiss' or jsonb_typeof(replacement) <> 'object')) then
      raise exception 'Fascia selezionata non valida.' using errcode = '22023';
    end if;
    unique_ids := array_append(unique_ids, target);
    select * into previous from imprelio_private.attendance_reviews r
      where r.organization_id = org and r.proposal_id = target;
    if found then
      if previous.decision <> decision or previous.replacement is distinct from replacement
        or previous.person_id <> person or previous.work_date <> day then
        raise exception 'Fascia già verificata. Aggiorna il calendario.' using errcode = 'PT409';
      end if;
      if previous.attendance_id is not null then
        entries := entries || coalesce((select jsonb_agg(to_jsonb(a) - 'organization_id')
          from public.attendance_entries a where a.organization_id = org and a.id = previous.attendance_id), '[]'::jsonb);
      end if;
      continue;
    end if;
    proposal := saved->target->'item';
    if proposal is null or proposal->>'person_id' <> person::text or proposal->>'work_date' <> day::text
      or proposal->>'status' not in ('pending', 'conflict') then
      raise exception 'Le fasce selezionate sono cambiate. Aggiorna il calendario.' using errcode = 'PT409';
    end if;
    if decision = 'confirm' and proposal->>'status' = 'conflict' and replacement is null then
      raise exception 'Risolvi il conflitto prima di confermare.' using errcode = 'PT409';
    end if;
    select array_agg(x.value) into source_signatures from jsonb_array_elements_text(saved->target->'signatures') x(value);
    site := coalesce((replacement->>'site_id')::uuid, (proposal->>'site_id')::uuid);
    starts := coalesce(replacement->>'start_time', proposal->>'start_time');
    ends := coalesce(replacement->>'end_time', proposal->>'end_time');
    if decision = 'confirm' then
      if day + ends::time > local_now then
        raise exception 'La fascia deve essere terminata.' using errcode = 'PT409';
      end if;
      with entry as (
        select public.imprelio_attendance_write(org, jsonb_build_object(
          'action', 'save', 'id', gen_random_uuid(), 'person_id', person, 'work_date', day,
          'kind', 'work', 'start_time', starts, 'end_time', ends, 'workplace', 'site', 'site_id', site)) - 'organization_id' as value
      ) select entries || entry.value into entries from entry;
    end if;
    insert into imprelio_private.attendance_reviews
      (organization_id, proposal_id, person_id, work_date, site_id, decision, replacement, sources, attendance_id, reviewed_by)
    values (org, target, person, day, site, decision, replacement,
      jsonb_build_object('refs', proposal->'sources', 'signatures', source_signatures, 'proposal', proposal),
      case when decision = 'confirm' then (entries->-1->>'id')::uuid end, auth.uid());
  end loop;
  return entries;
exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
  raise exception 'Data, orario o identificativo non valido.' using errcode = '22023';
end;
$$;

revoke all on function imprelio_private.record_attendance_change(),
  imprelio_private.attendance_hhmm(integer),
  imprelio_private.attendance_sources(uuid,date,date,uuid),
  imprelio_private.attendance_proposals(uuid,date,date,uuid,timestamp)
  from public, anon, authenticated;
revoke all on function public.imprelio_attendance_proposals(uuid,date,date,uuid,uuid,date,text),
  public.imprelio_review_attendance_proposals(uuid,text,jsonb) from public, anon, authenticated;
grant execute on function public.imprelio_attendance_proposals(uuid,date,date,uuid,uuid,date,text),
  public.imprelio_review_attendance_proposals(uuid,text,jsonb) to authenticated;
