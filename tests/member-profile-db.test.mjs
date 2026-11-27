import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { openReferenceSchema } from '../scripts/schema-di-riferimento.mjs';

test('Gli alias e le icone sono gestiti dagli amministratori e appartengono alla singola membership', async t => {
  const db = await openReferenceSchema('202611180031');
  t.after(() => db.close());
  const [org, otherOrg, admin, otherAdmin, common, inactive, newMember] = Array.from({ length: 7 }, randomUUID);
  await db.query("insert into public.organizations values ($1,'Prima'),($2,'Seconda')", [org, otherOrg]);
  await db.query(`insert into auth.users values ($1,'admin@example.test',now()),($2,'secondo@example.test',now()),
    ($3,'coordinatore@example.test',now()),($4,'inattivo@example.test',now()),($5,'nuovo@example.test',now())`,
    [admin,otherAdmin,common,inactive,newMember]);
  await db.query(`insert into public.organization_members values
    ($1,$3,'admin@example.test','admin',true),($2,$4,'secondo@example.test','admin',true),
    ($1,$5,'coordinatore@example.test','coordinator',true),($2,$5,'coordinatore@example.test','coordinator',true),
    ($1,$6,'inattivo@example.test','coordinator',false)`, [org,otherOrg,admin,otherAdmin,common,inactive]);
  await db.exec(await readFile(new URL('../supabase/migrations/202611180032_profili_membri.sql', import.meta.url),'utf8'));
  await db.query("insert into public.organization_members (organization_id,user_id,email,role) values ($1,$2,'nuovo@example.test','coordinator')", [org,newMember]);
  const login = async user => {
    await db.exec('set role authenticated');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user]);
  };
  const save = (who,alias,icon,company=org) => db.query(
    'select public.imprelio_save_member_profile(org=>$1,member_id=>$2,profile_alias=>$3,profile_icon=>$4)',[company,who,alias,icon]);
  const read = async (who,company=org) => (await db.query(`select role,email,active,profile_alias,profile_icon from public.organization_members
    where organization_id=$1 and user_id=$2`,[company,who])).rows[0];
  await db.exec('set role anon');
  await assert.rejects(save(admin,'Presidente','shield'),{ code:'42501' });
  await assert.rejects(read(admin),{ code:'42501' });
  await login(admin);
  const before = await read(common);
  assert.deepEqual(before,{ role:'coordinator', email:'coordinatore@example.test', active:true, profile_alias:null, profile_icon:'initials' });
  assert.equal((await read(newMember)).profile_icon,'initials');
  assert.equal((await read(newMember)).profile_alias,null);
  const allowed = ['initials','user','hard-hat','briefcase','building','truck','clipboard','shield'];
  for (const icon of allowed) {
    await save(common,'  Caposquadra  ',icon);
    assert.deepEqual(await read(common),{ ...before, profile_alias:'Caposquadra', profile_icon:icon });
  }
  for (const [alias,icon] of [['','truck'],['   ','shield'],['a'.repeat(61),'user'],['Ufficio\n','initials'],['A\tB','initials'],
    ['Capo','Truck'],[null,''],['Capo',null]]) {
    await assert.rejects(save(common,alias,icon),{ code:'22023' });
  }
  assert.equal((await read(common)).profile_icon,'shield');
  await save(inactive,'In archivio','briefcase');
  assert.deepEqual(await read(inactive),{ role:'coordinator', email:'inattivo@example.test', active:false, profile_alias:'In archivio', profile_icon:'briefcase' });
  await save(admin,'Direzione','building');
  assert.equal((await read(admin)).role,'admin');
  await assert.rejects(save(otherAdmin,'Altro','clipboard'),{ code:'P0002' });
  await assert.rejects(save(common,'Altra azienda','user',otherOrg),{ code:'42501' });
  await assert.rejects(save(randomUUID(),'Sconosciuto','hard-hat'),{ code:'P0002' });
  await assert.rejects(db.query("update public.organization_members set profile_alias='Diretto' where organization_id=$1 and user_id=$2",[org,common]),{ code:'42501' });
  await save(common,null,'initials');
  assert.deepEqual(await read(common),before);
  await login(otherAdmin);
  assert.deepEqual(await read(common,otherOrg),before);
  await save(common,'Ufficio della seconda azienda','clipboard',otherOrg);
  assert.equal(await read(common),undefined);
  await login(common);
  assert.deepEqual(await read(common),before);
  assert.equal((await read(common,otherOrg)).profile_alias,'Ufficio della seconda azienda');
  assert.equal(await read(admin),undefined);
  await assert.rejects(save(common,'Autonomo','user'),{ code:'42501' });
  await login(inactive);
  assert.equal(await read(inactive),undefined);
  await db.exec('reset role');
  await db.query('update public.organization_members set active=false where organization_id=$1 and user_id=$2',[org,admin]);
  await login(admin);
  await assert.rejects(save(inactive,'Riattivato','user'),{ code:'42501' });
});
