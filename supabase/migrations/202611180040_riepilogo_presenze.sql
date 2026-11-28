create function public.imprelio_attendance_month_counts(org uuid, date_from date, date_to date)
returns table(work_date date, work integer, absent integer)
language sql stable security invoker set search_path = '' as $$
  select e.work_date, count(*) filter (where e.kind = 'work')::integer,
    count(*) filter (where e.kind <> 'work')::integer
  from public.attendance_entries e
  where e.organization_id = org and e.work_date between date_from and date_to
  group by e.work_date order by e.work_date
$$;
revoke all on function public.imprelio_attendance_month_counts(uuid,date,date) from public, anon;
grant execute on function public.imprelio_attendance_month_counts(uuid,date,date) to authenticated;
