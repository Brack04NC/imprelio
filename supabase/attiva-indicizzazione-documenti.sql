-- Pianificazione opzionale per elaborare la coda ogni cinque minuti.
-- Usa il dominio e il segreto già configurati in Supabase Vault per i promemoria.
begin;

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

do $$
begin
  if to_regclass('vault.decrypted_secrets') is null then
    raise exception 'Configura Supabase Vault prima di pianificare l’indicizzazione.';
  end if;
  if not exists (select from vault.decrypted_secrets
    where name = 'imprelio_reminders_site_url' and decrypted_secret ~ '^https://[a-zA-Z0-9.-]+/?$') then
    raise exception 'Salva il dominio HTTPS in imprelio_reminders_site_url.';
  end if;
  if not exists (select from vault.decrypted_secrets
    where name = 'imprelio_reminders_cron_secret' and length(decrypted_secret) >= 32) then
    raise exception 'Configura in Vault il segreto del cron.';
  end if;
end;
$$;

select cron.schedule('imprelio-indicizzazione-documenti', '*/5 * * * *', $job$
  select net.http_get(
    url := rtrim(site.decrypted_secret, '/') || '/api/document-index-cron',
    headers := jsonb_build_object('Authorization', 'Bearer ' || secret.decrypted_secret),
    timeout_milliseconds := 55000
  )
  from vault.decrypted_secrets as site
  cross join vault.decrypted_secrets as secret
  where site.name = 'imprelio_reminders_site_url' and site.decrypted_secret ~ '^https://[a-zA-Z0-9.-]+/?$'
    and secret.name = 'imprelio_reminders_cron_secret' and length(secret.decrypted_secret) >= 32;
$job$) as job_id;

commit;
