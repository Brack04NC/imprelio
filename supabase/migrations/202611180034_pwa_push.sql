create table public.pwa_push_settings (
  organization_id uuid primary key references public.organizations on delete cascade,
  enabled boolean not null default false
);

create table public.pwa_push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  user_id uuid not null,
  device_id uuid not null,
  endpoint text not null check (length(endpoint) <= 2048 and endpoint ~
    '^https://(fcm[.]googleapis[.]com/fcm/send/|(updates[.])?push[.]services[.]mozilla[.]com/wpush/|web[.]push[.]apple[.]com/|[a-z0-9-]+[.]notify[.]windows[.]com/w/).+$'),
  p256dh text not null check (p256dh ~ '^B[A-Za-z0-9_-]{86}$'),
  auth_secret text not null check (auth_secret ~ '^[A-Za-z0-9_-]{22}$'),
  categories text[] not null check (
    cardinality(categories) between 1 and 4 and array_position(categories, null) is null
    and categories <@ array['agenda','workers','vehicles','deadlines']
  ),
  revision uuid not null default gen_random_uuid(),
  scan_after timestamptz not null default now(),
  foreign key (organization_id, user_id) references public.organization_members on delete cascade,
  unique (organization_id, user_id, device_id),
  unique (organization_id, endpoint)
);

create index pwa_push_subscriptions_scan on public.pwa_push_subscriptions (scan_after, id);
create index pwa_push_subscriptions_device on public.pwa_push_subscriptions (user_id, device_id);

create table public.pwa_push_deliveries (
  subscription_id uuid not null references public.pwa_push_subscriptions on delete cascade,
  occurrence text not null check (length(occurrence) between 1 and 240),
  last_attempt_at timestamptz not null default now(),
  attempts smallint not null default 1 check (attempts between 1 and 3),
  lease uuid not null,
  available_at timestamptz not null,
  sent_at timestamptz,
  primary key (subscription_id, occurrence)
);

alter table public.pwa_push_settings enable row level security;
alter table public.pwa_push_subscriptions enable row level security;
alter table public.pwa_push_deliveries enable row level security;
revoke all on public.pwa_push_settings, public.pwa_push_subscriptions, public.pwa_push_deliveries
  from public, anon, authenticated, service_role;

