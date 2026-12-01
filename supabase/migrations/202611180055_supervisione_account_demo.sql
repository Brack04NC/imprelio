create function public.imprelio_platform_accounts(needle text, requested_page integer, demo_only boolean)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  page_size constant integer := 12;
  term text := lower(btrim(left(coalesce(needle, ''), 120)));
begin
  if not public.imprelio_platform_access() then
    raise exception 'Accesso riservato alla supervisione.' using errcode = '42501';
  end if;

  return (
    with accounts as (
      select member.user_id, account.email, company.id as company_id, company.name as company_name, member.role,
        coalesce(account.raw_app_meta_data->'imprelio_demo' = 'true'::jsonb, false)
          or (lower(btrim(company.name)), lower(btrim(account.email))) in (
            ('ponteggi srls', 'ponteggisrls@imprelio.it'),
            ('ponteggi tubolari', 'ponteggitubolari@imprelio.it')
          ) as demo
      from public.organization_members member
      join auth.users account on account.id = member.user_id
      join public.organizations company on company.id = member.organization_id
      where member.active and account.email_confirmed_at is not null
        and (account.banned_until is null or account.banned_until <= now())
        and nullif(btrim(account.email), '') is not null
        and (strpos(lower(account.email), term) > 0 or strpos(lower(company.name), term) > 0)
    ), matches as (
      select * from accounts where not coalesce(demo_only, false) or demo
    ), paging as (
      select count(*) as total, least(greatest(coalesce(requested_page, 1), 1),
        greatest((count(*) + page_size - 1) / page_size, 1)) as page from matches
    ), selected as (
      select * from matches order by lower(company_name), company_id, lower(email), user_id
        limit page_size offset (select (page - 1) * page_size from paging)
    )
    select jsonb_build_object('total', total, 'page', page, 'page_size', page_size,
      'accounts', coalesce((select jsonb_agg(to_jsonb(item) order by lower(item.company_name),
        item.company_id, lower(item.email), item.user_id) from selected item), '[]'::jsonb))
    from paging
  );
end;
$$;

create function public.imprelio_platform_company_v2(org uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  summary jsonb;
  more_counts jsonb;
begin
  if not public.imprelio_platform_access() then
    raise exception 'Accesso riservato alla supervisione.' using errcode = '42501';
  end if;
  summary := public.imprelio_platform_company(org);
  if summary is null then
    return null;
  end if;

  -- Platform supervisors can inspect counts without being members of the company.
  with trash as (
    select entity, id from imprelio_private.trashed_records where organization_id = org
  )
  select jsonb_build_object(
    'programme_equipment', (select count(*) from public.programme_equipment_assignments allocation
      where allocation.organization_id = org
        and not exists (select from trash t where
          (t.entity = 'site' and t.id = allocation.site_id)
          or (t.entity = 'operation' and t.id in (allocation.assignee_id, allocation.article_id)))),
    'scaffold_records', count(*),
    'scaffold_rentals', count(*) filter (where scaffold.rental_start_on is not null and scaffold.rental_end_on is not null),
    'scaffold_extensions', coalesce(sum(jsonb_array_length(scaffold.extensions)), 0)
  ) into more_counts
  from public.site_scaffold_records scaffold
  where scaffold.organization_id = org and scaffold.removed_at is null
    and not exists (select from trash t where t.entity = 'site' and t.id = scaffold.site_id);

  return jsonb_set(summary, '{counts}', (summary->'counts') || more_counts);
end;
$$;

revoke all on function public.imprelio_platform_accounts(text, integer, boolean),
  public.imprelio_platform_company_v2(uuid) from public, anon, authenticated;
grant execute on function public.imprelio_platform_accounts(text, integer, boolean),
  public.imprelio_platform_company_v2(uuid) to authenticated;
