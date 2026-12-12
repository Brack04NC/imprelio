-- Auth credentials apply to the entire account, even when the supervisor is viewing one company.
create function imprelio_private.demo_password_targets(org uuid, subject uuid)
returns table (user_id uuid, email text, password_configured boolean)
language sql stable set search_path = '' as $$
  select account.id, account.email::text,
    nullif(account.encrypted_password, '') is not null
      and (account.raw_user_meta_data->'imprelio_password_pending') is distinct from 'true'::jsonb
      -- GoTrue may set a random password hash on creation even when no password was supplied.
      and (account.last_sign_in_at is not null
        or (account.raw_user_meta_data->'imprelio_demo_password_configured') is not distinct from 'true'::jsonb)
  from public.organization_members as member
  join public.organizations as company on company.id = member.organization_id
  join auth.users as account on account.id = member.user_id
  where member.organization_id = org and member.active
    and (subject is null or account.id = subject)
    and account.email_confirmed_at is not null and nullif(btrim(account.email), '') is not null
    and (account.banned_until is null or account.banned_until <= now())
    and lower(btrim(account.email)) not like '%@imprelio.local'
    and lower(btrim(account.email)) <> 'admin@imprelio.it'
    and not exists (select from imprelio_private.platform_admins as owner where owner.user_id = account.id)
    and (account.raw_app_meta_data->'imprelio_demo' = 'true'::jsonb
      or (lower(btrim(company.name)), lower(btrim(account.email))) in (
        ('ponteggi srls', 'ponteggisrls@imprelio.it'),
        ('ponteggi tubolari', 'ponteggitubolari@imprelio.it')
      ))
    and not exists (
      select from public.organization_members as other
      where other.user_id = account.id and other.organization_id <> org
    )
    and not exists (
      select from public.invitations as other
      where other.email = lower(btrim(account.email)) and other.organization_id <> org and other.expires_at > now()
    );
$$;
revoke all on function imprelio_private.demo_password_targets(uuid, uuid) from public, anon, authenticated;

create function public.imprelio_platform_demo_password_targets(org uuid)
returns table (user_id uuid, email text, password_configured boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.imprelio_platform_access() or not exists (
    select from auth.users as owner where owner.id = (select auth.uid())
      and lower(btrim(owner.email)) in ('admin@imprelio.local', 'admin@imprelio.it')
      and (owner.banned_until is null or owner.banned_until <= now())
  ) then
    raise exception 'Accesso riservato al proprietario di Imprelio.' using errcode = '42501';
  end if;
  return query select target.user_id, target.email, target.password_configured
    from imprelio_private.demo_password_targets(org, null) as target
    where target.user_id <> (select auth.uid()) order by lower(target.email), target.user_id;
end;
$$;

create function public.imprelio_demo_password_self_eligible(org uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select from imprelio_private.demo_password_targets(org, (select auth.uid())) as target
    where target.user_id = (select auth.uid())
  );
$$;

revoke all on function public.imprelio_platform_demo_password_targets(uuid),
  public.imprelio_demo_password_self_eligible(uuid) from public, anon, authenticated;
grant execute on function public.imprelio_platform_demo_password_targets(uuid),
  public.imprelio_demo_password_self_eligible(uuid) to authenticated;
