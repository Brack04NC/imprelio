create table imprelio_private.platform_admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  email text not null unique check (
    email = lower(btrim(email)) and length(email) between 3 and 254
    and email ~ '^[^@[:space:]]+@[^@[:space:]]+$'
  ),
  active boolean not null default true
);

alter table imprelio_private.platform_admins enable row level security;
revoke all on imprelio_private.platform_admins from public, anon, authenticated;

-- Una delega appartiene alla specifica identità Auth e al suo indirizzo confermato.
-- La modifica dell'email invalida la delega anche durante una sessione già aperta.
create function public.imprelio_platform_access()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from imprelio_private.platform_admins as delegated
    join auth.users as account on account.id = delegated.user_id
    where delegated.user_id = (select auth.uid()) and delegated.active
      and account.email_confirmed_at is not null and delegated.email = lower(btrim(account.email))
  );
$$;
revoke all on function public.imprelio_platform_access() from public, anon, authenticated;
grant execute on function public.imprelio_platform_access() to authenticated;

create function public.imprelio_platform_companies(needle text, requested_page integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  page_size constant integer := 12;
  term text := lower(btrim(coalesce(needle, '')));
begin
  if not public.imprelio_platform_access() then
    raise exception 'Accesso riservato alla supervisione.' using errcode = '42501';
  end if;

  return (
    with matches as (
      select company.id, company.name from public.organizations as company
      where strpos(lower(company.name), term) > 0 or company.id::text = term
    ), paging as (
      select count(*) as total, least(greatest(coalesce(requested_page, 1), 1),
        greatest((count(*) + page_size - 1) / page_size, 1)) as page from matches
    ), selected as (
      select * from matches order by lower(name), id limit page_size
      offset (select (page - 1) * page_size from paging)
    ), summaries as (
      select company.id, company.name, members.users, members.active_users,
        (select count(*) from public.clients as c where c.organization_id = company.id
          and not exists (select from imprelio_private.trashed_records as t
            where t.organization_id = company.id and t.entity = 'client' and t.id = c.id)) as clients,
        (select count(*) from public.sites as s where s.organization_id = company.id
          and not exists (select from imprelio_private.trashed_records as t
            where t.organization_id = company.id and t.entity = 'site' and t.id = s.id)) as sites
      from selected as company
      cross join lateral (
        select count(*) as users, count(*) filter (where m.active) as active_users
        from public.organization_members as m where m.organization_id = company.id
      ) as members
    )
    select jsonb_build_object('total', total, 'page', page, 'page_size', page_size,
      'companies', coalesce((select jsonb_agg(to_jsonb(s) order by lower(s.name), s.id) from summaries as s), '[]'::jsonb))
    from paging
  );
end;
$$;
revoke all on function public.imprelio_platform_companies(text, integer) from public, anon, authenticated;
grant execute on function public.imprelio_platform_companies(text, integer) to authenticated;

create function public.imprelio_platform_company(org uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.imprelio_platform_access() then
    raise exception 'Accesso riservato alla supervisione.' using errcode = '42501';
  end if;

  -- La supervisione può essere indipendente da qualsiasi appartenenza aziendale.
  -- Consultiamo direttamente le sole chiavi del cestino per riprodurre la visibilità dei registri.
  return (
    with trash as (
      select entity, id from imprelio_private.trashed_records where organization_id = org
    ), operation_counts as (
      select jsonb_build_object(
        'employees', count(*) filter (where r.kind = 'employee'),
        'workers', count(*) filter (where r.kind = 'worker'),
        'crews', count(*) filter (where r.kind = 'crew'),
        'articles', count(*) filter (where r.kind = 'article' and (r.fields->>'category') is distinct from 'vehicles'),
        'vehicles', count(*) filter (where r.kind = 'article' and r.fields->>'category' = 'vehicles'),
        'movements', count(*) filter (where r.kind = 'movement'),
        'estimates', count(*) filter (where r.kind = 'estimate'),
        'invoices', count(*) filter (where r.kind = 'invoice'),
        'orders', count(*) filter (where r.kind = 'order'),
        'ddts', count(*) filter (where r.kind = 'ddt')
      ) as counts
      from public.operation_records as r where r.organization_id = org
        and not exists (select from trash where entity = 'operation' and id = r.id)
    )
    select jsonb_build_object(
      'id', company.id, 'name', company.name,
      'members', coalesce((select jsonb_agg(jsonb_build_object(
        'user_id', m.user_id, 'email', coalesce(account.email, m.email), 'role', m.role, 'active', m.active
      ) order by lower(coalesce(account.email, m.email)), m.user_id)
        from public.organization_members as m join auth.users as account on account.id = m.user_id
        where m.organization_id = org), '[]'::jsonb),
      'pending_invitations', (select count(*) from public.invitations where organization_id = org),
      'counts', operation_counts.counts || jsonb_build_object(
        'clients', (select count(*) from public.clients as c where c.organization_id = org
          and not exists (select from trash where entity = 'client' and id = c.id)),
        'sites', (select count(*) from public.sites as s where s.organization_id = org
          and not exists (select from trash where entity = 'site' and id = s.id)),
        'interventions', (select count(*) from public.interventions as i where i.organization_id = org
          and not exists (select from trash where entity = 'site' and id = i.site_id)),
        'attendance', (select count(*) from public.attendance_entries where organization_id = org),
        'worker_deadlines', (select count(*) from public.worker_deadlines as d where d.organization_id = org
          and not exists (select from trash where entity = 'operation' and id = d.worker_id)
          and not exists (select from trash where entity = 'worker_deadline' and id = d.id)),
        'site_staff_assignments', (select count(*) from public.site_staff_assignments as a where a.organization_id = org
          and not exists (select from trash where entity = 'site' and id = a.site_id)
          and not exists (select from trash where entity = 'operation' and id = a.assignee_id)),
        'vehicle_assignments', (select count(*) from public.vehicle_assignments where organization_id = org),
        'vehicle_logs', (select count(*) from public.vehicle_log_entries as l where l.organization_id = org
          and not exists (select from trash where entity = 'operation' and id = l.vehicle_id)),
        'documents', (select count(*) from public.document_imports as d where d.organization_id = org and d.uploaded_at is not null
          and not exists (select from trash where entity = 'site' and id = d.site_id)
          and not exists (select from trash where entity = 'document_import' and id = d.id)),
        'estimate_pdfs', (select count(*) from public.estimate_pdf_files as f where f.organization_id = org and f.uploaded_at is not null
          and not exists (select from trash where entity = 'estimate_pdf' and id = f.id)),
        'estimate_rates', (select count(*) from public.estimate_rates where organization_id = org),
        'estimate_quotes', (select count(*) from public.estimate_quotes where organization_id = org),
        'financial_accounts', (select count(*) from public.financial_accounts where organization_id = org),
        'financial_entries', (select count(*) from public.financial_entries where organization_id = org),
        'trash', (select count(*) from trash)
      )
    )
    from public.organizations as company cross join operation_counts where company.id = org
  );
end;
$$;
revoke all on function public.imprelio_platform_company(uuid) from public, anon, authenticated;
grant execute on function public.imprelio_platform_company(uuid) to authenticated;
