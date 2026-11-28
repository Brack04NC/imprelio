-- A catalogue page keeps its edition, revision and authorization together.
create index regional_catalog_entry_offline_page on imprelio_private.regional_catalog_entries(catalog_id, id);

create function public.imprelio_offline_regional_manifest(org uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not imprelio_private.has_access(org) then raise exception 'Accesso negato' using errcode = '42501'; end if;
  if not imprelio_private.regional_pricing_enabled(org) then return null; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'version',
    md5(c.sha256 || ':' || extract(epoch from c.published_at)::text)) order by c.id), '[]'::jsonb)
    from imprelio_private.published_regional_catalogs c where c.organization_id = org or c.organization_id is null);
end;
$$;

create function public.imprelio_offline_regional_block(org uuid, edition_id uuid, edition_version text, after_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare payload jsonb;
begin
  if not imprelio_private.has_access(org) or not imprelio_private.regional_pricing_enabled(org) or not exists (
    select from imprelio_private.published_regional_catalogs c where c.id = edition_id
      and (c.organization_id = org or c.organization_id is null)
      and md5(c.sha256 || ':' || extract(epoch from c.published_at)::text) = edition_version
  ) then raise exception 'Edizione non disponibile' using errcode = '42501'; end if;

  with candidates as materialized (
    select e.id, jsonb_build_object('id', e.id, 'catalog_id', e.catalog_id, 'title', e.code,
      'code', e.code, 'description', e.description, 'unit', e.unit, 'price_cents', e.price_cents) as item
    from imprelio_private.regional_catalog_entries e
    where e.catalog_id = edition_id and (after_id is null or e.id > after_id) order by e.id limit 801
  ), sized as (
    select id, item, sum(octet_length(item::text) + 1) over(order by id) as bytes,
      row_number() over(order by id) as n from candidates
  ), page as (
    select id, item from sized where n <= 800 and bytes <= 523000
  )
  select jsonb_build_object('rows',coalesce(jsonb_agg(item order by id),'[]'::jsonb),
    'nextCursor', case when (select count(*) from candidates) > count(*)
      then (select id from page order by id desc limit 1) end)
    into payload from page;
  return payload;
end;
$$;

revoke all on function public.imprelio_offline_regional_manifest(uuid),
  public.imprelio_offline_regional_block(uuid,uuid,text,uuid) from public, anon, authenticated, service_role;
grant execute on function public.imprelio_offline_regional_manifest(uuid),
  public.imprelio_offline_regional_block(uuid,uuid,text,uuid) to authenticated;
