-- Send recovery mail to the confirmed Auth address of the selected membership.
create function public.imprelio_member_password_recovery_email(org uuid, member uuid)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := (select auth.uid());
begin
  if not imprelio_private.has_access(org, true) or not exists (
    select from auth.users as operator
    where operator.id = actor and operator.email_confirmed_at is not null
      and (operator.banned_until is null or operator.banned_until <= now())
  ) then
    raise exception 'Operazione riservata agli amministratori attivi dell’azienda.' using errcode = '42501';
  end if;

  return (
    select lower(btrim(account.email))
    from public.organization_members as membership
    join auth.users as account on account.id = membership.user_id
    where membership.organization_id = org and membership.user_id = member and membership.active
      and membership.user_id <> actor and membership.role <> 'admin'
      and account.email_confirmed_at is not null and (account.banned_until is null or account.banned_until <= now())
      and imprelio_private.valid_share_recipient(lower(btrim(account.email)))
      and lower(btrim(account.email)) not like '%.local'
      and lower(btrim(account.email)) <> 'admin@imprelio.it'
      and not exists (select from imprelio_private.platform_admins as owner where owner.user_id = account.id)
  );
end;
$$;

revoke all on function public.imprelio_member_password_recovery_email(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.imprelio_member_password_recovery_email(uuid, uuid) to authenticated;
