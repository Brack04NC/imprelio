-- The offline reader sees the same editions as the regional search for this company.
create function public.imprelio_offline_regional_revision(org uuid)
returns text language plpgsql stable security definer set search_path = '' as $$
begin
  if not imprelio_private.has_access(org) then
    raise exception 'Accesso negato' using errcode = '42501';
  end if;
  if not imprelio_private.regional_pricing_enabled(org) then
    return 'disabled';
  end if;
  return (
    select pg_catalog.md5(coalesce(string_agg(c.id::text || ':' || c.sha256 || ':' || c.published_at::text, ',' order by c.id), ''))
    from imprelio_private.published_regional_catalogs as c
    where c.organization_id = org or c.organization_id is null
  );
end;
$$;

create function public.imprelio_offline_regional_catalogs(org uuid, after_id uuid default null)
returns table (id uuid, region_code text, edition text, title text, decision text, valid_from date, valid_to date)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not imprelio_private.has_access(org) then
    raise exception 'Accesso negato' using errcode = '42501';
  end if;
  if not imprelio_private.regional_pricing_enabled(org) then return; end if;
  return query
    select c.id, c.region_code, c.edition, c.title, c.decision, c.valid_from, c.valid_to
    from imprelio_private.published_regional_catalogs as c
    where (c.organization_id = org or c.organization_id is null) and (after_id is null or c.id > after_id)
    order by c.id limit 100;
end;
$$;

create function public.imprelio_offline_regional_entries(org uuid, after_id uuid default null)
returns table (id uuid, catalog_id uuid, code text, description text, unit text, price_cents bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not imprelio_private.has_access(org) then
    raise exception 'Accesso negato' using errcode = '42501';
  end if;
  if not imprelio_private.regional_pricing_enabled(org) then return; end if;
  return query
    select e.id, e.catalog_id, e.code, e.description, e.unit, e.price_cents
    from imprelio_private.regional_catalog_entries as e
    join imprelio_private.published_regional_catalogs as c on c.id = e.catalog_id
    where (c.organization_id = org or c.organization_id is null) and (after_id is null or e.id > after_id)
    order by e.id limit 50;
end;
$$;

revoke all on function public.imprelio_offline_regional_revision(uuid),
  public.imprelio_offline_regional_catalogs(uuid,uuid), public.imprelio_offline_regional_entries(uuid,uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.imprelio_offline_regional_revision(uuid),
  public.imprelio_offline_regional_catalogs(uuid,uuid), public.imprelio_offline_regional_entries(uuid,uuid) to authenticated;
