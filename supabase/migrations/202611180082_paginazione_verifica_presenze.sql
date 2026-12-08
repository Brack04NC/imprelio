create function public.imprelio_attendance_month_review(org uuid, date_from date, date_to date,
  person uuid, site uuid, review_state text, requested_page integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  result jsonb;
  local_now timestamp := statement_timestamp() at time zone 'Europe/Rome';
  page_size constant integer := 50;
begin
  if not (imprelio_private.can_read_attendance(org)
    or (site is not null and imprelio_private.can_plan_site(org, site))) then
    raise exception 'Presenze non accessibili.' using errcode = '42501';
  end if;
  if date_from is null or date_to is null or date_to - date_from not between 0 and 30
    or review_state is null or review_state not in ('all', 'pending', 'issues', 'planned')
    or requested_page is null or requested_page < 1 then
    raise exception 'Periodo o pagina non validi.' using errcode = '22023';
  end if;

  with proposals as materialized (
    select distinct p.item from imprelio_private.attendance_proposals(org, date_from, date_to, person, local_now) p
    where site is null or (p.item->>'site_id')::uuid = site
  ), classified as materialized (
    select item, item->>'status' as status, item->>'reason' as reason,
      extract(epoch from ((item->>'end_time')::time - (item->>'start_time')::time)) / 60 as minutes
    from proposals
  ), summary as (
    select count(*) filter (where review_state = 'all' or review_state = status
      or (review_state = 'issues' and (reason is not null or status in ('conflict', 'incomplete')))) as total,
      coalesce(sum(minutes) filter (where status = 'pending'), 0) as pending_minutes,
      coalesce(sum(minutes) filter (where status = 'planned' and reason is null), 0) as planned_minutes,
      count(*) filter (where status = 'planned' and item->>'work_date' = local_now::date::text) > 0 as has_today_plans
    from classified
  ), pagination as (
    select summary.*, least(requested_page, greatest(1, (summary.total - 1) / page_size + 1)) as page
    from summary
  ), records as (
    select c.item, c.item->>'work_date' as work_day, lower(coalesce(r.title, '')) as person_name,
      c.item->>'person_id' as person_id, c.item->>'start_time' as starts, c.item->>'id' as id
    from classified c
    left join public.operation_records r on r.organization_id = org and r.id = nullif(c.item->>'person_id', '')::uuid
    where review_state = 'all' or review_state = c.status
      or (review_state = 'issues' and (c.reason is not null or c.status in ('conflict', 'incomplete')))
    order by work_day, person_name, person_id, starts nulls first, id
    limit page_size offset ((select page from pagination) - 1) * page_size
  )
  select jsonb_build_object(
    'proposals', coalesce((select jsonb_agg(r.item order by r.work_day, r.person_name, r.person_id, r.starts nulls first, r.id)
      from records r), '[]'::jsonb),
    'counts', '{}'::jsonb, 'next', null,
    'confirmedMinutes', coalesce((select sum(extract(epoch from (a.end_time - a.start_time)) / 60)
      from public.attendance_entries a where a.organization_id = org and a.kind = 'work'
        and a.work_date between date_from and date_to
        and (person is null or a.person_id = person) and (site is null or a.site_id = site)), 0),
    'monthReview', jsonb_build_object('page', p.page, 'total', p.total,
      'pendingMinutes', p.pending_minutes, 'plannedMinutes', p.planned_minutes, 'hasTodayPlans', p.has_today_plans))
  into result from pagination p;
  return result;
end;
$$;
revoke all on function public.imprelio_attendance_month_review(uuid,date,date,uuid,uuid,text,integer)
  from public, anon, authenticated;
grant execute on function public.imprelio_attendance_month_review(uuid,date,date,uuid,uuid,text,integer) to authenticated;
