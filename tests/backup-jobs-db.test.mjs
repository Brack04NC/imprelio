import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { openReferenceSchema } from '../scripts/schema-di-riferimento.mjs';

test('Un solo backup attivo per amministratore e azienda e nessun accesso diretto ai blocchi privati', async t => {
  const db = await openReferenceSchema('202611180043');
  t.after(() => db.close());
  const org = randomUUID();
  const user = randomUUID();
  const job = randomUUID();
  await db.exec(`grant select on storage.objects to anon, authenticated;
    create policy legacy_file_access on storage.objects for select to anon, authenticated using (true);
    insert into storage.objects(bucket_id,name) values ('temporary-backups','part');
    set role service_role;`);
  const add = id => db.query('insert into public.backup_jobs(id,organization_id,user_id,file_name) values($1,$2,$3,$4)', [id,org,user,'export.zip']);
  await add(job);
  await assert.rejects(add(randomUUID()), { code: '23505' });
  await db.query("update public.backup_jobs set state='cancelled' where id=$1", [job]);
  await add(randomUUID());
  for (const role of ['anon','authenticated']) {
    await db.exec('reset role; set role ' + role);
    await assert.rejects(db.query('select * from public.backup_jobs'), { code: '42501' });
    assert.deepEqual((await db.query("select * from storage.objects where bucket_id='temporary-backups'")).rows, []);
  }
});
