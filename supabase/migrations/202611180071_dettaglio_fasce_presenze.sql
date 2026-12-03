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

-- A narrowed correction keeps the original breakpoints. A deliberate extension
-- describes a new actual working period, so it is recorded as a single slot.
create function imprelio_private.attendance_confirmation_periods(proposal jsonb, proposed_start time, proposed_end time)
returns table (starts time, ends time) language sql immutable set search_path = '' as $$
  with slices as (
    select greatest(slot.start_time, proposed_start) as starts, least(slot.end_time, proposed_end) as ends
    from jsonb_to_recordset(coalesce(proposal->'periods', '[]'::jsonb)) slot(start_time time, end_time time)
    where proposed_start >= (proposal->>'start_time')::time and proposed_end <= (proposal->>'end_time')::time
      and slot.start_time < proposed_end and slot.end_time > proposed_start
  )
  select starts, ends from slices
  union all select proposed_start, proposed_end where not exists (select from slices)
  order by starts, ends
$$;

revoke all on function imprelio_private.attendance_confirmation_periods(jsonb,time,time) from public, anon, authenticated;

create or replace function public.imprelio_review_attendance_proposals(org uuid, decision text, items jsonb)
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
  confirmed_entries jsonb;
  entry jsonb;
  slot record;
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
        if previous.sources ? 'confirmed_entries' then
          select jsonb_agg(to_jsonb(a) - 'organization_id' order by expected.position) into confirmed_entries
          from jsonb_array_elements(previous.sources->'confirmed_entries') with ordinality expected(value, position)
          join public.attendance_entries a on a.organization_id = org and a.id = (expected.value->>'id')::uuid;
          if confirmed_entries is distinct from previous.sources->'confirmed_entries' then
            raise exception 'Le presenze confermate sono cambiate. Aggiorna il calendario.' using errcode = 'PT409';
          end if;
        else
          select jsonb_agg(to_jsonb(a) - 'organization_id') into confirmed_entries
          from public.attendance_entries a where a.organization_id = org and a.id = previous.attendance_id;
          if confirmed_entries is null then
            raise exception 'La presenza già confermata è stata rimossa. Aggiorna il calendario.' using errcode = 'PT409';
          end if;
        end if;
        entries := entries || confirmed_entries;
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
    confirmed_entries := '[]'::jsonb;
    if decision = 'confirm' then
      if starts is null or ends is null or starts !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
        or ends !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or starts >= ends then
        raise exception 'Inserisci un orario di inizio e di fine valido.' using errcode = '22023';
      end if;
      if day + ends::time > local_now then
        raise exception 'La fascia deve essere terminata.' using errcode = 'PT409';
      end if;
      for slot in select * from imprelio_private.attendance_confirmation_periods(proposal, starts::time, ends::time)
      loop
        entry := public.imprelio_attendance_write(org, jsonb_build_object(
          'action', 'save', 'id', gen_random_uuid(), 'person_id', person, 'work_date', day,
          'kind', 'work', 'start_time', to_char(slot.starts, 'HH24:MI'), 'end_time', to_char(slot.ends, 'HH24:MI'),
          'workplace', 'site', 'site_id', site)) - 'organization_id';
        confirmed_entries := confirmed_entries || jsonb_build_array(entry);
      end loop;
      entries := entries || confirmed_entries;
    end if;
    insert into imprelio_private.attendance_reviews
      (organization_id, proposal_id, person_id, work_date, site_id, decision, replacement, sources, attendance_id, reviewed_by)
    values (org, target, person, day, site, decision, replacement,
      jsonb_build_object('refs', proposal->'sources', 'signatures', source_signatures, 'proposal', proposal,
        'confirmed_entries', confirmed_entries),
      case when decision = 'confirm' then (confirmed_entries->0->>'id')::uuid end, auth.uid());
  end loop;
  return entries;
exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
  raise exception 'Data, orario o identificativo non valido.' using errcode = '22023';
end;
$$;
