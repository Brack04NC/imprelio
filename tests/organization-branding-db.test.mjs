import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { openReferenceSchema } from '../scripts/schema-di-riferimento.mjs';

// Pixel WebP lossless generato con Sharp, senza metadati.
const prefix = 'data:image/webp;base64,';
const logo = prefix + 'UklGRhwAAABXRUJQVlA4TBAAAAAvAAAAAAfQu/5H/wMR0f8A';

test('Il marchio nella navigazione è leggibile dai membri e modificabile dagli amministratori della sola azienda', async t => {
  const db = await openReferenceSchema('202611180031');
  t.after(() => db.close());
  const [org, otherOrg, admin, member, otherAdmin] = Array.from({ length: 5 }, randomUUID);
  await db.query("insert into public.organizations values ($1,'Uno'),($2,'Due')", [org,otherOrg]);
  await db.query("insert into auth.users values ($1,'uno@example.test',now()),($2,'due@example.test',now()),($3,'tre@example.test',now())", [admin,member,otherAdmin]);
  await db.query(`insert into public.organization_members values ($1,$3,'uno@example.test','admin',true),
    ($1,$4,'due@example.test','coordinator',true),($2,$5,'tre@example.test','admin',true)`, [org,otherOrg,admin,member,otherAdmin]);
  async function signIn(user) {
    await db.exec('set role authenticated');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
  }
  const read = async company => (await db.query('select sidebar_name,sidebar_logo from public.organization_branding where organization_id=$1', [company])).rows;
  const save = async (name,logo,revision = null,company = org) =>
    (await db.query('select public.imprelio_save_organization_branding(org=>$1,sidebar_name=>$2,sidebar_logo=>$3,expected_updated_at=>$4) as result',
      [company,name,logo,revision])).rows[0].result;
  await db.exec('set role anon');
  await assert.rejects(read(org), { code:'42501' });
  await assert.rejects(save('A',logo), { code:'42501' });
  await signIn(admin);
  assert.deepEqual(await read(org), []);
  await assert.rejects(save('A',null,null,otherOrg), { code:'42501' });
  for (const name of ['', ' \n ', 'x'.repeat(81), 'Riga\ninterrotta']) {
    await assert.rejects(save(name,null), { code:'22023' });
  }
  const incorrectSize = Buffer.from(logo.slice(prefix.length),'base64');
  incorrectSize.writeUInt32LE(0,4);
  for (const bad of ['https://example.test/logo.webp', 'data:image/svg+xml;base64,AAAA', prefix + 'AAAA', prefix + 'AA==\n',
    prefix + 'A'.repeat(65536), prefix + incorrectSize.toString('base64')]) {
    await assert.rejects(save('A',bad), { code:'22023' });
  }
  await assert.rejects(db.query("insert into public.organization_branding (organization_id,sidebar_name) values ($1,'Diretto')",[org]), { code:'42501' });
  const first = await save('  Sezione cantieri  ',logo);
  assert.equal(typeof first.updated_at,'string');
  assert.deepEqual(first,{ sidebar_name:'Sezione cantieri', sidebar_logo:logo, updated_at:first.updated_at });
  assert.deepEqual(await save('Sezione cantieri',logo),first);
  await assert.rejects(save('Versione concorrente',null), { code:'PT409' });
  await signIn(member);
  assert.deepEqual(await read(org), [{ sidebar_name:'Sezione cantieri', sidebar_logo:logo }]);
  await assert.rejects(save('Diretto',null,first.updated_at), { code:'42501' });
  await assert.rejects(db.query("update public.organization_branding set sidebar_logo=null where organization_id=$1",[org]), { code:'42501' });
  await signIn(otherAdmin);
  assert.deepEqual(await read(org),[]);
  await save('Seconda azienda',null,null,otherOrg);
  await signIn(admin);
  assert.deepEqual(await read(otherOrg),[]);
  const reset = await save(null,null,first.updated_at);
  assert.deepEqual(reset,{ sidebar_name:null, sidebar_logo:null, updated_at:reset.updated_at });
  assert.notEqual(first.updated_at,reset.updated_at);
  assert.deepEqual(await save(null,null,first.updated_at),reset);
  await assert.rejects(save(null,logo,first.updated_at), { code:'PT409' });
  await db.exec('reset role');
  await db.query('update public.organization_members set active=false where organization_id=$1',[org]);
  await signIn(member);
  assert.deepEqual(await read(org),[]);
  await signIn(admin);
  await assert.rejects(save('Revocato',null,reset.updated_at), { code:'42501' });
});
