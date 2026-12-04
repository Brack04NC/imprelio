import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { openReferenceSchema } from '../scripts/schema-di-riferimento.mjs';
import {
  companySettingsSchema, companySettingsRecordSchema, companySettingsConflictMessage, companySettingsDemoKey,
  companySettingsSaveSchema,
  readDemoCompanySettings, saveDemoCompanySettings,
} from '../lib/company-settings.ts';

const profile = {
  legal_name: 'Impresa di prova Srl', vat_number: '01234567890', tax_code: '01234567890',
  address: 'Via di prova 1, Roma', email: 'ufficio@example.it', pec: 'impresa@pec.example.it',
  phone: '+39 06 1234567', sdi_code: 'AB12CDE',
};
const emptyContacts = { additional_phones: [], website: '', operational_address: '', legal_representative: '', rea_number: '' };

test('Il profilo aziendale è riservato agli amministratori del tenant e protegge le modifiche concorrenti', async t => {
  const db = await openReferenceSchema('202611180027');
  t.after(() => db.close());
  const [org, otherOrg, admin, coordinator, otherAdmin] = Array.from({ length: 5 }, randomUUID);
  await db.query("insert into public.organizations values ($1,'Uno'),($2,'Due')", [org, otherOrg]);
  await db.query("insert into auth.users values ($1,'a@example.it',now()),($2,'b@example.it',now()),($3,'c@example.it',now())",
    [admin, coordinator, otherAdmin]);
  await db.query(`insert into public.organization_members values
    ($1,$2,'a@example.it','admin',true),($1,$3,'b@example.it','coordinator',true),($4,$5,'c@example.it','admin',true)`,
    [org, admin, coordinator, otherOrg, otherAdmin]);
  const signIn = async user => {
    await db.exec('set role authenticated');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
  };
  const save = async (data, expected = null, company = org) =>
    (await db.query('select public.imprelio_save_company_settings($1,$2,$3) as profile',
      [company, JSON.stringify(data), expected])).rows[0].profile;
  const visible = async () => (await db.query('select organization_id from public.company_settings')).rows.map(row => row.organization_id);
  await db.exec('set role anon');
  await assert.rejects(visible(), { code: '42501' });
  await assert.rejects(save(profile), { code: '42501' });
  await signIn(admin);
  const first = await save(profile);
  assert.deepEqual(companySettingsRecordSchema.parse(first), { ...profile, ...emptyContacts, updated_at: first.updated_at });
  assert.deepEqual(await save(profile), first);
  assert.deepEqual(await visible(), [org]);
  await assert.rejects(save(profile, null, otherOrg), { code: '42501' });
  await assert.rejects(db.query("update public.company_settings set legal_name='Diretto'"), { code: '42501' });
  await assert.rejects(save({ ...profile, vat_number: 'NO' }, first.updated_at), { code: '23514' });
  await assert.rejects(save({ ...profile, organization_id: otherOrg }, first.updated_at), { code: '22023' });
  const changed = { ...profile, address: 'Nuova sede' };
  await assert.rejects(save(changed), { code: 'PT409' });
  const second = await save(changed, first.updated_at);
  assert.notEqual(second.updated_at, first.updated_at);
  assert.deepEqual(await save(changed, first.updated_at), second);
  await assert.rejects(save(profile, first.updated_at), { code: 'PT409' });
  await signIn(otherAdmin);
  assert.deepEqual(await visible(), []);
  await save({ ...profile, legal_name: 'Seconda azienda' }, null, otherOrg);
  assert.deepEqual(await visible(), [otherOrg]);
  await signIn(coordinator);
  assert.deepEqual(await visible(), []);
  await assert.rejects(save(changed, second.updated_at), { code: '42501' });
  await db.exec('reset role');
  await db.query('update public.organization_members set active=false where user_id=$1', [admin]);
  await signIn(admin);
  assert.deepEqual(await visible(), []);
  await assert.rejects(save(changed, second.updated_at), { code: '42501' });
});

test('In demo la scheda è separata per azienda e i dati fiscali sono normalizzati', t => {
  const values = new Map();
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  } });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else delete globalThis.localStorage;
  });
  const org = { id: randomUUID(), name: 'Demo' }, other = { id: randomUUID(), name: 'Altra demo' };
  assert.deepEqual(companySettingsSchema.parse({ ...profile, vat_number: 'IT01234567890', email: 'Ufficio@example.it', sdi_code: 'ab12cde' }),
    { ...profile, ...emptyContacts });
  assert.equal(companySettingsSchema.safeParse({ ...profile, tax_code: '3' }).success, false);
  assert.equal(readDemoCompanySettings(org).legal_name, org.name);
  const legacyRevision = '2026-11-18T12:00:00.000Z';
  values.set(companySettingsDemoKey(org.id), JSON.stringify({ ...profile, updated_at: legacyRevision }));
  assert.deepEqual(readDemoCompanySettings(org), { ...profile, ...emptyContacts, updated_at: legacyRevision });
  const withContacts = companySettingsSchema.parse({ ...profile, additional_phones: ['+39 085 1234567', '333 1234567'], website: 'www.example.it' });
  const first = saveDemoCompanySettings(org, withContacts, legacyRevision);
  assert.deepEqual(readDemoCompanySettings(org), first);
  assert.equal(readDemoCompanySettings(other).updated_at, null);
  assert.deepEqual(saveDemoCompanySettings(org, withContacts, null), first);
  assert.throws(() => saveDemoCompanySettings(org, { ...withContacts, phone: '' }, null), { message: companySettingsConflictMessage });
  assert.equal(saveDemoCompanySettings(org, { ...withContacts, phone: '' }, first.updated_at).phone, '');
});

test('I nuovi recapiti sono convalidati senza sovrascrivere valori omessi da un client precedente', () => {
  assert.deepEqual(companySettingsSaveSchema.parse({ profile, expected_updated_at: null }).profile, profile);
  const input = { ...profile, website: 'www.example.it/contatti?ref=https://example.org',
    additional_phones: [' +39 (085) 1234567 ', '333/1234567'], rea_number: ' pe-123456 ' };
  const parsed = companySettingsSchema.parse(input);
  assert.equal(parsed.website, 'https://www.example.it/contatti?ref=https://example.org');
  assert.deepEqual(parsed.additional_phones, ['+39 (085) 1234567', '333/1234567']);
  assert.equal(parsed.rea_number, 'PE-123456');
  for (const website of ['javascript:alert(1)', 'https://utente:password@example.it', 'https://.', 'example.it/una pagina', 'example.it\\contatti']) {
    assert.equal(companySettingsSchema.safeParse({ ...profile, website }).success, false);
  }
  for (const additional_phones of [[''], ['(+)'], ['non è un telefono'], Array(13).fill('3331234567')]) {
    assert.equal(companySettingsSchema.safeParse({ ...profile, additional_phones }).success, false);
  }
});
