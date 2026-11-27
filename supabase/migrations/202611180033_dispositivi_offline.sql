create table public.pwa_offline_policies (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  enabled boolean not null default false,
  revision uuid not null default gen_random_uuid()
);

create table public.pwa_offline_devices (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  user_id uuid not null,
  browser_hash text not null check (browser_hash ~ '^[0-9a-f]{64}$'),
  label text not null check (char_length(label) between 1 and 80 and label !~ '[[:cntrl:]]'),
  state text not null default 'pending' check (state in ('pending', 'approved', 'revoked')),
  requested_at timestamptz not null default now(),
  revision uuid not null default gen_random_uuid(),
  foreign key (organization_id, user_id) references public.organization_members(organization_id, user_id) on delete cascade
);

create index pwa_offline_devices_company_user on public.pwa_offline_devices(organization_id, user_id);

alter table public.pwa_offline_policies enable row level security;
alter table public.pwa_offline_devices enable row level security;
revoke all on public.pwa_offline_policies, public.pwa_offline_devices from public, anon, authenticated;
grant select on public.pwa_offline_policies, public.pwa_offline_devices to authenticated;

create policy pwa_offline_policy_read on public.pwa_offline_policies for select to authenticated
  using (imprelio_private.has_access(organization_id, false));
create policy pwa_offline_device_read on public.pwa_offline_devices for select to authenticated
  using (imprelio_private.has_access(organization_id, false)
    and (user_id = (select auth.uid()) or imprelio_private.has_access(organization_id, true)));

create function public.imprelio_pwa_offline_manage(org uuid, operation text, device uuid default null,
  device_label text default null, device_hash text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  admin boolean := imprelio_private.has_access(org, true);
  enabled boolean;
  affected uuid;
begin
  if not imprelio_private.has_access(org, false) then
    raise exception 'Azienda non accessibile' using errcode = '42501';
  end if;

  if operation in ('enable', 'disable') then
    if not admin then raise exception 'Operazione riservata agli amministratori' using errcode = '42501'; end if;
    insert into public.pwa_offline_policies as p(organization_id, enabled)
      values (org, operation = 'enable')
      on conflict (organization_id) do update set enabled = excluded.enabled, revision = gen_random_uuid()
        where p.enabled is distinct from excluded.enabled;
    if operation = 'disable' then
      update public.pwa_offline_devices set state = 'revoked', revision = gen_random_uuid()
        where organization_id = org and state <> 'revoked';
    end if;
    return null;
  end if;

  select p.enabled into enabled from public.pwa_offline_policies as p where p.organization_id = org for update;
  if operation in ('request', 'approve') and enabled is distinct from true then
    raise exception 'Consultazione offline disattivata' using errcode = '42501';
  end if;

  if operation = 'request' then
    select d.id into affected from public.pwa_offline_devices as d
      where d.organization_id = org and d.user_id = actor and d.browser_hash = device_hash and d.state <> 'revoked';
    if affected is not null then return affected; end if;
    if (select count(*) from public.pwa_offline_devices where organization_id = org
        and user_id = actor and state <> 'revoked') >= 10 then
      raise exception 'Rimuovi un dispositivo prima di registrarne un altro' using errcode = '22023';
    end if;
    insert into public.pwa_offline_devices (organization_id, user_id, label, browser_hash)
      values (org, actor, btrim(device_label), device_hash) returning id into affected;
  elsif operation = 'approve' and admin then
    update public.pwa_offline_devices as d set state = 'approved', revision = gen_random_uuid()
      where d.organization_id = org and d.id = device and d.state = 'pending'
        and exists (
          select 1 from public.organization_members as m
          where m.organization_id = org and m.user_id = d.user_id and m.active
        )
      returning d.id into affected;
  elsif operation = 'revoke' then
    update public.pwa_offline_devices as d set state = 'revoked', revision = gen_random_uuid()
      where d.organization_id = org and d.id = device and d.state <> 'revoked' and (d.user_id = actor or admin)
      returning d.id into affected;
  else
    raise exception 'Operazione non consentita' using errcode = '42501';
  end if;

  if affected is null then raise exception 'Dispositivo non disponibile' using errcode = 'P0002'; end if;
  return affected;
end;
$$;

revoke all on function public.imprelio_pwa_offline_manage(uuid,text,uuid,text,text) from public, anon, authenticated, service_role;
grant execute on function public.imprelio_pwa_offline_manage(uuid,text,uuid,text,text) to authenticated;
