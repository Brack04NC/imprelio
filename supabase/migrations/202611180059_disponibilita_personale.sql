create function imprelio_private.check_staff_availability()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  requested tsmultirange;
  previous tsmultirange;
  absence record;
  details jsonb;
begin
  perform imprelio_private.lock_live_records(new.organization_id);
  select range_agg(imprelio_private.vehicle_booking_window(p.value)) into requested
    from jsonb_array_elements(new.periods) p(value);

  -- Keep unchanged bookings editable when an absence was registered afterwards.
  if tg_op = 'UPDATE' then
    if (new.organization_id, new.site_id, new.assignee_id) = (old.organization_id, old.site_id, old.assignee_id) then
      select range_agg(imprelio_private.vehicle_booking_window(p.value)) into previous
        from jsonb_array_elements(old.periods) p(value);
      requested := requested - coalesce(previous, '{}'::tsmultirange);
    end if;
  end if;
  if isempty(requested) then return new; end if;

  with recipients as (
    select staff.id as person_id, requested as windows
    from public.operation_records staff
    where staff.organization_id = new.organization_id and staff.id = new.assignee_id
      and staff.kind in ('employee', 'worker') and not staff.archived
    union all
    select member.person_id, requested * tsmultirange(tsrange(
      member.start_date::timestamp, (member.end_date + 1)::timestamp, '[)'))
    from public.crew_memberships member
    where member.organization_id = new.organization_id and member.crew_id = new.assignee_id
  )
  select entry.id, entry.person_id, entry.work_date, entry.kind, entry.start_time, entry.end_time, person.title
    into absence
  from recipients recipient
  join public.operation_records person on person.organization_id = new.organization_id and person.id = recipient.person_id
    and not person.archived and not imprelio_private.is_trashed(new.organization_id, 'operation', person.id)
  cross join lateral unnest(recipient.windows) as requested_window(span)
  join public.attendance_entries entry on entry.organization_id = new.organization_id and entry.person_id = recipient.person_id
    and entry.work_date between lower(requested_window.span)::date and upper(requested_window.span)::date
    and entry.kind <> 'work'
    and requested_window.span && tsrange(entry.work_date + coalesce(entry.start_time, time '00:00'),
      entry.work_date + coalesce(entry.end_time, time '24:00'), '[)')
  order by entry.work_date, entry.start_time nulls first, person.title, entry.id
  limit 1;

  if found then
    details := jsonb_build_object('person_name', absence.title, 'work_date', absence.work_date,
      'start_time', to_char(absence.work_date + absence.start_time, 'HH24:MI'),
      'end_time', to_char(absence.work_date + absence.end_time, 'HH24:MI'));
    if imprelio_private.can_manage_attendance(new.organization_id) then
      details := details || jsonb_build_object('absence', jsonb_build_object(
        'entry_id', absence.id, 'person_id', absence.person_id, 'kind', absence.kind));
    end if;
    raise exception 'La persona non è disponibile nelle ore selezionate.' using errcode = 'PZ059', detail = details::text;
  end if;
  return new;
end;
$$;

revoke all on function imprelio_private.check_staff_availability() from public, anon, authenticated;
create trigger staff_availability before insert or update of organization_id, site_id, assignee_id, periods
  on public.site_staff_assignments for each row execute function imprelio_private.check_staff_availability();

create function public.imprelio_programme_availability(org uuid, week_start date, site_filter uuid default null)
returns table (assignment_id uuid, work_date date, absent boolean, parallel boolean)
language sql stable security definer set search_path = '' as $$
  with roster as materialized (
    select assignment.id, assignment.site_id, permitted.value as visible, day.value as work_day,
      case when assignee.kind = 'crew' then member.person_id else assignee.id end as person_id,
      tsrange(day.value + coalesce((slot.value->>'start_time')::time, time '00:00'),
        day.value + coalesce((slot.value->>'end_time')::time, time '24:00'), '[)') as span
    from public.site_staff_assignments assignment
    join public.operation_records assignee on assignee.organization_id = org and assignee.id = assignment.assignee_id
      and not assignee.archived
    cross join lateral (select imprelio_private.can_plan_site(org, assignment.site_id)
      and (site_filter is null or assignment.site_id = site_filter) as value) permitted
    cross join lateral jsonb_array_elements(assignment.periods) slot(value)
    cross join lateral (select week_start + step as value from generate_series(0, 6) step
      where week_start + step between (slot.value->>'start_date')::date and (slot.value->>'end_date')::date) day
    left join lateral imprelio_private.crew_members_on(org, assignment.assignee_id, day.value) member
      on assignee.kind = 'crew'
    where assignment.organization_id = org and imprelio_private.can_plan(org)
      and not imprelio_private.is_trashed(org, 'site', assignment.site_id)
      and not imprelio_private.is_trashed(org, 'operation', assignment.assignee_id)
  ), flags as (
    select r.id, r.work_day,
      exists (select from public.attendance_entries entry
        where entry.organization_id = org and entry.person_id = r.person_id and entry.work_date = r.work_day and entry.kind <> 'work'
          and r.span && tsrange(entry.work_date + coalesce(entry.start_time, time '00:00'),
            entry.work_date + coalesce(entry.end_time, time '24:00'), '[)')) as absent,
      exists (select from roster other
        where other.person_id = r.person_id and other.work_day = r.work_day and other.site_id <> r.site_id and other.span && r.span) as parallel
    from roster r
    join public.operation_records staff on staff.organization_id = org and staff.id = r.person_id and not staff.archived
    where r.visible and not imprelio_private.is_trashed(org, 'operation', r.person_id)
  )
  select id, work_day, bool_or(absent), bool_or(parallel)
  from flags where absent or parallel group by id, work_day
$$;

revoke all on function public.imprelio_programme_availability(uuid, date, uuid) from public, anon, authenticated;
grant execute on function public.imprelio_programme_availability(uuid, date, uuid) to authenticated;
