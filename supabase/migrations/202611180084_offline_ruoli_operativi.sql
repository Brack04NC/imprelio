alter policy pwa_offline_policy_read on public.pwa_offline_policies
  using (imprelio_private.can_plan(organization_id));

alter policy pwa_offline_device_read on public.pwa_offline_devices
  using (imprelio_private.can_plan(organization_id)
    and (user_id = (select auth.uid()) or imprelio_private.has_access(organization_id, true)));

-- Keep the existing per-company lock and device approval and revocation rules.
do $$
declare
  previous text := pg_catalog.pg_get_functiondef('public.imprelio_pwa_offline_manage(uuid,text,uuid,text,text)'::regprocedure);
  definition text;
begin
  definition := replace(previous, 'if not imprelio_private.has_access(org, false) then',
    'if not imprelio_private.can_plan(org) then');
  definition := replace(definition,
    'where m.organization_id = org and m.user_id = d.user_id and m.active',
    'where m.organization_id = org and m.user_id = d.user_id and m.active
            and m.role in (''admin'', ''coordinator'', ''site_manager'', ''foreman'')');
  if previous = definition or strpos(definition, 'if not imprelio_private.can_plan(org) then') = 0
    or strpos(definition, 'and m.role in (''admin'', ''coordinator'', ''site_manager'', ''foreman'')') = 0 then
    raise exception 'Definizione di imprelio_pwa_offline_manage inattesa';
  end if;
  execute definition;
end;
$$;
