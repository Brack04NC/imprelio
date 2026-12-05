-- Contabilità may manage estimates and read catalogs enabled for its company.
-- Catalog publication, import and settings retain their administrator guards.
do $$
declare
  signature text;
  definition text;
begin
  foreach signature in array array[
    'imprelio_private.imprelio_finish_estimate_pdf(uuid,uuid)',
    'imprelio_private.regional_pricing_enabled(uuid)',
    'public.imprelio_regional_catalog_search(uuid,text,uuid,text)',
    'public.imprelio_offline_regional_revision(uuid)',
    'public.imprelio_offline_regional_catalogs(uuid,uuid)',
    'public.imprelio_offline_regional_entries(uuid,uuid)',
    'public.imprelio_offline_regional_manifest(uuid)',
    'public.imprelio_offline_regional_block(uuid,uuid,text,uuid)'
  ] loop
    definition := pg_catalog.pg_get_functiondef(signature::regprocedure);
    if strpos(definition, 'imprelio_private.has_access(org)') = 0 then
      raise exception 'Missing organization permission in %', signature;
    end if;
    execute replace(definition, 'imprelio_private.has_access(org)', 'imprelio_private.can_use_accounts(org)');
  end loop;
end;
$$;

-- Sharing runs through a service session. Resolve the file and its Cestino
-- status without consulting the session's company memberships.
create or replace function imprelio_private.share_document_metadata(org uuid, file_source text, file_id uuid)
returns jsonb language sql stable set search_path = '' as $$
  select case file_source
    when 'intake' then (
      select jsonb_build_object('file_name', file.file_name, 'mime_type', file.mime_type, 'size_bytes', file.size_bytes)
      from public.document_imports as file
      where file.organization_id = org and file.id = file_id and file.uploaded_at is not null
        and not exists (
          select from imprelio_private.trashed_records t where t.organization_id = org
            and ((t.entity = 'document_import' and t.id = file.id) or (t.entity = 'site' and t.id = file.site_id))
        )
    )
    when 'estimate-pdf' then (
      select jsonb_build_object('file_name', file.file_name, 'mime_type', 'application/pdf', 'size_bytes', file.size_bytes)
      from public.estimate_pdf_files as file
      where file.organization_id = org and file.id = file_id and file.uploaded_at is not null
        and not exists (
          select from imprelio_private.trashed_records t where t.organization_id = org
            and ((t.entity = 'estimate_pdf' and t.id = file.id) or (t.entity = 'site' and t.id = file.site_id))
        )
    )
  end;
$$;

create function imprelio_private.document_share_issuer_allowed(org uuid, issuer_id uuid)
returns boolean language sql stable set search_path = '' as $$
  select exists (
    select from public.organization_members m where m.organization_id = org and m.user_id = issuer_id
      and m.active and m.role in ('admin', 'coordinator', 'accounting')
  )
$$;
revoke all on function imprelio_private.document_share_issuer_allowed(uuid, uuid) from public, anon, authenticated, service_role;

-- A member change and share creation take the same company lock. Revalidate
-- after obtaining it so a waiting request cannot mint a link after revocation.
do $$
declare
  signature text;
  definition text;
  lock_clause text := 'perform imprelio_private.lock_live_records(org);';
begin
  foreach signature in array array[
    'public.imprelio_create_simple_document_share(uuid,text,uuid,text)',
    'public.imprelio_create_document_share(uuid,text,uuid,text,integer)',
    'public.imprelio_create_advanced_document_share(uuid,text,uuid,text,integer,text,text)'
  ] loop
    definition := pg_catalog.pg_get_functiondef(signature::regprocedure);
    if strpos(definition, lock_clause) = 0 then raise exception 'Missing share lock in %', signature; end if;
    execute replace(definition, lock_clause, lock_clause || E'\n  '
      || 'if not imprelio_private.document_share_issuer_allowed(org, auth.uid()) then '
      || 'raise exception ''Accesso negato'' using errcode = ''42501''; end if;');
  end loop;
end;
$$;

