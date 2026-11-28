-- PostgREST computed field. Existing rows and previous versions of the save RPC keep their format.
create function public.imprelio_has_sidebar_logo(public.organization_branding)
returns boolean language sql immutable security invoker set search_path = '' as $$
  select ($1).sidebar_logo is not null
$$;
revoke all on function public.imprelio_has_sidebar_logo(public.organization_branding) from public, anon;
grant execute on function public.imprelio_has_sidebar_logo(public.organization_branding) to authenticated;
