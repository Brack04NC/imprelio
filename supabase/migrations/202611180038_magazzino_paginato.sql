-- Match the previous browser localeCompare('it') for rows with the same timestamp.
-- Minimal PostgreSQL installations without ICU retain their database ordering.
do $$
begin
  if exists(select from pg_catalog.pg_collation where collprovider = 'i') then
    create collation imprelio_private.operation_title_it (provider = icu, locale = 'it');
  else
    create collation imprelio_private.operation_title_it from pg_catalog."default";
  end if;
end
$$;

-- Stock is tenant-wide even on a site-filtered page. Return integer thousandths as text.
create function public.imprelio_stock_millis(org uuid, articles uuid[])
returns table(article_id uuid, millis text)
language sql stable security invoker set search_path = '' as $$
  select a.id, coalesce(sum(case when m.fields->>'direction' in ('in', 'out')
    and btrim(m.fields->>'quantity') ~ '^[0-9]{1,9}([.,][0-9]{1,3})?$'
    then (case m.fields->>'direction' when 'in' then 1 else -1 end)
      * replace(btrim(m.fields->>'quantity'), ',', '.')::numeric * 1000 end), 0)::numeric(40,0)::text
  from public.operation_records a
  left join public.operation_records m on m.organization_id = org and m.kind = 'movement' and not m.archived
    and m.fields->>'article_id' = a.id::text
  where a.organization_id = org and a.id = any(articles) and a.kind = 'article'
    and a.fields->>'category' is distinct from 'vehicles'
  group by a.id
$$;
revoke all on function public.imprelio_stock_millis(uuid, uuid[]) from public, anon;
grant execute on function public.imprelio_stock_millis(uuid, uuid[]) to authenticated;

create function public.imprelio_warehouse_page(org uuid, item_kind text, fleet boolean, archived_view boolean,
  site_filter uuid, vehicle_filter uuid, selected_id uuid, needle text, state_filter text, page_no integer, today date, article_filter uuid default null)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with linked_vehicle as (
    select id, title, archived from public.operation_records where organization_id = org and id = vehicle_filter
      and kind = 'article' and fields->>'category' = 'vehicles'
  ), linked_article as (
    select id, title from public.operation_records where organization_id = org and id = article_filter and kind = 'article'
      and fields->>'category' is distinct from 'vehicles'
  ), settings as (
    select coalesce(archived_view, (select archived from linked_vehicle), false) as archived
  ), filtered as materialized (
    select r.id, r.updated_at, r.title from public.operation_records r
    where r.organization_id = org and r.kind = item_kind and item_kind in ('article','movement')
      and (not fleet or r.fields->>'category' = 'vehicles')
      and r.archived = (select archived from settings)
      and (site_filter is null or r.site_id = site_filter)
      and (vehicle_filter is null or r.id in (select id from linked_vehicle))
      and (article_filter is null or (r.kind = 'movement' and r.fields->>'article_id' in (select id::text from linked_article)))
      and (state_filter = '' or state_filter = case when r.kind = 'article' and r.fields->>'category' = 'vehicles'
        and r.fields->>'maintenance_from' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and pg_input_is_valid(r.fields->>'maintenance_from','date')
        and r.fields->>'maintenance_to' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and pg_input_is_valid(r.fields->>'maintenance_to','date')
        and today::text between (r.fields->>'maintenance_from') and (r.fields->>'maintenance_to')
        then 'inactive' else r.status end)
      and (btrim(needle) = '' or strpos(lower(r.title), lower(btrim(needle))) > 0
        or exists (select from jsonb_each_text(r.fields) f where strpos(lower(f.value), lower(btrim(needle))) > 0)
        or exists (select from public.sites s where s.organization_id = org and s.id = r.site_id
          and strpos(lower(s.name), lower(btrim(needle))) > 0))
  ), pages as (
    select count(*) as total, least(greatest(1, page_no), greatest(1, (count(*) + 11) / 12)) as current_page from filtered
  ), visible as materialized (
    select f.id, row_number() over (order by (f.id = selected_id) desc nulls last, f.updated_at desc, f.title collate imprelio_private.operation_title_it, f.id) as ord
    from filtered f order by (f.id = selected_id) desc nulls last, f.updated_at desc, f.title collate imprelio_private.operation_title_it, f.id
    limit 12 offset (select (current_page - 1) * 12 from pages)
  ), cards as (
    select r.id,r.kind,r.title,r.status,r.site_id,r.record_date,r.updated_at,r.archived,r.fields-'notes' as fields,
      '[]'::jsonb as lines,v.ord from visible v join public.operation_records r on r.id = v.id and r.organization_id = org
  ), refs as (
    select r.id,r.kind,r.title,r.status,r.site_id,r.record_date,r.updated_at,r.archived,
      jsonb_strip_nulls(jsonb_build_object('category',r.fields->>'category','unit',r.fields->>'unit')) as fields,
      '[]'::jsonb as lines from public.operation_records r where r.organization_id = org and r.kind = 'article'
      and r.id in (select case when c.fields->>'article_id' ~* '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
        then (c.fields->>'article_id')::uuid end from cards c where c.kind = 'movement')
  ), counts as (
    select count(*) filter (where not r.archived) as active, count(*) filter (where r.archived) as archived
    from public.operation_records r where r.organization_id = org and r.kind = item_kind and item_kind in ('article','movement')
      and (not fleet or r.fields->>'category' = 'vehicles')
  )
  select jsonb_build_object('active',counts.active,'archived',counts.archived,'total',pages.total,'page',pages.current_page,
    'archive',(select archived from settings), 'records',coalesce((select jsonb_agg(to_jsonb(c)-'ord' order by ord) from cards c),'[]'),
    'related',coalesce((select jsonb_agg(to_jsonb(r)) from refs r),'[]'),
    'balances',coalesce((select jsonb_object_agg(article_id,millis) from public.imprelio_stock_millis(org,
      array(select id from visible))),'{}'), 'linkedVehicle',(select to_jsonb(l) from linked_vehicle l),
    'linkedArticle',(select to_jsonb(l) from linked_article l),
    'linkedRecord',exists(select from public.operation_records r where r.organization_id = org and r.id = selected_id
      and r.kind = item_kind and not r.archived),
    'hasArticles',exists(select from public.operation_records r where r.organization_id = org and r.kind = 'article'
      and not r.archived and r.fields->>'category' is distinct from 'vehicles'))
  from counts,pages
$$;
revoke all on function public.imprelio_warehouse_page(uuid,text,boolean,boolean,uuid,uuid,uuid,text,text,integer,date,uuid) from public, anon;
grant execute on function public.imprelio_warehouse_page(uuid,text,boolean,boolean,uuid,uuid,uuid,text,text,integer,date,uuid) to authenticated;
