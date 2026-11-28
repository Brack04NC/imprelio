create function public.imprelio_client_page(org uuid, search_term text, requested_page integer, selected_client uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with matches as (
    select c.id, c.name,
      row_number() over (order by regexp_replace(normalize(lower(c.name), NFD), U&'[\0300-\036f]', '', 'g'), lower(c.name), c.id) as position
    from public.clients c where c.organization_id = org and (search_term = '' or exists (
      select from unnest(array[c.name, c.contact_name, c.email, c.phone, c.address]) val
      where strpos(regexp_replace(normalize(lower(val), NFD), U&'[\0300-\036f]', '', 'g'), search_term) > 0
    ))
  ), bounds as (
    select count(*) as total, coalesce(max((position - 1) / 12 + 1) filter (where id = selected_client), 1) as selected_page
    from matches
  ), current_page as (
    select total, least(greatest(1, (total + 11) / 12), case when requested_page > 0 then requested_page else selected_page end) as page
    from bounds
  ), page_rows as (
    select id, name, position from matches, current_page where position between (page - 1) * 12 + 1 and page * 12
  ), chosen as (
    select id from page_rows where selected_client is null or search_term <> '' or id = selected_client
    order by (id = selected_client) desc nulls last, position limit 1
  )
  select jsonb_build_object('total', total, 'page', page,
    'entries', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'site_count',
      (select count(*) from public.sites s where s.organization_id = org and s.client_id = p.id)) order by p.position)
      from page_rows p), '[]'::jsonb),
    'selected', (select jsonb_build_object('id', c.id, 'name', c.name, 'contact_name', c.contact_name, 'email', c.email,
      'phone', c.phone, 'address', c.address, 'notes', c.notes, 'sites', coalesce((
        select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'city', s.city, 'address', s.address, 'status', s.status,
          'code', 'CAN-' || lpad(s.number::text, greatest(3, length(s.number::text)), '0')) order by s.number desc)
        from public.sites s where s.organization_id = org and s.client_id = c.id
      ), '[]'::jsonb)) from public.clients c join chosen on chosen.id = c.id where c.organization_id = org)
  ) from current_page;
$$;

revoke all on function public.imprelio_client_page(uuid, text, integer, uuid) from public, anon;
grant execute on function public.imprelio_client_page(uuid, text, integer, uuid) to authenticated;
