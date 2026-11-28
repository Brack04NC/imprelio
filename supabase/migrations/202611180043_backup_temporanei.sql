-- Blocs are smaller than the Storage per-file limit, including on small projects.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('temporary-backups', 'temporary-backups', false, 4194304, array['application/octet-stream'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy backup_chunks_private on storage.objects as restrictive for all to anon, authenticated
  using (bucket_id <> 'temporary-backups') with check (bucket_id <> 'temporary-backups');

-- Keep metadata until the Storage objects have been removed, even after a user or organisation is deleted.
create table public.backup_jobs (
  id uuid primary key,
  organization_id uuid not null,
  user_id uuid not null,
  state text not null default 'running' check (state in ('running','ready','failed','cancelled')),
  file_name text not null,
  processed integer not null default 0 check (processed >= 0),
  total integer not null default 0 check (total >= 0),
  chunks integer not null default 0 check (chunks >= 0),
  size_bytes bigint not null default 0 check (size_bytes >= 0),
  missing integer not null default 0 check (missing >= 0),
  unavailable integer not null default 0 check (unavailable >= 0),
  expires_at timestamptz not null default (now() + interval '5 minutes'),
  created_at timestamptz not null default now()
);
create index backup_jobs_expiry on public.backup_jobs (expires_at);
create unique index backup_jobs_one_running on public.backup_jobs (organization_id,user_id) where state = 'running';
alter table public.backup_jobs enable row level security;
revoke all on public.backup_jobs from public, anon, authenticated;
grant select, insert, update, delete on public.backup_jobs to service_role;
