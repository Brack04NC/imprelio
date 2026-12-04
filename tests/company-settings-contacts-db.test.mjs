import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { openReferenceSchema } from '../scripts/schema-di-riferimento.mjs';

const migration = new URL('../supabase/migrations/202611180072_recapiti_azienda.sql', import.meta.url);
const profile = {
  legal_name: 'Impresa di prova Srl', vat_number: '01234567890', tax_code: '01234567890',
  address: 'Via di prova 1, Roma', email: 'ufficio@example.it', pec: 'impresa@pec.example.it',
  phone: '+39 06 1234567', sdi_code: 'AB12CDE',
};
const emptyContacts = {
  additional_phones: [], website: '', operational_address: '', legal_representative: '', rea_number: '',
};

test('La migrazione 072 aggiunge recapiti senza azzerare le schede, le revisioni o gli aggiornamenti precedenti', async t => {
  const db = await openReferenceSchema('202611180071');
  t.after(() => db.close());
  const [org, otherOrg, admin, coordinator] = Array.from({ length: 4 }, randomUUID);
  await db.query('insert into public.organizations (id,name) values ($1,$2),($3,$4)', [org, 'Uno', otherOrg, 'Due']);
  await db.query('insert into auth.users (id,email,email_confirmed_at) values ($1,$2,now()),($3,$4,now())',
    [admin, 'a@example.it', coordinator, 'b@example.it']);
  await db.query(`insert into public.organization_members (organization_id,user_id,email,role,active) values
    ($1,$2,'a@example.it','admin',true),($1,$3,'b@example.it','coordinator',true)`, [org, admin, coordinator]);
  const signIn = async user => {
    await db.exec('set role authenticated');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
  };
  const save = async (data, expected = null, company = org) =>
    (await db.query('select public.imprelio_save_company_settings($1,$2,$3) as profile',
      [company, JSON.stringify(data), expected])).rows[0].profile;
  const read = async () => (await db.query("select to_jsonb(s) - 'organization_id' as profile from public.company_settings s where s.organization_id=$1", [org])).rows[0]?.profile;

  await signIn(admin);
  const first = await save(profile);
  await db.exec('reset role');
  await db.exec(await readFile(migration, 'utf8'));
  await signIn(admin);
  assert.deepEqual(await read(), { ...first, ...emptyContacts });
  assert.deepEqual(await save(profile), first);

  const contacts = {
    additional_phones: ['+39 06 7654321', '(06) 987.654-3'],
    website: 'https://www.example.it:8443/contatti?ref=form', operational_address: 'Località deposito 2, Roma',
    legal_representative: 'Paola Bianchi', rea_number: 'RM-0123456',
  };
  const extended = { ...profile, ...contacts, additional_phones: [' +39 06 7654321 ', '(06) 987.654-3'], rea_number: 'rm-0123456' };
  const second = await save(extended, first.updated_at);
  assert.deepEqual(second, { ...profile, ...contacts, updated_at: second.updated_at });
  assert.notEqual(second.updated_at, first.updated_at);
  assert.deepEqual(await save(extended, first.updated_at), second);

  const legacyEdit = { ...profile, address: 'Nuova sede' };
  await assert.rejects(save(legacyEdit, first.updated_at), { code: 'PT409' });
  const third = await save(legacyEdit, second.updated_at);
  assert.deepEqual(third, { ...legacyEdit, updated_at: third.updated_at });
  assert.deepEqual(await read(), { ...third, ...contacts });

  const rejects = [
    [{ additional_phones: '+39 06 7654321' }, '22023'],
    [{ additional_phones: [0] }, '22023'],
    [{ additional_phones: Array(13).fill('1') }, '22023'],
    [{ additional_phones: ['  '] }, '23514'],
    [{ additional_phones: ['1'.repeat(51)] }, '23514'],
    [{ website: 'https://foo@www.example.it' }, '23514'],
    [{ website: 'https://www.example.it:65536' }, '23514'],
    [{ website: 'https://www.example.it/ spazio' }, '23514'],
    [{ website: 'https://www.example.it\\redirection' }, '23514'],
    [{ website: 'javascript:alert(1)' }, '23514'],
    [{ operational_address: 'x'.repeat(251) }, '23514'],
    [{ legal_representative: 'x'.repeat(141) }, '23514'],
    [{ rea_number: 'x'.repeat(41) }, '23514'],
  ];
  for (const [invalid, code] of rejects) await assert.rejects(save({ ...legacyEdit, ...invalid }, third.updated_at), { code });
  assert.deepEqual(await read(), { ...third, ...contacts });

  const cleared = await save({ ...legacyEdit, additional_phones: [], website: '' }, third.updated_at);
  assert.deepEqual(cleared, { ...legacyEdit, ...contacts, additional_phones: [], website: '', updated_at: cleared.updated_at });
  await assert.rejects(save(extended, null, otherOrg), { code: '42501' });
  await assert.rejects(db.exec("update public.company_settings set website='https://www.example.org'"), { code: '42501' });
  await signIn(coordinator);
  assert.equal(await read(), undefined);
  await assert.rejects(save(extended, cleared.updated_at), { code: '42501' });
});
