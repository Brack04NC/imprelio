alter table imprelio_private.attendance_changes
  add column reason text,
  add column reopened_reviews jsonb not null default '[]'::jsonb;

create index attendance_changes_reopened_day on imprelio_private.attendance_changes
  (organization_id, id desc)
  where reopened_reviews <> '[]'::jsonb;

-- Keep the earlier confirmation in the same private audit trail as the removal.
-- The primary entry also identifies confirmations created before grouped slots.
create function imprelio_private.attendance_review_contains(target uuid, first_entry uuid, details jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(target = first_entry, false) or coalesce(
    (details->'confirmed_entries') @> jsonb_build_array(jsonb_build_object('id', target)), false)
$$;
revoke all on function imprelio_private.attendance_review_contains(uuid,uuid,jsonb) from public, anon, authenticated;

-- Reopen slots deleted before this migration when a prior removal is in the audit trail.
with missing as materialized (
  select r.organization_id, r.proposal_id, h.id as change_id, to_jsonb(r) as review
  from imprelio_private.attendance_reviews r
  cross join lateral (
    with entry_ids as (
      select r.attendance_id as id
      union select (item.value->>'id')::uuid
        from jsonb_array_elements(coalesce(r.sources->'confirmed_entries', '[]'::jsonb)) item(value)
    )
    select c.id from imprelio_private.attendance_changes c
    join entry_ids e on e.id = c.attendance_id
    where c.organization_id = r.organization_id and c.current_entry is null and c.previous_entry is not null
      and not exists (select from public.attendance_entries e
        where e.organization_id = c.organization_id and e.id = c.attendance_id)
    order by c.id desc limit 1
  ) h
  where r.decision = 'confirm' and r.attendance_id is not null
), grouped as (
  select change_id, jsonb_agg(review order by proposal_id) as reviews from missing group by change_id
), logged as (
  update imprelio_private.attendance_changes c set reopened_reviews = grouped.reviews
  from grouped where c.id = grouped.change_id returning c.id
)
delete from imprelio_private.attendance_reviews r using missing, logged
where logged.id = missing.change_id and (r.organization_id, r.proposal_id) = (missing.organization_id, missing.proposal_id);

create or replace function imprelio_private.imprelio_attendance_write(org uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  operation text := payload->>'action';
  target uuid;
  person uuid;
  attendance_day date;
  entry_kind text := payload->>'kind';
  start_text text := payload->>'start_time';
  end_text text := payload->>'end_time';
  begins_at time;
  ends_at time;
  place text := payload->>'workplace';
  site uuid;
  saved jsonb;
begin
  if not imprelio_private.can_manage_attendance(org) then
    raise exception 'Accesso negato' using errcode = '42501';
  end if;

  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > 2048
    or coalesce(operation, '') not in ('save', 'remove')
    or jsonb_typeof(payload->'id') is distinct from 'string' then
    raise exception 'Dati della presenza non validi' using errcode = '22023';
  end if;
  target := (payload->>'id')::uuid;

  -- Coordinate overlap checks and staff archives with the operation records writer.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('imprelio:operations:' || org::text, 0));

  if exists (
    select 1 from public.attendance_entries as entry
    join public.operation_records as staff on staff.organization_id = entry.organization_id and staff.id = entry.person_id
    where entry.organization_id = org and entry.id = target
      and (staff.kind not in ('employee', 'worker')
        or imprelio_private.is_trashed(org, 'operation', staff.id)
        or (staff.archived and operation = 'save'
          and entry.person_id is distinct from (payload->>'person_id')::uuid))
  ) then
    raise exception 'Persona non disponibile' using errcode = 'P0002';
  end if;

  if operation = 'remove' then
    delete from public.attendance_entries where organization_id = org and id = target;
    return null;
  end if;

  if jsonb_typeof(payload->'person_id') is distinct from 'string'
    or jsonb_typeof(payload->'work_date') is distinct from 'string'
    or (payload->>'work_date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or coalesce(entry_kind, '') not in ('work', 'vacation', 'leave', 'sick', 'rest', 'other')
    or coalesce(jsonb_typeof(payload->'workplace'), 'null') not in ('null', 'string')
    or coalesce(jsonb_typeof(payload->'site_id'), 'null') not in ('null', 'string') then
    raise exception 'Dati della presenza non validi' using errcode = '22023';
  end if;
  person := (payload->>'person_id')::uuid;
  attendance_day := (payload->>'work_date')::date;
  site := (payload->>'site_id')::uuid;

  if coalesce(jsonb_typeof(payload->'start_time'), 'null') not in ('null', 'string')
    or coalesce(jsonb_typeof(payload->'end_time'), 'null') not in ('null', 'string')
    or (start_text is null) <> (end_text is null)
    or start_text !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    or end_text !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
    raise exception 'Inserisci un orario di inizio e uno di fine validi' using errcode = '22023';
  end if;
  begins_at := start_text::time;
  ends_at := end_text::time;
  if begins_at >= ends_at then
    raise exception 'L’orario di fine deve essere successivo all’inizio' using errcode = '22023';
  end if;

  if entry_kind = 'work' then
    if begins_at is null or coalesce(place, '') not in ('site', 'warehouse', 'office')
      or ((place = 'site') <> (site is not null)) then
      raise exception 'Indica l’orario e il luogo di lavoro' using errcode = '22023';
    end if;
  elsif place is not null or site is not null then
    raise exception 'Il luogo di lavoro si applica alle presenze lavorate' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.operation_records staff
    where staff.organization_id = org and staff.id = person and staff.kind in ('employee', 'worker')
      and not imprelio_private.is_trashed(org, 'operation', staff.id)
      -- While archived, the record version is the timestamp of that archive action.
      and (not staff.archived
        or attendance_day + coalesce(ends_at, time '24:00') <= staff.updated_at at time zone 'Europe/Rome')
  ) then
    raise exception 'Persona non disponibile' using errcode = 'P0002';
  end if;
  if site is not null and not exists (
    select 1 from public.sites where organization_id = org and id = site
  ) then
    raise exception 'Cantiere non disponibile' using errcode = 'P0002';
  end if;

  insert into public.attendance_entries as entry (id, organization_id, person_id, work_date, kind, start_time, end_time, workplace, site_id)
  values (target, org, person, attendance_day, entry_kind, begins_at, ends_at, place, site)
  on conflict (organization_id, id) do update
    set person_id = excluded.person_id, work_date = excluded.work_date, kind = excluded.kind,
      start_time = excluded.start_time, end_time = excluded.end_time, workplace = excluded.workplace,
      site_id = excluded.site_id, updated_at = greatest(clock_timestamp(), entry.updated_at + interval '1 microsecond')
    where (entry.person_id, entry.work_date, entry.kind, entry.start_time, entry.end_time, entry.workplace, entry.site_id)
      is distinct from (excluded.person_id, excluded.work_date, excluded.kind, excluded.start_time,
        excluded.end_time, excluded.workplace, excluded.site_id)
  returning to_jsonb(entry) into saved;
  if not found then
    select to_jsonb(entry) into saved
    from public.attendance_entries as entry where entry.organization_id = org and entry.id = target;
  end if;
  return saved;
exception
  when exclusion_violation then
    raise exception 'La registrazione si sovrappone a una presenza o assenza di questa persona' using errcode = '23P01';
  when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
    raise exception 'Dati della presenza non validi' using errcode = '22023';
end;
$$;

create or replace function public.imprelio_attendance_write(org uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  operation text := payload->>'action';
  target uuid;
  previous public.attendance_entries%rowtype;
  corrected public.attendance_entries%rowtype;
  correction text := nullif(btrim(payload->>'correction_reason'), '');
  saved jsonb;
  change_id bigint;
  reopened jsonb;
begin
  if not imprelio_private.can_manage_attendance(org) then
    raise exception 'Rettifica riservata alla gestione del personale.' using errcode = '42501';
  end if;
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > 4096
    or coalesce(jsonb_typeof(payload->'correction_reason'),'null') not in ('string', 'null')
    or (correction is not null and char_length(correction) not between 3 and 300)
    or coalesce(jsonb_typeof(payload->'expected_updated_at'),'null') not in ('string', 'null') then
    raise exception 'Dati della rettifica non validi.' using errcode = '22023';
  end if;
  target := (payload->>'id')::uuid;
  perform imprelio_private.lock_live_records(org);
  select * into previous from public.attendance_entries e where e.organization_id = org and e.id = target;
  if payload ? 'expected_updated_at' and (previous.id is not null or operation = 'save')
    and previous.updated_at is distinct from (payload->>'expected_updated_at')::timestamptz then
    raise exception 'La registrazione è cambiata. Aggiorna il calendario.' using errcode = 'PT409';
  end if;
  if previous.id is not null and payload->'acknowledged_medical_change' is distinct from 'true'::jsonb
    and (previous.kind = 'sick' or (operation = 'save' and payload->>'kind' = 'sick')) then
    raise exception 'Conferma espressamente la rettifica della malattia.' using errcode = 'PT422';
  end if;

  saved := imprelio_private.imprelio_attendance_write(org,
    payload - array['acknowledged_medical_change', 'correction_reason', 'expected_updated_at']);
  if previous.id is null or saved is not distinct from to_jsonb(previous) then return saved; end if;

  select c.id into strict change_id from imprelio_private.attendance_changes c
    where c.organization_id = org and c.attendance_id = target order by c.id desc limit 1;
  if previous.kind = 'work' then
    corrected := jsonb_populate_record(null::public.attendance_entries, saved);
  end if;
  -- Reconsider the proposal when its official coverage was lost. The
  -- proposal calculation still subtracts the official slots left in place.
  if previous.kind = 'work' and (operation = 'remove'
    or (previous.person_id, previous.work_date, previous.kind, previous.workplace, previous.site_id)
      is distinct from (corrected.person_id, corrected.work_date, corrected.kind, corrected.workplace, corrected.site_id)
    or previous.start_time < corrected.start_time or previous.end_time > corrected.end_time) then
    with withdrawn as (
      delete from imprelio_private.attendance_reviews r
      where r.organization_id = org and r.decision = 'confirm' and imprelio_private.attendance_review_contains(target, r.attendance_id, r.sources)
      returning to_jsonb(r) as reviewed
    )
    select jsonb_agg(reviewed) into reopened from withdrawn;
  end if;
  update imprelio_private.attendance_changes set reason = coalesce(correction, case
      when reopened is not null and operation = 'remove' then 'Rimozione di una presenza confermata'
      when reopened is not null then 'Rettifica di una presenza confermata' end),
    reopened_reviews = coalesce(reopened, '[]'::jsonb) where id = change_id;
  return saved;
exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
  raise exception 'Data o identificativo della registrazione non valido.' using errcode = '22023';
end;
$$;

create or replace function imprelio_private.attendance_sources(org uuid, first_day date, last_day date,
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
      when person.id is null or imprelio_private.is_trashed(org, 'operation', person.id) then 'unavailable_person'
      when s.begins is null or s.finishes is null or s.finishes <= s.begins then 'missing_hours'
      when person.archived and s.work_date + s.finishes > (person.updated_at at time zone 'Europe/Rome')
        then 'unavailable_person'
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

create or replace function imprelio_private.attendance_proposals(org uuid, first_day date, last_day date,
  only_person uuid, local_now timestamp)
returns table (item jsonb, signatures text[])
language sql stable set search_path = '' as $$
  with sources as materialized (
    select * from imprelio_private.attendance_sources(org, first_day, last_day, only_person)
  ), official as materialized (
    select a.person_id, a.work_date, a.kind, a.site_id,
      coalesce((extract(epoch from a.start_time) / 60)::integer, 0) as starts,
      coalesce((extract(epoch from a.end_time) / 60)::integer, 1440) as ends
    from public.attendance_entries a where a.organization_id = org
      and a.work_date between first_day and last_day
      and (only_person is null or a.person_id = only_person)
  ), recorded_absences as (
    select a.person_id, a.work_date, range_agg(tsrange(
      a.work_date + make_interval(mins => a.starts), a.work_date + make_interval(mins => a.ends), '[)')) as spans
    from official a where a.kind <> 'work'
    group by a.person_id, a.work_date
  ), timed as materialized (
    -- Attendance uses the actual working pieces. An accepted omission still applies after
    -- an operator later adjusts or removes the absence in the personnel register.
    select s.person_id, s.work_date, s.site_id, s.source, s.signature,
      (extract(epoch from (lower(piece.span) - s.work_date::timestamp)) / 60)::integer as starts,
      (extract(epoch from (upper(piece.span) - s.work_date::timestamp)) / 60)::integer as ends
    from sources s
    left join recorded_absences a using (person_id, work_date)
    cross join lateral unnest(
      case when s.issue is null then tsmultirange(tsrange(
        s.work_date + make_interval(mins => s.starts), s.work_date + make_interval(mins => s.ends), '[)'))
        - coalesce(a.spans, '{}'::tsmultirange)
        - coalesce(imprelio_private.schedule_exclusion_windows(org, s.source->>'kind',
          (s.source->>'id')::uuid, s.work_date, s.person_id), '{}'::tsmultirange)
      else '{}'::tsmultirange end
    ) piece(span)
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
  ), slot_sources as (
    select x.person_id, x.work_date, t.site_id, x.starts, x.ends, t.ends as source_end, t.source, t.signature,
      min(t.site_id::text) filter (where t.source->>'kind' = 'intervention') over slot as first_intervention_site,
      max(t.site_id::text) filter (where t.source->>'kind' = 'intervention') over slot as last_intervention_site
    from segments x
    join timed t on (t.person_id, t.work_date) = (x.person_id, x.work_date)
      and t.starts <= x.starts and t.ends >= x.ends
    window slot as (partition by x.person_id, x.work_date, x.starts, x.ends)
  ), contributions as materialized (
    select x.person_id, x.work_date, x.site_id, x.starts, x.ends, x.source_end, x.source, x.signature
    from slot_sources x
    -- Give the intervention priority only in shared minutes. Compare with all intervention sources
    -- before excluding reviewed entries, so confirming a shift cannot restore lower-priority hours.
    where (x.source->>'kind' = 'intervention' or x.first_intervention_site is null
      or (x.first_intervention_site = x.site_id::text and x.last_intervention_site = x.site_id::text))
      and not exists (select 1 from imprelio_private.attendance_reviews r
      where r.organization_id = org and r.person_id = x.person_id and r.work_date = x.work_date
        and (r.sources->'proposal'->>'site_id')::uuid = x.site_id
        and (extract(epoch from (r.sources->'proposal'->>'start_time')::time) / 60)::integer <= x.starts
        and (extract(epoch from (r.sources->'proposal'->>'end_time')::time) / 60)::integer >= x.ends
        and (r.sources->'signatures') ? x.signature)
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
        when x.conflicts then 'multiple_sites' end as reason,
      jsonb_agg(distinct jsonb_build_object('ref', x.source, 'signature', x.signature)) as refs
    from with_competition x
    left join lateral (
      select a.kind, a.site_id from public.attendance_entries a
      where a.organization_id = org and a.person_id = x.person_id and a.work_date = x.work_date and a.kind = 'work'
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
      array_agg(distinct t.value->>'signature' order by t.value->>'signature') as fingerprints,
      array_agg(distinct int4range(c.starts, c.ends, '[)')) as periods
    from islands c cross join lateral jsonb_array_elements(c.refs) t(value)
    group by c.person_id, c.work_date, c.site_id, c.status, c.reason, c.island
    union all
    select s.person_id, s.work_date, s.site_id, s.starts, s.ends, 'incomplete', s.issue,
      jsonb_build_array(s.source), array[s.signature], null::int4range[]
    from sources s where s.issue is not null
  ), reopened as (
    select r.person_id, r.work_date, max(h.id) as revision
    from imprelio_private.attendance_changes h
    cross join lateral jsonb_to_recordset(h.reopened_reviews) r(person_id uuid, work_date date)
    where h.organization_id = org and h.reopened_reviews <> '[]'::jsonb
      and r.work_date between first_day and last_day and (only_person is null or r.person_id = only_person)
    group by r.person_id, r.work_date
  ), identified as (
    select c.*, md5(jsonb_build_array(org, c.person_id, c.work_date, c.site_id, c.starts, c.ends,
      c.fingerprints, c.reason)::text || coalesce(':reopened:' || h.revision::text, '')) as proposal_id
    from candidates c left join reopened h on h.person_id = c.person_id and h.work_date = c.work_date
  ), current_signatures as (
    select t.person_id, t.work_date, jsonb_agg(t.signature) as signatures
    from timed t group by t.person_id, t.work_date
  ), changed as (
    select r.proposal_id, r.person_id, r.work_date, r.site_id, r.sources
    from imprelio_private.attendance_reviews r
    left join current_signatures s on s.person_id = r.person_id and s.work_date = r.work_date
    where r.organization_id = org and r.decision = 'confirm' and r.work_date between first_day and last_day
      and (only_person is null or r.person_id = only_person)
      and (imprelio_private.can_read_attendance(org) or imprelio_private.can_plan_site(org, r.site_id))
      and (exists (select from public.attendance_entries a
        where a.organization_id = org and a.id = r.attendance_id)
        or exists (select from jsonb_array_elements(coalesce(r.sources->'confirmed_entries', '[]'::jsonb)) entry(value)
          join public.attendance_entries a on a.organization_id = org and a.id = (entry.value->>'id')::uuid))
      and not (coalesce(s.signatures, '[]'::jsonb) @> (r.sources->'signatures'))
  )
  select jsonb_build_object('id', p.proposal_id, 'person_id', coalesce(p.person_id::text, ''),
    'work_date', p.work_date, 'site_id', p.site_id, 'start_time', imprelio_private.attendance_hhmm(p.starts),
    'end_time', imprelio_private.attendance_hhmm(p.ends), 'status', p.status, 'reason', p.reason, 'sources', p.refs,
    'periods', coalesce((select jsonb_agg(jsonb_build_object(
      'start_time', imprelio_private.attendance_hhmm(lower(slot.span)),
      'end_time', imprelio_private.attendance_hhmm(upper(slot.span))) order by lower(slot.span))
      from unnest(p.periods) slot(span)), '[]'::jsonb)),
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

-- Changing the selected day can reuse the previously requested monthly totals.
create function public.imprelio_attendance_proposal_page(org uuid, date_from date, date_to date,
  person uuid, site uuid, chosen_day date, after_id text, include_summary boolean)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  result jsonb;
  local_now timestamp := statement_timestamp() at time zone 'Europe/Rome';
  cursor_day date;
  cursor_id text := after_id;
  with_summary boolean := after_id is null and include_summary is distinct from false;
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
      case when not with_summary then coalesce(chosen_day, cursor_day, date_from) else date_from end,
      case when not with_summary then coalesce(chosen_day, date_to) else date_to end, person, local_now) p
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
    from proposals where with_summary group by item->>'work_date'
  )
  select jsonb_build_object('proposals', coalesce(jsonb_agg(item order by position) filter (where position <= 500), '[]'::jsonb),
    'next', case when count(*) > 500 then max(cursor) filter (where position = 500) end,
    'counts', coalesce((select jsonb_object_agg(d.work_day, d.counts) from day_counts d), '{}'::jsonb),
    'confirmedMinutes', case when with_summary then coalesce((select sum(extract(epoch from (a.end_time - a.start_time)) / 60)
      from public.attendance_entries a where a.organization_id = org and a.kind = 'work'
        and a.work_date between date_from and date_to
        and (person is null or a.person_id = person) and (site is null or a.site_id = site)), 0) end)
  into result from page_data;
  return result;
exception when invalid_datetime_format or datetime_field_overflow then
  raise exception 'Data della pagina non valida.' using errcode = '22023';
end;
$$;
revoke all on function public.imprelio_attendance_proposal_page(uuid,date,date,uuid,uuid,date,text,boolean)
  from public, anon, authenticated;
grant execute on function public.imprelio_attendance_proposal_page(uuid,date,date,uuid,uuid,date,text,boolean) to authenticated;

create or replace function public.imprelio_attendance_proposals(org uuid, date_from date, date_to date,
  person uuid default null, site uuid default null, chosen_day date default null, after_id text default null)
returns jsonb language sql stable set search_path = '' as $$
  select public.imprelio_attendance_proposal_page(org, date_from, date_to, person, site, chosen_day, after_id, true)
$$;
