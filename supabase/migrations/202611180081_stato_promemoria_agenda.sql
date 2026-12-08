create table imprelio_private.agenda_push_service (
  singleton boolean primary key default true check (singleton),
  checked_at timestamptz not null,
  failed boolean not null,
  last_success_at timestamptz
);

alter table imprelio_private.agenda_push_service enable row level security;
revoke all on imprelio_private.agenda_push_service from public, anon, authenticated, service_role;

-- Only the cron endpoint records a check, including runs with no reminders due.
create function public.imprelio_record_agenda_push_check(succeeded boolean)
returns void language sql security definer set search_path = '' as $$
  insert into imprelio_private.agenda_push_service as status (checked_at, failed, last_success_at)
  values (now(), not succeeded, case when succeeded then now() end)
  on conflict (singleton) do update set
    checked_at = excluded.checked_at,
    failed = excluded.failed,
    last_success_at = coalesce(excluded.last_success_at, status.last_success_at)
  where status.checked_at <= excluded.checked_at;
$$;

revoke all on function public.imprelio_record_agenda_push_check(boolean) from public, anon, authenticated;
grant execute on function public.imprelio_record_agenda_push_check(boolean) to service_role;

create or replace function public.imprelio_pwa_push_preferences(org uuid, device uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  preferences text[];
  service imprelio_private.agenda_push_service%rowtype;
begin
  if not imprelio_private.has_access(org) then
    raise exception 'Azienda non accessibile' using errcode = '42501';
  end if;
  select sub.categories into preferences from public.pwa_push_subscriptions sub
    where sub.organization_id = org and sub.user_id = auth.uid() and sub.device_id = device;
  select * into service from imprelio_private.agenda_push_service where singleton;
  return jsonb_build_object(
    'enabled', coalesce((select enabled from public.pwa_push_settings where organization_id = org), false),
    'subscribed', preferences is not null,
    'categories', coalesce(preferences, array['agenda','workers','vehicles','deadlines']),
    'agendaReminders', jsonb_build_object(
      'state', case
        when service.checked_at is null then 'waiting'
        when service.checked_at < now() - interval '5 minutes' then 'delayed'
        when service.failed then 'failed'
        else 'working'
      end,
      'lastSuccessAt', service.last_success_at
    )
  );
end;
$$;
