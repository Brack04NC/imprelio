import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist';

test('I link esterni verificano azienda, creatore, scadenza, revoca e cestino senza esporre il token', async t => {
  const db = new PGlite({ extensions: { btree_gist } });
  t.after(() => db.close());
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create schema auth;
    create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    grant usage on schema auth to authenticated, anon;
    create schema storage;
    create table storage.buckets (
      id text primary key, name text not null, public boolean, file_size_limit bigint, allowed_mime_types text[]
    );
    create table storage.objects (
      bucket_id text not null references storage.buckets,
      name text not null, metadata jsonb, primary key (bucket_id, name)
    );
    alter table storage.objects enable row level security;
  `);
  const folder = new URL('../supabase/migrations/', import.meta.url);
  const prerequisites = (await readdir(folder)).filter(name => name.endsWith('.sql') && name < '202611180016').sort();
  for (const name of [...prerequisites, '202611180017_archivio_documenti.sql', '202611180018_cestino_rls.sql',
    '202611180019_cestino_documenti.sql', '202611180025_condivisioni_documenti.sql']) {
    await db.exec(await readFile(new URL(name, folder), 'utf8'));
  }

  const [org, otherOrg, owner, colleague, admin, outsider, file, unfinished, otherFile, client, site] = Array.from({ length: 11 }, randomUUID);
  await db.query("insert into public.organizations values ($1,'Una'),($2,'Due')", [org, otherOrg]);
  await db.query(`insert into auth.users values ($1,'a@example.test',now()),($2,'b@example.test',now()),
    ($3,'c@example.test',now()),($4,'d@example.test',now())`, [owner, colleague, admin, outsider]);
  await db.query(`insert into public.organization_members values
    ($1,$3,'a@example.test','coordinator',true), ($1,$4,'b@example.test','coordinator',true),
    ($1,$5,'c@example.test','admin',true), ($2,$6,'d@example.test','admin',true)`, [org, otherOrg, owner, colleague, admin, outsider]);
  await db.query("insert into public.clients (organization_id,id,name) values ($1,$2,'Cliente')", [org, client]);
  await db.query(`insert into public.sites (organization_id,id,client_id,name,city,status)
    values ($1,$2,$3,'Cantiere','Roma','active')`, [org, site, client]);
  const extraction = JSON.stringify({ kind: 'invoice', status: 'extracted', fields: {
    title: 'Fattura', number: '123', date: '2026-11-01', issuer: 'Impresa', recipient: 'Cliente', total: '420.00',
    currency: 'EUR', text: 'Dati riservati di verifica',
  } });
  await db.query(`insert into public.document_imports (organization_id,id,kind,file_name,mime_type,size_bytes,site_id,created_by,uploaded_at,extraction)
    values ($1,$3,'invoice','Fattura.jpeg','image/jpeg',37,$8,$6,now(),$9),
      ($1,$4,'invoice','In lavorazione.pdf','application/pdf',42,$8,$6,null,null),
      ($2,$5,'invoice','Riservato.pdf','application/pdf',53,null,$7,now(),$9)`,
  [org, otherOrg, file, unfinished, otherFile, owner, outsider, site, extraction]);
  await db.query(`insert into public.estimate_pdf_files (organization_id,id,site_id,file_name,size_bytes,uploaded_at)
    values ($1,$2,$3,'Computo originale.pdf',86,now())`, [org, file, site]);

  const signIn = async user => {
    await db.exec('set role authenticated');
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [user]);
  };
  const hash = token => createHash('sha256').update(token).digest('hex');
  const secret = randomBytes(32).toString('base64url');
  const digest = hash(secret);
  const pdfDigest = hash(randomBytes(32));
  const secondDigest = hash(randomBytes(32));
  const rpc = async (sql, values) => (await db.query(sql, values)).rows[0].value;
  const create = (organization, source, id, value = digest, hours = 168) => rpc(
    'select public.imprelio_create_document_share($1,$2,$3,$4,$5) as value', [organization, source, id, value, hours],
  );
  const list = (organization = org, source = 'intake', id = file) => db.query(
    'select id from public.imprelio_list_document_shares($1,$2,$3) order by id', [organization, source, id],
  ).then(result => result.rows.map(row => row.id));
  const resolve = value => rpc('select public.imprelio_resolve_document_share($1) as value', [value]);
  const revoke = (organization, id) => rpc('select public.imprelio_revoke_document_share($1,$2) as value', [organization, id]);
  await signIn(owner);
  await assert.rejects(create(otherOrg, 'intake', otherFile), { code: '42501' });
  await assert.rejects(create(org, 'intake', otherFile), { code: 'P0002' });
  await assert.rejects(create(org, 'intake', unfinished), { code: 'P0002' });
  await assert.rejects(create(org, 'intake', file, secret), { code: '22023' });
  await assert.rejects(create(org, 'intake', file, digest, 1000), { code: '22023' });
  const shared = await create(org, 'intake', file);
  const pdf = await create(org, 'estimate-pdf', file, pdfDigest, 24);
  const renewable = await create(org, 'intake', file, secondDigest);
  assert.deepEqual(Object.keys(shared).sort(), ['created_at', 'expires_at', 'id', 'revoked_at']);
  assert.equal(Date.parse(shared.expires_at) - Date.parse(shared.created_at), 168 * 60 * 60 * 1000);
  assert.equal(Date.parse(pdf.expires_at) - Date.parse(pdf.created_at), 24 * 60 * 60 * 1000);
  assert.deepEqual(await list(), [shared.id, renewable.id].sort());
  assert.deepEqual(await list(org, 'estimate-pdf'), [pdf.id]);
  await assert.rejects(resolve(digest), { code: '42501' });
  await assert.rejects(db.query('select token_digest from imprelio_private.document_shares'), { code: '42501' });

  await db.exec('set role anon');
  await assert.rejects(resolve(digest), { code: '42501' });
  await assert.rejects(create(org, 'intake', file), { code: '42501' });
  await db.exec('set role service_role');
  await assert.rejects(db.query('select token_digest from imprelio_private.document_shares'), { code: '42501' });
  const intake = await resolve(digest);
  assert.deepEqual(intake, { organization_id: org, source: 'intake', document_id: file, file_name: 'Fattura.jpeg',
    mime_type: 'image/jpeg', size_bytes: 37, expires_at: shared.expires_at });
  assert.equal((await resolve(pdfDigest)).mime_type, 'application/pdf');
  assert.equal(await resolve(hash(randomBytes(32))), null);
  assert.equal(await resolve(secret), null);

  await signIn(colleague);
  assert.deepEqual(await list(), []);
  await assert.rejects(revoke(org, shared.id), { code: 'P0002' });
  await signIn(outsider);
  await assert.rejects(list(), { code: '42501' });
  await assert.rejects(revoke(org, shared.id), { code: '42501' });
  await assert.rejects(revoke(otherOrg, shared.id), { code: 'P0002' });

  await db.exec('reset role');
  const { rows: [stored] } = await db.query('select token_digest from imprelio_private.document_shares where id = $1', [shared.id]);
  assert.equal(stored.token_digest, digest);
  assert.equal(stored.token_digest.includes(secret), false);
  await db.query('update public.organization_members set active = false where organization_id = $1 and user_id = $2', [org, owner]);
  await db.exec('set role service_role');
  assert.equal(await resolve(digest), null);
  assert.equal(await resolve(pdfDigest), null);
  await signIn(admin);
  const revoked = await revoke(org, shared.id);
  assert.ok(revoked.revoked_at);
  assert.deepEqual(await revoke(org, shared.id), revoked);
  assert.deepEqual(await list(), [renewable.id]);
  await db.exec('reset role');
  await db.query('update public.organization_members set active = true where organization_id = $1 and user_id = $2', [org, owner]);
  await db.exec('set role service_role');
  assert.equal(await resolve(digest), null);
  assert.ok(await resolve(secondDigest));
  assert.ok(await resolve(pdfDigest));

  const trash = (kind, target, action) => rpc('select public.imprelio_trash_write($1,$2,$3,$4) as value', [org, kind, target, action]);
  await signIn(owner);
  await trash('site', site, 'delete');
  await assert.rejects(create(org, 'intake', file, hash(randomBytes(32))), { code: 'P0002' });
  await db.exec('set role service_role');
  assert.equal(await resolve(secondDigest), null);
  assert.equal(await resolve(pdfDigest), null);
  await signIn(owner);
  await trash('site', site, 'restore');
  await trash('document_import', file, 'delete');
  await db.exec('set role service_role');
  assert.equal(await resolve(secondDigest), null);
  assert.ok(await resolve(pdfDigest));
  await signIn(owner);
  await trash('document_import', file, 'restore');
  await trash('estimate_pdf', file, 'delete');
  await db.exec('set role service_role');
  assert.ok(await resolve(secondDigest));
  assert.equal(await resolve(pdfDigest), null);
  await db.exec('reset role');
  await db.query(`update imprelio_private.document_shares set created_at = now() - interval '200 hours',
    expires_at = now() - interval '32 hours' where id = $1`, [renewable.id]);
  await db.exec('set role service_role');
  assert.equal(await resolve(secondDigest), null);
  await signIn(owner);
  assert.deepEqual(await list(), []);
  assert.ok((await revoke(org, renewable.id)).revoked_at);
});
