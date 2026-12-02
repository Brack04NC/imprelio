-- Existing users preserve their organization and role. New operational profiles
-- are opt-in per module. Older functions guarded by has_access stay restricted.
alter table public.organization_members drop constraint organization_members_role_check;
alter table public.organization_members add constraint organization_members_role_check
  check (role in ('admin', 'coordinator', 'personnel', 'site_manager', 'accounting', 'warehouse', 'foreman'));
alter table public.organization_members add column all_sites boolean not null default false,
  add column site_ids uuid[] not null default '{}',
  add constraint organization_members_site_scope check (
    (role = 'foreman' or (not all_sites and cardinality(site_ids) = 0))
    and (not all_sites or cardinality(site_ids) = 0)
    and cardinality(site_ids) <= 500 and array_position(site_ids, null) is null
  );

alter table public.invitations add column role text not null default 'coordinator'
  check (role in ('coordinator', 'personnel', 'site_manager', 'accounting', 'warehouse', 'foreman')),
  add column all_sites boolean not null default false, add column site_ids uuid[] not null default '{}',
  add constraint invitations_site_scope check (
    (role = 'foreman' or (not all_sites and cardinality(site_ids) = 0))
    and (not all_sites or cardinality(site_ids) = 0)
    and cardinality(site_ids) <= 500 and array_position(site_ids, null) is null
  );

create function imprelio_private.organization_role(org uuid)
returns text language sql stable security definer set search_path = '' as $$
  select role from public.organization_members
  where organization_id = org and user_id = (select auth.uid()) and active
$$;

create or replace function imprelio_private.has_access(org uuid, admin_only boolean default false)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(imprelio_private.organization_role(org) = any(
    case when admin_only then array['admin'] else array['admin', 'coordinator'] end), false)
$$;

create function imprelio_private.can_manage_attendance(org uuid)
returns boolean language sql stable set search_path = '' as $$
  select coalesce(imprelio_private.organization_role(org) in ('admin', 'personnel'), false)
$$;

create function imprelio_private.can_read_attendance(org uuid)
returns boolean language sql stable set search_path = '' as $$
  select imprelio_private.has_access(org) or imprelio_private.can_manage_attendance(org)
$$;

create function imprelio_private.can_manage_roster(org uuid)
returns boolean language sql stable set search_path = '' as $$
  select imprelio_private.can_manage_attendance(org)
$$;

create function imprelio_private.can_plan(org uuid)
returns boolean language sql stable set search_path = '' as $$
  select coalesce(imprelio_private.organization_role(org) in ('admin', 'coordinator', 'site_manager', 'foreman'), false)
$$;

create function imprelio_private.can_plan_site(org uuid, site uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select from public.organization_members m
    where m.organization_id = org and m.user_id = (select auth.uid()) and m.active and
      (m.role in ('admin', 'coordinator', 'site_manager') or
        (m.role = 'foreman' and site is not null and (m.all_sites or site = any(m.site_ids))))
  )
$$;

create function imprelio_private.can_view_site(org uuid, site uuid)
returns boolean language sql stable set search_path = '' as $$
  select imprelio_private.can_plan_site(org, site) or coalesce(
    imprelio_private.organization_role(org) in ('accounting', 'personnel', 'warehouse'), false)
$$;

create function imprelio_private.can_operate_records(org uuid, record_kind text)
returns boolean language sql stable set search_path = '' as $$
  select imprelio_private.has_access(org) or coalesce(
    (case
      when record_kind in ('employee', 'worker', 'crew') then 'personnel'
      when record_kind in ('article', 'movement') then 'warehouse'
      when record_kind in ('invoice', 'order', 'ddt', 'estimate') then 'accounting'
    end) = imprelio_private.organization_role(org), false)
$$;

create function imprelio_private.can_use_accounts(org uuid)
returns boolean language sql stable set search_path = '' as $$
  select imprelio_private.has_access(org) or coalesce(imprelio_private.organization_role(org) = 'accounting', false)
$$;

