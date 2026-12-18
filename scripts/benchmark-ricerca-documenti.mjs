import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';
import { referenceMigrations } from './schema-di-riferimento.mjs';

// Benchmark on a disposable container with no network. Fixtures contain only synthetic data.
const image = 'postgres:17-alpine';
const container = 'imprelio-ricerca-' + randomUUID().slice(0, 12);
const company = '10000000-0000-4000-8000-000000000001';
const otherCompany = '10000000-0000-4000-8000-000000000002';
const ownSourcePrefix = '30000000-0000-4000-8000-';
const foreignSourcePrefix = '40000000-0000-4000-8000-';
const users = Array.from({ length: 10 }, (_, index) =>
  '20000000-0000-4000-8000-' + String(index + 1).padStart(12, '0'));
const volumes = process.argv.slice(2).length ? process.argv.slice(2).map(Number) : [10_000, 50_000];
assert.ok(volumes.every(volume => Number.isInteger(volume) && volume >= 100 && volume <= 50_000));
volumes.sort((left, right) => left - right);
const migrations = await Promise.all((await referenceMigrations())
  .map(async name => ({ name, sql: await readFile(new URL('../supabase/migrations/' + name, import.meta.url), 'utf8') })));
const searchMigration = migrations.find(migration => migration.name.startsWith('202611180088_'));
console.log(JSON.stringify({
  lastMigration: migrations.at(-1).name,
  documentSearchMigrationSha256: createHash('sha256').update(searchMigration.sql).digest('hex'),
}));

