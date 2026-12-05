-- Crea prima i due segreti in Supabase Vault. Il valore del secondo deve
-- coincidere con CRON_SECRET di Production su Vercel.
-- imprelio_reminders_site_url = https://app.imprelio.it
-- imprelio_reminders_cron_secret = configurare in Vault

begin;

do $$
begin
  if to_regclass('vault.decrypted_secrets') is null then
    raise exception 'Configura Supabase Vault prima di attivare i promemoria.';
  end if;
  if not exists (
    select 1 from vault.decrypted_secrets
    where name = 'imprelio_reminders_site_url'
      and decrypted_secret ~ '^https://[a-zA-Z0-9.-]+/?$'
  ) then
    raise exception 'Salva in Vault la variabile imprelio_reminders_site_url con il dominio HTTPS di Imprelio.';
  end if;
  if not exists (
    select 1 from vault.decrypted_secrets
    where name = 'imprelio_reminders_cron_secret'
      and length(decrypted_secret) >= 32
  ) then
    raise exception 'Salva in Vault la variabile imprelio_reminders_cron_secret con il valore di CRON_SECRET.';
  end if;
end;
$$;

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

select cron.schedule(
  'imprelio-promemoria-agenda',
  '* * * * *',
  $job$
  select net.http_get(
    url := rtrim(site.decrypted_secret, '/') || '/api/pwa/push/reminders',
    headers := jsonb_build_object('Authorization', 'Bearer ' || secret.decrypted_secret),
    timeout_milliseconds := 55000
  )
  from vault.decrypted_secrets as site
  cross join vault.decrypted_secrets as secret
  where site.name = 'imprelio_reminders_site_url'
    and secret.name = 'imprelio_reminders_cron_secret'
    and site.decrypted_secret ~ '^https://[a-zA-Z0-9.-]+/?$'
    and length(secret.decrypted_secret) >= 32;
  $job$
) as job_id;

commit;