create function imprelio_private.can_use_stock(org uuid)
returns boolean language sql stable set search_path = '' as $$
  select imprelio_private.has_access(org) or coalesce(imprelio_private.organization_role(org) = 'warehouse', false)
$$;

revoke all on function imprelio_private.organization_role(uuid), imprelio_private.can_manage_attendance(uuid),
  imprelio_private.can_read_attendance(uuid), imprelio_private.can_manage_roster(uuid), imprelio_private.can_plan(uuid),
  imprelio_private.can_plan_site(uuid, uuid), imprelio_private.can_view_site(uuid, uuid),
  imprelio_private.can_operate_records(uuid, text), imprelio_private.can_use_accounts(uuid),
  imprelio_private.can_use_stock(uuid) from public, anon, authenticated;
grant execute on function imprelio_private.organization_role(uuid), imprelio_private.can_manage_attendance(uuid),
  imprelio_private.can_read_attendance(uuid), imprelio_private.can_manage_roster(uuid), imprelio_private.can_plan(uuid),
  imprelio_private.can_plan_site(uuid, uuid), imprelio_private.can_view_site(uuid, uuid),
  imprelio_private.can_operate_records(uuid, text), imprelio_private.can_use_accounts(uuid),
  imprelio_private.can_use_stock(uuid) to authenticated;

create or replace function imprelio_private.can_read_crew_memberships(org uuid)
returns boolean language sql stable set search_path = '' as $$
  select imprelio_private.can_read_attendance(org)
$$;
create or replace function imprelio_private.can_write_crew_memberships(org uuid)
returns boolean language sql stable set search_path = '' as $$
  select imprelio_private.can_manage_roster(org)
$$;

alter policy organizations_read on public.organizations using (imprelio_private.organization_role(id) is not null);

alter policy sites_read on public.sites using (imprelio_private.can_view_site(organization_id, id)
  and not imprelio_private.is_trashed(organization_id, 'site', id));
alter policy interventions_read on public.interventions using (imprelio_private.can_plan_site(organization_id, site_id)
  and not imprelio_private.is_trashed(organization_id, 'site', site_id));
alter policy attendance_entries_read on public.attendance_entries using (
  imprelio_private.can_read_attendance(organization_id) or
  (kind = 'work' and site_id is not null and imprelio_private.can_plan_site(organization_id, site_id))
);
alter policy operation_records_read on public.operation_records using (imprelio_private.can_operate_records(organization_id, kind)
  and not imprelio_private.is_trashed(organization_id, 'operation', id));
alter policy worker_deadlines_read on public.worker_deadlines using (
  imprelio_private.can_read_attendance(organization_id)
  and not imprelio_private.is_trashed(organization_id, 'operation', worker_id)
  and not imprelio_private.is_trashed(organization_id, 'worker_deadline', id));
alter policy site_staff_assignments_read on public.site_staff_assignments using (
  imprelio_private.can_plan_site(organization_id, site_id)
  and not imprelio_private.is_trashed(organization_id, 'site', site_id)
  and not imprelio_private.is_trashed(organization_id, 'operation', assignee_id));
alter policy programme_equipment_read on public.programme_equipment_assignments using (
  imprelio_private.can_plan_site(organization_id, site_id)
  and not imprelio_private.is_trashed(organization_id, 'site', site_id)
  and not imprelio_private.is_trashed(organization_id, 'operation', assignee_id)
  and not imprelio_private.is_trashed(organization_id, 'operation', article_id));
alter policy scaffold_records_read on public.site_scaffold_records using (
  imprelio_private.can_plan_site(organization_id, site_id) and not imprelio_private.is_trashed(organization_id, 'site', site_id));
alter policy vehicle_assignments_read on public.vehicle_assignments using (
  (imprelio_private.can_use_stock(organization_id) or
    (site_id is not null and imprelio_private.can_plan_site(organization_id, site_id)))
  and not imprelio_private.is_trashed(organization_id, 'site', site_id)
  and not imprelio_private.is_trashed(organization_id, 'operation', assignee_id)
  and not imprelio_private.is_trashed(organization_id, 'operation', vehicle_id));