create function public.imprelio_pwa_push_preferences(org uuid, device uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  preferences text[];
begin
  if not imprelio_private.has_access(org) then
    raise exception 'Azienda non accessibile' using errcode = '42501';
  end if;
  select sub.categories into preferences from public.pwa_push_subscriptions sub
    where sub.organization_id = org and sub.user_id = auth.uid() and sub.device_id = device;
  return jsonb_build_object(
    'enabled', coalesce((select enabled from public.pwa_push_settings where organization_id = org), false),
    'subscribed', preferences is not null,
    'categories', coalesce(preferences, array['agenda','workers','vehicles','deadlines'])
  );
end;
$$;

create function public.imprelio_configure_pwa_push(org uuid, enabled boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not imprelio_private.has_access(org, true) then
    raise exception 'Operazione riservata agli amministratori' using errcode = '42501';
  end if;
  insert into public.pwa_push_settings (organization_id, enabled) values (org, enabled)
    on conflict (organization_id) do update set enabled = excluded.enabled;
end;
$$;

create function public.imprelio_subscribe_pwa_push(
  org uuid, device uuid, endpoint text, p256dh text, auth_secret text, categories text[]
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
begin
  if not imprelio_private.has_access(org) or
    not exists (select 1 from public.pwa_push_settings where organization_id = org and enabled) then
    raise exception 'Notifiche push non attive per questa azienda' using errcode = '42501';
  end if;
  if cardinality(categories) is distinct from (select count(distinct category) from unnest(categories) as category) then
    raise exception 'Categorie non valide' using errcode = '22023';
  end if;
  -- Serialize device additions for a member so parallel requests cannot exceed the limit.
  perform 1 from public.organization_members member
    where member.organization_id = org and member.user_id = actor and member.active for update;
  if not found then raise exception 'Azienda non accessibile' using errcode = '42501'; end if;
  delete from public.pwa_push_subscriptions as sub
    where sub.organization_id = org and sub.user_id = actor and sub.device_id <> device
      and sub.endpoint = imprelio_subscribe_pwa_push.endpoint
      and sub.p256dh = imprelio_subscribe_pwa_push.p256dh and sub.auth_secret = imprelio_subscribe_pwa_push.auth_secret;
  if not exists (
    select 1 from public.pwa_push_subscriptions where organization_id = org and user_id = actor and device_id = device
  ) and (
    select count(*) from public.pwa_push_subscriptions where organization_id = org and user_id = actor
  ) >= 12 then
    raise exception 'Numero massimo di dispositivi raggiunto' using errcode = 'PT409';
  end if;
  insert into public.pwa_push_subscriptions (organization_id, user_id, device_id, endpoint, p256dh, auth_secret, categories)
    values (org, actor, device, endpoint, p256dh, auth_secret, categories)
    on conflict (organization_id, user_id, device_id) do update
      set endpoint = excluded.endpoint, p256dh = excluded.p256dh, auth_secret = excluded.auth_secret,
        categories = excluded.categories, revision = gen_random_uuid(), scan_after = now();
end;
$$;

create function public.imprelio_unsubscribe_pwa_push(org uuid, device uuid)
returns void language sql security definer set search_path = '' as $$
  delete from public.pwa_push_subscriptions
    where organization_id = org and user_id = auth.uid() and device_id = device;
$$;

create function public.imprelio_clear_pwa_push(device uuid)
returns void language sql security definer set search_path = '' as $$
  delete from public.pwa_push_subscriptions where user_id = auth.uid() and device_id = device;
$$;

create function public.imprelio_scan_pwa_push(maximum integer)
returns table (id uuid, organization_id uuid, endpoint text, p256dh text, auth_secret text, categories text[], revision uuid)
language sql security definer set search_path = '' as $$
  with work as (
    select sub.id from public.pwa_push_subscriptions sub
    join public.pwa_push_settings settings using (organization_id)
    join public.organization_members member using (organization_id, user_id)
    where settings.enabled and member.active and member.role in ('admin','coordinator') and sub.scan_after <= now()
    order by sub.scan_after, sub.id
    limit greatest(1, least(maximum, 40))
    for update of sub skip locked
  )
  update public.pwa_push_subscriptions sub set scan_after = now() + interval '5 minutes'
    from work where work.id = sub.id
    returning sub.id, sub.organization_id, sub.endpoint, sub.p256dh, sub.auth_secret, sub.categories, sub.revision;
$$;

create function public.imprelio_pwa_push_exclusions(org uuid)
returns table (entity text, id uuid) language sql stable security definer set search_path = '' as $$
  select record.entity, record.id from imprelio_private.trashed_records record
    where record.organization_id = org and record.entity in ('site','operation','worker_deadline');
$$;

create function public.imprelio_claim_pwa_push(
  subscription uuid, expected_revision uuid, dispatch_lease uuid, occurrences text[]
)
returns table (occurrence text) language plpgsql security definer set search_path = '' as $$
begin
  if cardinality(occurrences) not between 1 and 200 then
    raise exception 'Numero di avvisi non valido' using errcode = '22023';
  end if;
  perform 1 from public.pwa_push_subscriptions sub
  join public.pwa_push_settings settings using (organization_id)
  join public.organization_members member using (organization_id, user_id)
  where sub.id = subscription and sub.revision = expected_revision and settings.enabled
    and member.active and member.role in ('admin','coordinator') for update of sub;
  if not found then return; end if;

  return query
  insert into public.pwa_push_deliveries as delivery (subscription_id, occurrence, lease, available_at)
    select subscription, notice, dispatch_lease, now() + interval '5 minutes'
    from (select distinct unnest(occurrences) as notice order by notice) notices
    on conflict on constraint pwa_push_deliveries_pkey do update set
      lease = excluded.lease, available_at = excluded.available_at,
      attempts = delivery.attempts + 1, last_attempt_at = now()
    where delivery.sent_at is null and delivery.attempts < 3 and delivery.available_at <= now()
    returning delivery.occurrence;
end;
$$;

create function public.imprelio_finish_pwa_push(
  subscription uuid, expected_revision uuid, dispatch_lease uuid, outcome text
)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if outcome = 'expired' then
    delete from public.pwa_push_subscriptions where id = subscription and revision = expected_revision;
    return;
  end if;
  if outcome not in ('sent','retry','permanent') then
    raise exception 'Esito non valido' using errcode = '22023';
  end if;
  update public.pwa_push_deliveries
    set sent_at = case when outcome = 'sent' then now() else null end,
      attempts = case when outcome = 'permanent' then 3 else attempts end,
      available_at = now() + interval '20 minutes'
    where subscription_id = subscription and lease = dispatch_lease;
  update public.pwa_push_subscriptions
    set scan_after = now() + case when outcome = 'retry' then interval '20 minutes' else interval '1 hour' end
    where id = subscription and revision = expected_revision;
end;
$$;

revoke all on function public.imprelio_pwa_push_preferences(uuid, uuid),
  public.imprelio_configure_pwa_push(uuid, boolean), public.imprelio_subscribe_pwa_push(uuid, uuid, text, text, text, text[]),
  public.imprelio_unsubscribe_pwa_push(uuid, uuid), public.imprelio_clear_pwa_push(uuid),
  public.imprelio_scan_pwa_push(integer), public.imprelio_claim_pwa_push(uuid, uuid, uuid, text[]),
  public.imprelio_finish_pwa_push(uuid, uuid, uuid, text), public.imprelio_pwa_push_exclusions(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.imprelio_pwa_push_preferences(uuid, uuid),
  public.imprelio_configure_pwa_push(uuid, boolean), public.imprelio_subscribe_pwa_push(uuid, uuid, text, text, text, text[]),
  public.imprelio_unsubscribe_pwa_push(uuid, uuid), public.imprelio_clear_pwa_push(uuid) to authenticated;
grant execute on function public.imprelio_scan_pwa_push(integer), public.imprelio_claim_pwa_push(uuid, uuid, uuid, text[]),
  public.imprelio_finish_pwa_push(uuid, uuid, uuid, text), public.imprelio_pwa_push_exclusions(uuid) to service_role;