function command(program, args, input = '') {
  return new Promise((resolve, reject) => {
    const process = spawn(program, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    process.stdin.on('error', () => {}); // The process may exit before reading all input.
    const stdout = [];
    const stderr = [];
    process.stdout.on('data', chunk => stdout.push(chunk));
    process.stderr.on('data', chunk => stderr.push(chunk));
    process.on('error', reject);
    process.on('close', code => {
      if (code !== 0) reject(new Error(program + ' terminato con codice ' + code + '\n' + Buffer.concat(stderr)));
      else resolve(Buffer.concat(stdout).toString().trim());
    });
    process.stdin.end(input);
  });
}

function sql(query) {
  return command('docker', ['exec', '-i', container, 'psql', '-XAtq', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1'], query);
}

const setup = `
  create role anon;
  create role authenticated;
  create role service_role bypassrls;
  create schema auth;
  create table auth.users (
    id uuid primary key, email text, email_confirmed_at timestamptz, raw_app_meta_data jsonb,
    banned_until timestamptz, encrypted_password text, raw_user_meta_data jsonb, last_sign_in_at timestamptz
  );
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
  $$;
  grant usage on schema auth to anon, authenticated;
  create schema storage;
  create table storage.buckets (
    id text primary key, name text not null, public boolean, file_size_limit bigint, allowed_mime_types text[]
  );
  create table storage.objects (
    bucket_id text not null references storage.buckets, name text not null, metadata jsonb, primary key (bucket_id, name)
  );
  alter table storage.objects enable row level security;
  grant usage on schema storage to anon, authenticated;
`;

function fixtureDocuments(organization, first, last) {
  const sourcePrefix = organization === company ? ownSourcePrefix : foreignSourcePrefix;
  return `
    -- Populate the same registry projection in one batch to keep setup time out of the measurement.
    alter table public.document_imports disable trigger document_registry_from_intake;
    with sources as (
      select n, ('${sourcePrefix}' || lpad(n::text, 12, '0'))::uuid as id from generate_series(${first}, ${last}) n
    )
    insert into public.document_imports
      (organization_id, id, created_by, kind, file_name, mime_type, size_bytes, created_at, uploaded_at, extraction)
    select '${organization}', id, '${users[0]}', 'other', 'Documento sintetico ' || n || '.pdf',
      'application/pdf', 14000, now() - make_interval(secs => n), now(),
      '{"kind":"other","status":"unreadable","fields":{"title":"","number":"","date":"","issuer":"","recipient":"","total":"","currency":"","text":""}}'
    from sources;
    alter table public.document_imports enable trigger document_registry_from_intake;
    insert into public.document_registry (organization_id, source, source_id, kind, site_id, file_name, mime_type,
      size_bytes, uploaded_by, uploaded_at, record_date, created_at, updated_at, archived,
      operational_status, base_title, structured, status)
    select organization_id, source, source_id, kind, site_id, file_name, mime_type, size_bytes, uploaded_by, uploaded_at,
      record_date, created_at, updated_at, archived, operational_status, base_title, structured, status
    from imprelio_private.document_source_rows where organization_id = '${organization}' and source = 'intake'
    on conflict (organization_id, source, source_id) do nothing;
    insert into public.document_content (organization_id, document_id, page_number, native_text, ocr_text)
    select r.organization_id, r.id, page.n,
      'Codice connettore-' || lpad(split_part(split_part(r.file_name, ' ', 3), '.', 1), 9, '0') || '.pdf ' ||
        repeat('Verifica ponteggio e materiale, controllo del piano e delle misure. ', 22),
      case when page.n = 2 then repeat('Trascrizione ponteggio, libretto e voci di misura. ', 12) else '' end
    from public.document_registry r cross join generate_series(1,2) page(n)
    where r.organization_id = '${organization}'
      and split_part(split_part(r.file_name, ' ', 3), '.', 1)::int between ${first} and ${last};
    analyze;
  `;
}

function searchSql(user, term) {
  return `
    set role authenticated;
    set request.jwt.claim.sub = '${user}';
    set statement_timeout = '70s';
    \\o /dev/null
    select pg_sleep_until(:'start_at'::timestamptz);
    \\o
    with elapsed as materialized (select clock_timestamp() as start_at),
    response as materialized (
      select public.imprelio_search_documents('${company}', '${term}', '{}'::jsonb, 1) payload, start_at from elapsed
    )
    select json_build_object('ms', extract(epoch from clock_timestamp() - start_at) * 1000,
      'startMs', extract(epoch from start_at) * 1000,
      'bytes', octet_length(payload::text), 'hits', jsonb_array_length(payload->'results'),
      'has_more', payload->'has_more', 'scope_ok', not exists (
        select from jsonb_array_elements(payload->'results') result
        where not coalesce(result->>'source_id' like '${ownSourcePrefix}%', false)
      )) from response;
`;
}

async function searches(terms, expected) {
  const runner = [
    'set -eu',
    'cd "$(mktemp -d)"',
    'start_at=$(psql -XAtq -U postgres -c "select clock_timestamp() + interval \'400 milliseconds\'")',
    'children=',
    ...terms.flatMap((term, index) => [
      `psql -XAtq -U postgres -v ON_ERROR_STOP=1 -v start_at="$start_at" > query-${index}.json <<'QUERY' &`,
      searchSql(users[index], term),
      'QUERY',
      'children="$children $!"',
    ]),
    'for child in $children; do wait "$child"; done',
    'cat query-*.json',
  ].join('\n');
  const raw = await command('docker', ['exec', '-i', container, 'sh'], runner);
  const records = raw.split('\n').map(line => JSON.parse(line));
  assert.equal(records.length, terms.length);
  for (const record of records) {
    assert.equal(record.hits, expected);
    assert.equal(record.has_more, expected === 12);
    assert.ok(record.scope_ok);
    assert.ok(record.bytes <= 64 * 1024);
  }
  return records;
}

function stats(records) {
  const sorted = records.map(record => record.ms).sort((left, right) => left - right);
  const start = records.map(record => record.startMs);
  return { queries: sorted.length, startSkewMs: Math.round(Math.max(...start) - Math.min(...start)),
    medianMs: Math.round(sorted[Math.floor(sorted.length / 2)]),
    p95Ms: Math.round(sorted[Math.ceil(sorted.length * 0.95) - 1]),
    maxBytes: Math.max(...records.map(record => record.bytes)) };
}

await command('docker', ['run', '--detach', '--rm', '--network', 'none', '--name', container,
  '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', image, 'postgres', '-c', 'listen_addresses=']);
try {
  for (let attempt = 0; ; attempt++) {
    try {
      await command('docker', ['exec', container, 'pg_isready', '-q', '-U', 'postgres']);
      // The entrypoint briefly runs a temporary server during initialization.
      if ((await command('docker', ['exec', container, 'cat', '/proc/1/comm'])) === 'postgres') break;
    } catch (error) {
      if (attempt === 99) throw error;
    }
    if (attempt === 99) throw new Error('Avvio PostgreSQL non completato.');
    await sleep(200);
  }
  console.log(await sql('select version();'));
  await sql(setup + migrations.map(migration => '\n-- ' + migration.name + '\n' + migration.sql).join('\n'));
  await sql(`
    insert into public.organizations (id,name) values ('${company}','Azienda di prova'),('${otherCompany}','Azienda separata');
    insert into auth.users (id,email,email_confirmed_at) values
      ${users.map((user, index) => "('" + user + "','profilo-" + index + "@example.test',now())").join(',')};
    insert into public.organization_members (organization_id,user_id,email,role,active)
      select '${company}',id,email,'accounting',true from auth.users;
    ${fixtureDocuments(otherCompany, 1, 100)}
  `);
  let previous = 0;
  for (const volume of volumes) {
    const started = performance.now();
    await sql(fixtureDocuments(company, previous + 1, volume));
    previous = volume;
    console.log(JSON.stringify({ documents: volume, pages: volume * 2, foreignDocuments: 100,
      seedMs: Math.round(performance.now() - started) }));
    for (const parallel of [1, users.length]) {
      for (const mode of ['ordinary', 'broad', 'broadMetadata', 'list']) {
        const broad = mode === 'broad' || mode === 'broadMetadata';
        const terms = Array.from({ length: parallel }, (_, index) => mode === 'ordinary'
            ? 'connettore-' + String(volume - index).padStart(9, '0') + '.pdf'
            : mode === 'broad' ? 'ponteggio' : mode === 'broadMetadata' ? 'documento' : '');
        const records = await searches(terms, mode === 'ordinary' ? 1 : 12);
        const metrics = stats(records);
        const targetMs = broad ? 2000 : 1000;
        console.log(JSON.stringify({ documents: volume, sessions: parallel, mode, ...metrics,
          targetMs, meetsTarget: metrics.p95Ms <= targetMs }));
      }
    }
  }
} finally {
  await command('docker', ['stop', container]);
}