alter policy vehicle_log_entries_read on public.vehicle_log_entries using (
  imprelio_private.can_use_stock(organization_id)
  and not imprelio_private.is_trashed(organization_id, 'operation', vehicle_id));
alter policy financial_accounts_read on public.financial_accounts using (imprelio_private.can_use_accounts(organization_id));
alter policy financial_entries_read on public.financial_entries using (imprelio_private.can_use_accounts(organization_id));
alter policy estimate_rates_access on public.estimate_rates
  using (imprelio_private.can_use_accounts(organization_id)) with check (imprelio_private.can_use_accounts(organization_id));
alter policy estimate_quotes_access on public.estimate_quotes
  using (imprelio_private.can_use_accounts(organization_id) and not imprelio_private.is_trashed(organization_id, 'site', site_id))
  with check (imprelio_private.can_use_accounts(organization_id) and not imprelio_private.is_trashed(organization_id, 'site', site_id));
alter policy estimate_pdf_files_read on public.estimate_pdf_files using (
  imprelio_private.can_use_accounts(organization_id) and not imprelio_private.is_trashed(organization_id, 'site', site_id)
  and not imprelio_private.is_trashed(organization_id, 'estimate_pdf', id));
alter policy document_imports_read on public.document_imports using (
  imprelio_private.can_use_accounts(organization_id)
  and (uploaded_at is not null or created_by = auth.uid())
  and not imprelio_private.is_trashed(organization_id, 'site', site_id)
  and not imprelio_private.is_trashed(organization_id, 'document_import', id));

