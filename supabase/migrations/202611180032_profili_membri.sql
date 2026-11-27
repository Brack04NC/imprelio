alter table public.organization_members
  add column profile_alias text,
  add column profile_icon text not null default 'initials',
  add constraint organization_members_profile_alias_check check (
    length(profile_alias) between 1 and 60 and profile_alias !~ '^[[:space:]]|[[:space:]]$|[[:cntrl:]]'
  ),
  add constraint organization_members_profile_icon_check check (
    profile_icon in ('initials', 'user', 'hard-hat', 'briefcase', 'building', 'truck', 'clipboard', 'shield')
  );

create function public.imprelio_save_member_profile(org uuid, member_id uuid, profile_alias text, profile_icon text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  display_alias text;
begin
  if not imprelio_private.has_access(org, true) then
    raise exception 'Personalizzazione riservata agli amministratori aziendali' using errcode = '42501';
  end if;
  if profile_alias ~ '[[:cntrl:]]' then
    raise exception 'L’alias contiene caratteri di controllo' using errcode = '22023';
  end if;
  display_alias := regexp_replace(profile_alias, '^[[:space:]]+|[[:space:]]+$', '', 'g');
  update public.organization_members as member
    set profile_alias = display_alias, profile_icon = imprelio_save_member_profile.profile_icon
    where member.organization_id = org and member.user_id = member_id;
  if not found then raise exception 'Membro non presente in questa azienda' using errcode = 'P0002'; end if;
exception when check_violation or not_null_violation then
  raise exception 'Inserisci un alias di massimo 60 caratteri oppure rimuovilo e scegli un’icona valida' using errcode = '22023';
end;
$$;
revoke all on function public.imprelio_save_member_profile(uuid,uuid,text,text) from public, anon, authenticated, service_role;
grant execute on function public.imprelio_save_member_profile(uuid,uuid,text,text) to authenticated;