create or replace function public.imprelio_resolve_advanced_document_share(digest text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select imprelio_private.share_document_metadata(s.organization_id, s.source, s.document_id)
    || jsonb_build_object('organization_id', s.organization_id, 'source', s.source, 'document_id', s.document_id,
      'expires_at', s.expires_at, 'mode', s.mode, 'recipient_email', s.recipient_email)
  from imprelio_private.document_shares s
  where digest ~ '^[0-9a-f]{64}$' and s.token_digest = digest and s.revoked_at is null
    and (s.expires_at is null or s.expires_at > now())
    and imprelio_private.document_share_issuer_allowed(s.organization_id, s.created_by)
$$;

-- Restoring a discarded file or re-enabling a member does not reactivate old links.
create function imprelio_private.revoke_shares_on_trash()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.entity = 'site' then
    update imprelio_private.document_shares s set revoked_at = clock_timestamp()
    where s.organization_id = new.organization_id and s.revoked_at is null
      and ((s.source = 'intake' and exists (
        select from public.document_imports f where f.organization_id = new.organization_id
          and f.id = s.document_id and f.site_id = new.id
      )) or (s.source = 'estimate-pdf' and exists (
        select from public.estimate_pdf_files f where f.organization_id = new.organization_id
          and f.id = s.document_id and f.site_id = new.id
      )));
  else
    update imprelio_private.document_shares s set revoked_at = clock_timestamp()
    where s.organization_id = new.organization_id and s.document_id = new.id and s.revoked_at is null
      and s.source = (case new.entity when 'document_import' then 'intake' else 'estimate-pdf' end);
  end if;
  return new;
end;
$$;
revoke all on function imprelio_private.revoke_shares_on_trash() from public, anon, authenticated, service_role;
create trigger revoke_shares_on_trash after insert on imprelio_private.trashed_records
  for each row when (new.entity in ('site', 'document_import', 'estimate_pdf'))
  execute function imprelio_private.revoke_shares_on_trash();

create function imprelio_private.revoke_shares_on_membership_change()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not imprelio_private.document_share_issuer_allowed(old.organization_id, old.user_id) then
    update imprelio_private.document_shares s set revoked_at = clock_timestamp()
    where s.organization_id = old.organization_id and s.created_by = old.user_id and s.revoked_at is null;
  end if;
  return null;
end;
$$;
revoke all on function imprelio_private.revoke_shares_on_membership_change() from public, anon, authenticated, service_role;
create trigger revoke_shares_on_membership_change after update of active, role or delete on public.organization_members
  for each row execute function imprelio_private.revoke_shares_on_membership_change();

update imprelio_private.document_shares s set revoked_at = clock_timestamp()
where s.revoked_at is null and (
  not imprelio_private.document_share_issuer_allowed(s.organization_id, s.created_by)
  or imprelio_private.share_document_metadata(s.organization_id, s.source, s.document_id) is null
);

-- Legacy and current invitations share one expiry rule, anchored to their issue time.
alter table public.invitations add column expires_at timestamptz generated always as (
  ((created_at at time zone 'UTC') + interval '7 days') at time zone 'UTC'
) stored;
create index invitations_claim on public.invitations (email, expires_at);

create or replace function public.claim_imprelio_invitations()
returns void language plpgsql security definer set search_path = '' as $$
declare verified_email text;
begin
  select lower(u.email) into verified_email from auth.users u
    where u.id = auth.uid() and u.email_confirmed_at is not null
      and (u.banned_until is null or u.banned_until <= statement_timestamp());
  if verified_email is null then return; end if;
  with accepted as (
    delete from public.invitations where email = verified_email and expires_at > statement_timestamp()
      returning organization_id, email, role, all_sites, site_ids
  )
  insert into public.organization_members (organization_id, user_id, email, role, all_sites, site_ids)
    select organization_id, auth.uid(), email, role, all_sites, site_ids from accepted
    on conflict (organization_id, user_id) do nothing;
end;
$$;

create function public.imprelio_cancel_invitation(org uuid, candidate text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not imprelio_private.has_access(org, true) then
    raise exception 'Accesso riservato agli amministratori dell’azienda.' using errcode = '42501';
  end if;
  if candidate is null or length(candidate) not between 3 and 254 or position('@' in candidate) < 2 then
    raise exception 'Indirizzo email non valido.' using errcode = '22023';
  end if;
  perform imprelio_private.lock_live_records(org);
  delete from public.invitations where organization_id = org and email = lower(btrim(candidate));
end;
$$;
revoke all on function public.imprelio_cancel_invitation(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.imprelio_cancel_invitation(uuid, text) to authenticated;

do $$
declare definition text;
begin
  definition := pg_catalog.pg_get_functiondef('public.imprelio_manage_membership(uuid,jsonb)'::regprocedure);
  if strpos(definition, 'on conflict (organization_id, email) do nothing;') = 0 then
    raise exception 'Missing invitation renewal clause';
  end if;
  execute replace(definition, 'on conflict (organization_id, email) do nothing;',
    'on conflict (organization_id, email) do update set created_at = statement_timestamp(),
       role = excluded.role, all_sites = excluded.all_sites, site_ids = excluded.site_ids;');

  definition := pg_catalog.pg_get_functiondef('imprelio_private.imprelio_write(uuid,jsonb)'::regprocedure);
  if strpos(definition, 'insert into public.invitations (organization_id, email) values (org, invited_email) on conflict do nothing;') = 0 then
    raise exception 'Missing legacy invitation clause';
  end if;
  execute replace(definition, 'insert into public.invitations (organization_id, email) values (org, invited_email) on conflict do nothing;',
    'perform public.imprelio_manage_membership(org, payload);');

  definition := pg_catalog.pg_get_functiondef('public.imprelio_platform_company(uuid)'::regprocedure);
  if strpos(definition, 'count(*) from public.invitations where organization_id = org') = 0 then
    raise exception 'Missing platform invitation count';
  end if;
  execute replace(definition, 'count(*) from public.invitations where organization_id = org',
    'count(*) from public.invitations where organization_id = org and expires_at > statement_timestamp()');
end;
$$;

-- Foremen can choose a new resource for an authorized site with its short
-- name and operational availability. Optional personal and vehicle details
-- belong to users with the corresponding company-wide modules.
create or replace function imprelio_private.programme_reference_records(org uuid)
returns table (organization_id uuid, id uuid, title text, kind text, status text, archived boolean, fields jsonb)
language sql stable security definer set search_path = '' as $$
  select r.organization_id, r.id, r.title, r.kind, r.status, r.archived,
    coalesce((select jsonb_object_agg(f.key, f.value) from jsonb_each(r.fields) f where
      f.key in ('category', 'unit', 'maintenance_from', 'maintenance_to', 'team_type')
      or (f.key in ('plate', 'serial_number') and imprelio_private.can_use_stock(org))
      or (f.key in ('role', 'qualification', 'specialty') and imprelio_private.can_read_attendance(org))
    ), '{}'::jsonb)
  from public.operation_records r where r.organization_id = org
    and imprelio_private.can_plan(org) and not imprelio_private.is_trashed(org, 'operation', r.id)
    and (imprelio_private.organization_role(org) <> 'foreman' or exists (
      select from public.sites s where s.organization_id = org and imprelio_private.can_plan_site(org, s.id)
        and not imprelio_private.is_trashed(org, 'site', s.id)
    ))
    and (r.kind in ('employee', 'worker', 'crew') or (r.kind = 'article' and r.fields->>'category' in ('equipment', 'vehicles')))
$$;

create or replace function public.imprelio_assignment_subjects(org uuid, site uuid default null)
returns table (id uuid, title text, kind text, status text, archived boolean, fields jsonb)
language sql stable security definer set search_path = '' as $$
  select r.id, r.title, r.kind, r.status, r.archived,
    coalesce((select jsonb_object_agg(f.key, f.value) from jsonb_each(r.fields) f where
      f.key = 'team_type' or (f.key in ('role','qualification','specialty') and (
        imprelio_private.can_read_attendance(org) or imprelio_private.can_use_stock(org)
      ))
    ), '{}'::jsonb)
  from public.operation_records r where r.organization_id = org and r.kind in ('employee','worker','crew')
    and (case when site is null then imprelio_private.can_use_stock(org)
      else imprelio_private.can_plan_site(org,site) and exists (
        select from public.sites s where s.organization_id = org and s.id = site
          and not imprelio_private.is_trashed(org, 'site', s.id)
      ) end)
    and not imprelio_private.is_trashed(org,'operation',r.id)
$$;

create or replace function imprelio_private.programme_stock(org uuid, articles uuid[])
returns table(article_id uuid, millis text)
language sql stable security definer set search_path = '' as $$
  select balance.article_id, balance.millis
  from public.imprelio_stock_millis(org, articles) balance
  join public.operation_records r on r.organization_id = org and r.id = balance.article_id
    and r.fields->>'category' = 'equipment' and not imprelio_private.is_trashed(org, 'operation', r.id)
  where imprelio_private.can_plan(org)
    and (imprelio_private.organization_role(org) <> 'foreman' or exists (
      select from public.sites s where s.organization_id = org and imprelio_private.can_plan_site(org, s.id)
        and not imprelio_private.is_trashed(org, 'site', s.id)
    ))
$$;