create or replace function imprelio_private.is_trashed(org uuid, entity text, target uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select target is not null and imprelio_private.organization_role(org) is not null and exists (
    select from imprelio_private.trashed_records t
    where t.organization_id = org and t.entity = $2 and t.id = target
  )
$$;

create function imprelio_private.can_manage_site_changes(org uuid, payload jsonb)
returns boolean language sql stable set search_path = '' as $$
  select case payload->>'action'
    when 'site' then imprelio_private.has_access(org) or coalesce(imprelio_private.organization_role(org) = 'site_manager', false)
    when 'job' then imprelio_private.can_plan_site(org, (payload->>'site_id')::uuid)
    when 'jobStatus' then imprelio_private.can_plan_site(org, (payload->>'site_id')::uuid)
    else imprelio_private.has_access(org, true)
  end
$$;

create or replace function imprelio_private.programme_check_site(org uuid, site uuid)
returns void language plpgsql stable set search_path = '' as $$
begin
  if not imprelio_private.can_plan_site(org, site) then
    raise exception 'Cantiere non accessibile per questa assegnazione.' using errcode = '42501';
  end if;
  if not exists (
    select from public.sites where organization_id = org and id = site
  ) or imprelio_private.is_trashed(org, 'site', site) then
    raise exception 'Cantiere non disponibile per questa assegnazione.' using errcode = 'P0002';
  end if;
end;
$$;

-- The weekly grid needs names, hours and basic asset information. It must not
-- grant planning users access to raw contact details or warehouse movements.
create function imprelio_private.programme_reference_records(org uuid)
returns table (organization_id uuid, id uuid, title text, kind text, status text, archived boolean, fields jsonb)
language sql stable security definer set search_path = '' as $$
  select r.organization_id, r.id, r.title, r.kind, r.status, r.archived,
    coalesce((select jsonb_object_agg(f.key, f.value) from jsonb_each(r.fields) f where f.key in (
      'category', 'unit', 'plate', 'serial_number', 'maintenance_from', 'maintenance_to',
      'role', 'qualification', 'specialty', 'team_type'
    )), '{}'::jsonb)
  from public.operation_records r where r.organization_id = org
    and imprelio_private.can_plan(org) and not imprelio_private.is_trashed(org, 'operation', r.id)
    and (r.kind in ('employee', 'worker', 'crew') or (r.kind = 'article' and r.fields->>'category' in ('equipment', 'vehicles')))
$$;

create function imprelio_private.programme_stock(org uuid, articles uuid[])
returns table(article_id uuid, millis text)
language sql stable security definer set search_path = '' as $$
  select balance.article_id, balance.millis
  from public.imprelio_stock_millis(org, articles) balance
  join public.operation_records r on r.organization_id = org and r.id = balance.article_id
    and r.fields->>'category' = 'equipment' and not imprelio_private.is_trashed(org, 'operation', r.id)
  where imprelio_private.can_plan(org)
$$;

revoke all on function imprelio_private.can_manage_site_changes(uuid,jsonb),
  imprelio_private.programme_reference_records(uuid), imprelio_private.programme_stock(uuid,uuid[]) from public, anon, authenticated;
grant execute on function imprelio_private.programme_reference_records(uuid),
  imprelio_private.programme_stock(uuid,uuid[]) to authenticated;

-- Definer writers can see rows outside RLS. Check the actual source and
-- destination rows, including removals and resource updates addressed by ID.
create function imprelio_private.check_planning_record_scope()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'vehicle_assignments' then
    if imprelio_private.can_use_stock(case when tg_op = 'DELETE' then old.organization_id else new.organization_id end) then
      if tg_op = 'DELETE' then return old; end if;
      return new;
    end if;
  end if;
  if auth.uid() is not null and (
    (tg_op <> 'INSERT' and not imprelio_private.can_plan_site(old.organization_id, old.site_id)) or
    (tg_op <> 'DELETE' and not imprelio_private.can_plan_site(new.organization_id, new.site_id))
  ) then raise exception 'Il cantiere non rientra nelle tue assegnazioni.' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function imprelio_private.check_planning_record_scope() from public, anon, authenticated;
create trigger a_planning_scope before insert or update or delete on public.site_staff_assignments
  for each row execute function imprelio_private.check_planning_record_scope();
create trigger a_planning_scope before insert or update or delete on public.programme_equipment_assignments
  for each row execute function imprelio_private.check_planning_record_scope();
create trigger a_planning_scope before insert or update or delete on public.vehicle_assignments
  for each row execute function imprelio_private.check_planning_record_scope();
create trigger a_planning_scope before insert or update or delete on public.interventions
  for each row execute function imprelio_private.check_planning_record_scope();

-- Reuse the validated lifecycle and locking of the existing procedures.
-- Only this list of entry points gains role-specific access. Assembly fails if
-- an expected guard changed, so migration drift cannot silently widen access.
do $$
declare
  entry record;
  definition text;
begin
  for entry in select * from (values
    ('public.imprelio_attendance_write(uuid,jsonb)', 'imprelio_private.can_manage_attendance(org)'),
    ('public.imprelio_attendance_create_batch(uuid,jsonb)', 'imprelio_private.can_manage_attendance(org)'),
    ('public.imprelio_operation_write_checked(uuid,jsonb)', 'imprelio_private.can_operate_records(org, payload->>''kind'')'),
    ('imprelio_private.imprelio_operation_write(uuid,jsonb)', 'imprelio_private.can_operate_records(org, payload->>''kind'')'),
    ('public.imprelio_worker_deadline_write(uuid,jsonb)', 'imprelio_private.can_read_attendance(org)'),
    ('imprelio_private.imprelio_worker_deadline_write(uuid,jsonb)', 'imprelio_private.can_read_attendance(org)'),
    ('public.imprelio_finance_write(uuid,jsonb)', 'imprelio_private.can_use_accounts(org)'),
    ('public.imprelio_client_write(uuid,jsonb)', 'imprelio_private.can_use_accounts(org)'),
    ('public.imprelio_prepare_estimate_pdf(uuid,uuid,uuid,text,integer)', 'imprelio_private.can_use_accounts(org)'),
    ('public.imprelio_finish_estimate_pdf(uuid,uuid)', 'imprelio_private.can_use_accounts(org)'),
    ('public.imprelio_prepare_document(uuid,uuid,text,text,text,integer,uuid)', 'imprelio_private.can_use_accounts(org)'),
    ('public.imprelio_finish_document(uuid,uuid,jsonb)', 'imprelio_private.can_use_accounts(org)'),
    ('public.imprelio_attach_estimate_document(uuid,uuid,jsonb)', 'imprelio_private.can_use_accounts(org)'),
    ('public.imprelio_create_simple_document_share(uuid,text,uuid,text)', 'imprelio_private.can_use_accounts(org)'),
    ('public.imprelio_create_document_share(uuid,text,uuid,text,integer)', 'imprelio_private.can_use_accounts(org)'),
    ('public.imprelio_revoke_document_share(uuid,uuid)', 'imprelio_private.can_use_accounts(org)'),
    ('public.imprelio_create_advanced_document_share(uuid,text,uuid,text,integer,text,text)', 'imprelio_private.can_use_accounts(org)'),
    ('public.imprelio_list_advanced_document_shares(uuid,text,uuid)', 'imprelio_private.can_use_accounts(org)'),
    ('public.imprelio_revoke_advanced_document_share(uuid,uuid)', 'imprelio_private.can_use_accounts(org)'),
    ('public.imprelio_scaffold_write(uuid,uuid,jsonb)', 'imprelio_private.can_plan_site(org, site)'),
    ('public.imprelio_vehicle_log_save(uuid,jsonb)', 'imprelio_private.can_use_stock(org)'),
    ('imprelio_private.write_vehicle_booking(uuid,jsonb,boolean,boolean)', '(imprelio_private.can_use_stock(org) or (allow_combined and imprelio_private.can_plan(org)))'),
    ('imprelio_private.write_site_staff_assignment_multi(uuid,jsonb,boolean)', 'imprelio_private.can_plan(org)'),
    ('imprelio_private.programme_write_daily(uuid,jsonb)', 'imprelio_private.can_plan(org)'),
    ('public.imprelio_programme_staff_write_v3(uuid,jsonb)', 'imprelio_private.can_plan(org)'),
    ('public.imprelio_programme_write_v3(uuid,jsonb)', 'imprelio_private.can_plan(org)'),
    ('public.imprelio_programme_write_v4(uuid,jsonb)', 'imprelio_private.can_plan(org)'),
    ('public.imprelio_programme_week(uuid,date,uuid)', 'imprelio_private.can_plan(org)'),
    ('public.imprelio_write(uuid,jsonb)', 'imprelio_private.can_manage_site_changes(org, payload)'),
    ('public.imprelio_intervention_staff(uuid,uuid)', 'imprelio_private.can_plan_site(org, site)')
  ) t(signature, permission)
  loop
    definition := pg_catalog.pg_get_functiondef(entry.signature::regprocedure);
    if strpos(definition, 'imprelio_private.has_access(org)') = 0 then
      raise exception 'Missing organization permission in %', entry.signature;
    end if;
    execute replace(definition, 'imprelio_private.has_access(org)', entry.permission);
  end loop;

  definition := pg_catalog.pg_get_functiondef('imprelio_private.imprelio_write(uuid,jsonb)'::regprocedure);
  if strpos(definition, 'imprelio_private.has_access(org, operation in (''invite'', ''member''))') = 0 then
    raise exception 'Missing organization permission in original site writer';
  end if;
  execute replace(definition, 'imprelio_private.has_access(org, operation in (''invite'', ''member''))',
    'imprelio_private.can_manage_site_changes(org, payload)');

  definition := pg_catalog.pg_get_functiondef('public.imprelio_programme_week(uuid,date,uuid)'::regprocedure);
  definition := replace(definition, 'public.operation_records', 'imprelio_private.programme_reference_records(org)');
  execute replace(definition, 'public.imprelio_stock_millis(org,', 'imprelio_private.programme_stock(org,');

  definition := pg_catalog.pg_get_functiondef('imprelio_private.can_access_document_original(text,boolean)'::regprocedure);
  execute replace(definition, 'imprelio_private.has_access(file.organization_id)', 'imprelio_private.can_use_accounts(file.organization_id)');
end;
$$;

-- One command validates the profile and all the selected sites before saving.
create function public.imprelio_manage_membership(org uuid, payload jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  operation text := payload->>'action';
  next_role text := payload->>'role';
  member_id uuid;
  invited_email text;
  requested_all boolean;
  requested_sites uuid[] := '{}';
begin
  if not imprelio_private.has_access(org, true) then
    raise exception 'Accesso riservato agli amministratori dell’azienda.' using errcode = '42501';
  end if;
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > 25000
    or coalesce(operation, '') not in ('invite', 'member', 'memberRole') then
    raise exception 'Operazione profilo non valida.' using errcode = '22023';
  end if;

  perform imprelio_private.lock_live_records(org);
  if operation = 'member' then
    if jsonb_typeof(payload->'active') is distinct from 'boolean' then
      raise exception 'Stato profilo non valido.' using errcode = '22023';
    end if;
    member_id := (payload->>'id')::uuid;
    update public.organization_members m set active = (payload->>'active')::boolean
      where m.organization_id = org and m.user_id = member_id and m.role <> 'admin';
    if not found then raise exception 'Profilo non disponibile.' using errcode = 'P0002'; end if;
    return;
  end if;

  if next_role is null then next_role := 'coordinator'; end if;
  if next_role not in ('coordinator', 'personnel', 'site_manager', 'accounting', 'warehouse', 'foreman')
    or coalesce(jsonb_typeof(payload->'all_sites'), 'boolean') <> 'boolean'
    or coalesce(jsonb_typeof(payload->'site_ids'), 'array') <> 'array' then
    raise exception 'Ruolo o cantieri non validi.' using errcode = '22023';
  end if;
  requested_all := coalesce((payload->>'all_sites')::boolean, false);
  if jsonb_array_length(coalesce(payload->'site_ids', '[]')) > 500 then
    raise exception 'Seleziona al massimo 500 cantieri.' using errcode = '22023';
  end if;
  select coalesce(array_agg(distinct ids.value::uuid order by ids.value::uuid), '{}') into requested_sites
    from jsonb_array_elements_text(coalesce(payload->'site_ids', '[]')) ids(value);
  if (next_role <> 'foreman' and (requested_all or cardinality(requested_sites) > 0))
    or (next_role = 'foreman' and requested_all = (cardinality(requested_sites) > 0))
    or exists (
      select from unnest(requested_sites) selected(id)
      where not exists (select from public.sites s where s.organization_id = org and s.id = selected.id
        and not imprelio_private.is_trashed(org, 'site', s.id))
    ) then
    raise exception 'Seleziona cantieri validi della tua azienda.' using errcode = '22023';
  end if;

  if operation = 'invite' then
    invited_email := lower(btrim(payload->>'email'));
    if invited_email is null or length(invited_email) not between 3 and 254 or position('@' in invited_email) < 2 then
      raise exception 'Indirizzo email non valido.' using errcode = '22023';
    end if;
    if exists (select from public.organization_members m where m.organization_id = org and lower(m.email) = invited_email) then
      raise exception 'Questa persona ha già accesso all’azienda.' using errcode = '23505';
    end if;
    insert into public.invitations (organization_id, email, role, all_sites, site_ids)
      values (org, invited_email, next_role, requested_all, requested_sites)
      on conflict (organization_id, email) do nothing;
  else
    member_id := (payload->>'id')::uuid;
    update public.organization_members m set role = next_role, all_sites = requested_all, site_ids = requested_sites
      where m.organization_id = org and m.user_id = member_id and m.role <> 'admin';
    if not found then raise exception 'Profilo non disponibile.' using errcode = 'P0002'; end if;
  end if;
end;
$$;
revoke all on function public.imprelio_manage_membership(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.imprelio_manage_membership(uuid, jsonb) to authenticated;

create or replace function public.claim_imprelio_invitations()
returns void language plpgsql security definer set search_path = '' as $$
declare verified_email text;
begin
  select lower(u.email) into verified_email from auth.users u
    where u.id = auth.uid() and u.email_confirmed_at is not null;
  if verified_email is null then return; end if;
  with accepted as (
    delete from public.invitations where email = verified_email returning organization_id, email, role, all_sites, site_ids
  )
  insert into public.organization_members (organization_id, user_id, email, role, all_sites, site_ids)
    select organization_id, auth.uid(), email, role, all_sites, site_ids from accepted
    on conflict (organization_id, user_id) do nothing;
end;
$$;

-- Site staff and warehouse bookings need a shared selector with minimal
-- personnel information. The selected site's full data remains protected.
create function public.imprelio_assignment_subjects(org uuid, site uuid default null)
returns table (id uuid, title text, kind text, status text, archived boolean, fields jsonb)
language sql stable security definer set search_path = '' as $$
  select r.id, r.title, r.kind, r.status, r.archived,
    coalesce((select jsonb_object_agg(f.key, f.value) from jsonb_each(r.fields) f
      where f.key in ('role','qualification','specialty','team_type')), '{}'::jsonb)
  from public.operation_records r where r.organization_id = org and r.kind in ('employee','worker','crew')
    and (case when site is null then imprelio_private.can_use_stock(org)
      else imprelio_private.can_plan_site(org,site) and exists (
        select from public.sites s where s.organization_id = org and s.id = site
          and not imprelio_private.is_trashed(org, 'site', s.id)
      ) end)
    and not imprelio_private.is_trashed(org,'operation',r.id)
$$;
revoke all on function public.imprelio_assignment_subjects(uuid,uuid) from public, anon, authenticated;
grant execute on function public.imprelio_assignment_subjects(uuid,uuid) to authenticated;

-- The stock service still checks bookings across the entire organization, but
-- a foreman cannot learn the other site's name or the account that booked it.
do $$
declare definition text;
begin
  definition := pg_catalog.pg_get_functiondef('imprelio_private.programme_vehicle_conflict(uuid,uuid,uuid,jsonb)'::regprocedure);
  definition := replace(definition, 'select format(''Veicolo già prenotato. %s'', concat_ws(',
    'select case when not imprelio_private.can_plan_site(org, a.site_id) then ''Veicolo già prenotato in quella fascia.''
      else format(''Veicolo già prenotato. %s'', concat_ws(');
  execute replace(definition, E'  ))\n  from public.vehicle_assignments', E'  )) end\n  from public.vehicle_assignments');
end;
$$;

create function imprelio_private.can_use_trash(org uuid, entity text, target uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select imprelio_private.has_access(org) or case entity
    when 'site' then imprelio_private.organization_role(org) = 'site_manager'
    when 'client' then imprelio_private.can_use_accounts(org)
    when 'quote' then imprelio_private.can_use_accounts(org)
    when 'estimate_pdf' then imprelio_private.can_use_accounts(org)
    when 'document_import' then imprelio_private.can_use_accounts(org)
    when 'worker_deadline' then imprelio_private.can_manage_roster(org)
    when 'operation' then imprelio_private.can_operate_records(org,
      (select r.kind from public.operation_records r where r.organization_id = org and r.id = target))
    when 'intervention' then imprelio_private.can_plan_site(org, coalesce(
      (select j.site_id from public.interventions j where j.organization_id = org and j.id = target),
      (select (t.snapshot->>'site_id')::uuid from imprelio_private.trashed_records t
        where t.organization_id = org and t.entity = 'intervention' and t.id = target)
    ))
    else false
  end is true
$$;

revoke all on function imprelio_private.can_use_trash(uuid,text,uuid) from public, anon, authenticated;

do $$
declare
  entry text;
  definition text;
begin
  foreach entry in array array['public.imprelio_trash_write(uuid,text,uuid,text)',
    'imprelio_private.trash_existing_records(uuid,text,uuid,text)',
    'imprelio_private.imprelio_trash_write(uuid,text,uuid,text)']
  loop
    definition := pg_catalog.pg_get_functiondef(entry::regprocedure);
    execute replace(definition, 'imprelio_private.has_access(org)', 'imprelio_private.can_use_trash(org, entity, target)');
  end loop;
  definition := pg_catalog.pg_get_functiondef('public.imprelio_trash_list(uuid)'::regprocedure);
  definition := replace(definition, 'not imprelio_private.has_access(org)', 'imprelio_private.organization_role(org) is null');
  execute replace(definition, 'where record.organization_id = org', 'where record.organization_id = org
    and imprelio_private.can_use_trash(org, record.entity, record.id)');
end;
$$;

-- Notification history can outlive a role or site assignment. Re-check the
-- current scope when reading a historic occurrence.
create function imprelio_private.can_read_notification(org uuid, item jsonb)
returns boolean language sql stable security definer set search_path = '' as $$
  select imprelio_private.has_access(org) or case item->>'category'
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
  end is true
$$;

revoke all on function imprelio_private.can_read_notification(uuid,jsonb) from public, anon, authenticated;
grant execute on function imprelio_private.can_read_notification(uuid,jsonb) to authenticated;
alter policy notification_history_read on public.notification_history
  using (user_id = (select auth.uid()) and imprelio_private.can_read_notification(organization_id, item));

do $$
declare definition text;
begin
  definition := pg_catalog.pg_get_functiondef('public.imprelio_record_notifications(uuid,jsonb)'::regprocedure);
  definition := replace(definition, 'not imprelio_private.has_access(org)', 'imprelio_private.organization_role(org) is null');
  execute replace(definition,
    'from jsonb_to_recordset(reminders) as row(key text, item jsonb)',
    'from jsonb_to_recordset(reminders) as row(key text, item jsonb)
    where imprelio_private.can_read_notification(org, row.item)');

  definition := pg_catalog.pg_get_functiondef('public.imprelio_pending_estimate_pdfs(uuid)'::regprocedure);
  execute replace(definition, 'if not imprelio_private.has_access(org) then',
    'if imprelio_private.organization_role(org) is not null and not imprelio_private.can_use_accounts(org) then return; end if;
  if not imprelio_private.can_use_accounts(org) then');
end;
$$;

-- A client may be linked to a visible worksite without exposing its
-- address book details to the planning module.
alter policy clients_read on public.clients using (
  imprelio_private.can_use_accounts(organization_id) and not imprelio_private.is_trashed(organization_id, 'client', id));

create function imprelio_private.client_labels(org uuid)
returns table (organization_id uuid, id uuid, name text) language sql stable security definer set search_path = '' as $$
  select c.organization_id, c.id, c.name from public.clients c
  where c.organization_id = org and not imprelio_private.is_trashed(org, 'client', c.id)
    and (imprelio_private.can_use_accounts(org) or imprelio_private.organization_role(org) = 'site_manager' or exists (
      select from public.sites s where s.organization_id = org and s.client_id = c.id
        and not imprelio_private.is_trashed(org, 'site', s.id)
        and imprelio_private.can_plan_site(org, s.id)
    ))
$$;
revoke all on function imprelio_private.client_labels(uuid) from public, anon, authenticated;
grant execute on function imprelio_private.client_labels(uuid) to authenticated;

create function public.imprelio_client_options(org uuid)
returns table (id uuid, name text) language sql stable set search_path = '' as $$
  select c.id, c.name from imprelio_private.client_labels(org) c
$$;
revoke all on function public.imprelio_client_options(uuid) from public, anon, authenticated;
grant execute on function public.imprelio_client_options(uuid) to authenticated;

do $$
declare
  entry text;
  definition text;
begin
  foreach entry in array array['public.imprelio_workspace(uuid,text,text,integer,uuid)',
    'public.imprelio_programme_week(uuid,date,uuid)']
  loop
    definition := pg_catalog.pg_get_functiondef(entry::regprocedure);
    execute replace(definition, 'public.clients', 'imprelio_private.client_labels(org)');
  end loop;
end;
$$;
