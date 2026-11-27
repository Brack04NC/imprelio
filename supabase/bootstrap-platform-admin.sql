-- Eseguire in Supabase SQL Editor dopo la migrazione 023.
-- Per l'account alternativo cambiare l'indirizzo in admin@imprelio.it dopo averlo creato e confermato in Auth.
do $$
declare
  owner_email constant text := 'admin@imprelio.local';
  target uuid;
begin
  if owner_email not in ('admin@imprelio.local', 'admin@imprelio.it') then
    raise exception 'Scegli uno degli indirizzi del proprietario Imprelio.';
  end if;
  if to_regclass('imprelio_private.platform_admins') is null then
    raise exception 'Esegui la migrazione 023 prima di abilitare la supervisione.';
  end if;

  select u.id into strict target
  from auth.users as u
  where lower(btrim(u.email)) = owner_email and u.email_confirmed_at is not null;

  if owner_email = 'admin@imprelio.local' and not exists (
    select 1 from public.organization_members as m
    join public.organizations as o on o.id = m.organization_id
    where m.user_id = target and m.role = 'admin' and m.active and lower(btrim(o.name)) = 'imprelio'
  ) then
    raise exception 'Verifica che l’account demo sia amministratore attivo di Imprelio.';
  end if;

  insert into imprelio_private.platform_admins (user_id, email)
    values (target, owner_email) on conflict do nothing;
  if not exists (
    select 1 from imprelio_private.platform_admins as owner
    where owner.user_id = target and owner.email = owner_email and owner.active
  ) then
    raise exception 'La delega è sospesa o associata a un altro account. Controlla platform_admins.';
  end if;
exception
  when no_data_found or too_many_rows then
    raise exception 'Verifica che esista un solo account confermato per l’indirizzo in Authentication → Users.';
end;
$$;
