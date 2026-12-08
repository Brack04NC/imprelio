create index scaffold_open_rental_deadlines
  on public.site_scaffold_records (organization_id, rental_end_on, id)
  where rental_end_on is not null and dismantled_on is null and removed_at is null;

alter table public.notification_history
  drop constraint notification_history_item_check,
  add constraint notification_history_item_check check (
    jsonb_typeof(item) = 'object'
    and item ?& array['id','category','priority','title','detail','status','date','href','actionLabel']
    and item - array['id','category','priority','title','detail','status','date','href','actionLabel'] = '{}'::jsonb
    and jsonb_typeof(item->'id') = 'string' and length(item->>'id') between 1 and 180
    and jsonb_typeof(item->'category') = 'string'
    and jsonb_typeof(item->'priority') = 'string' and item->>'priority' in ('urgent','soon','info')
    and jsonb_typeof(item->'title') = 'string' and length(item->>'title') between 1 and 300
    and jsonb_typeof(item->'detail') = 'string' and length(item->>'detail') <= 350
    and jsonb_typeof(item->'status') = 'string' and length(item->>'status') between 1 and 80
    and jsonb_typeof(item->'actionLabel') = 'string' and length(item->>'actionLabel') between 1 and 100
    and (item->'date' = 'null'::jsonb or (
      jsonb_typeof(item->'date') = 'string'
      and item->>'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and (item->>'date')::date >= '0001-01-01'::date
    ))
    and jsonb_typeof(item->'href') = 'string' and length(item->>'href') <= 300
    and case when item->>'category' = 'scaffolds' then
      item->>'href' ~ '^/cantieri/[0-9a-f-]{36}[?]ponteggio=[0-9a-f-]{36}#registro-ponteggi$'
    else
      item->>'category' in ('agenda','deadlines','estimates','workers','vehicles')
      and item->>'href' ~ '^/(agenda|gestione/(amministrazione|computi-metrici|preventivi-computo|magazzino|operai/[0-9a-f-]{36}/scadenze))([?][a-zA-Z0-9_=&%-]+)?(#archivio-pdf)?$'
    end
  );

-- Recheck access to the actual cantiere every time history is read or written.
-- An older deadline remains in history after an extension or a dismantling.
create or replace function imprelio_private.can_read_notification(org uuid, item jsonb)
returns boolean language sql stable security definer set search_path = '' as $$
  select case when item->>'category' = 'scaffolds' then
    exists (
      select from public.site_scaffold_records r
      where r.organization_id = org and r.id = case
        when item->>'id' ~ '^scaffold-rental:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
          then split_part(item->>'id', ':', 2)::uuid end
        and item->>'href' = '/cantieri/' || r.site_id || '?ponteggio=' || r.id || '#registro-ponteggi'
        and imprelio_private.can_plan_site(org, r.site_id)
        and not imprelio_private.is_trashed(org, 'site', r.site_id)
    )
  else imprelio_private.has_access(org) or case item->>'category'
    when 'workers' then imprelio_private.can_read_attendance(org)
    when 'vehicles' then imprelio_private.can_use_stock(org)
    when 'deadlines' then imprelio_private.can_use_accounts(org)
    when 'estimates' then imprelio_private.can_use_accounts(org)
    when 'agenda' then case
      when item->>'id' ~ '^agenda-incomplete-site:[0-9a-f-]{36}$' and pg_input_is_valid(split_part(item->>'id', ':', 2), 'uuid')
        then imprelio_private.can_plan_site(org, split_part(item->>'id', ':', 2)::uuid)
      when item->>'id' ~ '^agenda(-incomplete)?:[0-9a-f-]{36}$' and pg_input_is_valid(split_part(item->>'id', ':', 2), 'uuid')
        then imprelio_private.can_use_trash(org, 'intervention', split_part(item->>'id', ':', 2)::uuid)
      else false
    end
    else false
  end end is true
$$;
