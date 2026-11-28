-- Eight rows per day cover both widget sizes and day selection. Counts include all events.
create function public.imprelio_dashboard_calendar(org uuid, start_day date, selected uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with ranked as (
    select i.id, i.site_id, i.kind, i.zone, i.due_date, i.time, i.status,
      jsonb_build_object('id',s.id,'name',s.name,'city',s.city) as site,
      row_number() over (partition by i.due_date order by i.time nulls last, i.id) as ord,
      count(*) over (partition by i.due_date) as day_count
    from public.interventions i
    join public.sites s on s.id = i.site_id and s.organization_id = org
    where i.organization_id = org and i.due_date between start_day and start_day + 6
      and (selected is null or i.id = selected)
  ), preview as (select * from ranked where ord <= 8)
  select jsonb_build_object(
    'calendar',coalesce(jsonb_agg(to_jsonb(p)-'ord'-'day_count' order by due_date,ord), '[]'),
    'dayCounts',coalesce(jsonb_object_agg(due_date::text,day_count) filter(where ord=1),'{}'))
  from preview p
$$;
revoke all on function public.imprelio_dashboard_calendar(uuid,date,uuid) from public, anon;
grant execute on function public.imprelio_dashboard_calendar(uuid,date,uuid) to authenticated;


-- Return the preview, visible site labels and complete balances in one authorized statement.
create function public.imprelio_dashboard_operations(org uuid, widget_kind text, selected uuid, row_limit integer)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with visible as materialized (
    select r.id,r.kind,r.title,r.status,r.site_id,r.record_date,r.archived,r.updated_at,
      coalesce((select jsonb_object_agg(k,v) from jsonb_each(r.fields) f(k,v) where k in
        ('category','code','location','unit','stock_min','plate','serial_number','maintenance_from','maintenance_to',
         'revision','role','qualification','team_type')), '{}') as fields, '[]'::jsonb as lines
    from public.operation_records r
    where r.organization_id = org and not r.archived and (selected is null or r.id = selected)
      and r.kind = any(case widget_kind
        when 'warehouse' then array['article'] when 'fleet' then array['article'] when 'estimates' then array['estimate']
        when 'personnel' then array['employee','worker','crew'] when 'documents' then array['invoice','order','ddt'] else array[]::text[] end)
      and (widget_kind <> 'fleet' or r.fields->>'category' = 'vehicles')
    order by r.updated_at desc,r.title collate imprelio_private.operation_title_it,r.id
    limit greatest(1,least(row_limit,8))
  )
  select jsonb_build_object('records',coalesce((select jsonb_agg(to_jsonb(v) order by v.updated_at desc,
    v.title collate imprelio_private.operation_title_it,v.id) from visible v),'[]'),
    'sites',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,'city',s.city,'client_id',s.client_id,'client',''))
      from public.sites s where s.organization_id = org and s.id in (select v.site_id from visible v)),'[]'),
    'balances',case when widget_kind = 'warehouse' then coalesce((select jsonb_object_agg(article_id,millis)
      from public.imprelio_stock_millis(org,array(select v.id from visible v))), '{}') else '{}'::jsonb end)
$$;
revoke all on function public.imprelio_dashboard_operations(uuid,text,uuid,integer) from public, anon;
grant execute on function public.imprelio_dashboard_operations(uuid,text,uuid,integer) to authenticated;
