import assert from 'node:assert/strict';
import test from 'node:test';
import { managedRoles, canAccessSection } from '../lib/organization-roles.ts';
import { workspaceNavigation } from '../lib/workspace-navigation.ts';
import { rankWorkspaceSearch, workspaceSearchCatalog } from '../lib/workspace-search.ts';

const catalogFor = (role, demo = false) => workspaceSearchCatalog({ org: { role }, demo });

test('la ricerca delle funzioni riconosce alias, accenti, ordine delle parole e refusi', () => {
  const catalog = catalogFor('admin');
  for (const [query, expected] of [
    ['  FATTURE  ', '/gestione/amministrazione?tipo=invoice'],
    ['contabilita', '/gestione/bilanci'],
    ['tutti documenti', '/gestione/archivio-documenti'],
    ['OCR', '/gestione/archivio-documenti'],
    ['dibendenti', '/gestione/personale'],
    ['prgoramma', '/programma'],
    ['preventvo', '/gestione/preventivi-computo'],
    ['presentzee', undefined],
    ['password', '/impostazioni?sezione=account#account-password-title'],
    ['CERCA CANTIERE', '/cantieri?cerca=1'],
    ['ore', '/gestione/presenze'],
    ['backup', '/impostazioni?sezione=backup'],
  ]) {
    assert.equal(rankWorkspaceSearch(catalog, query)[0]?.href, expected, query);
  }
  assert.equal(rankWorkspaceSearch(catalog, 'programma inesistente').length, 0);
  assert.equal(new Set(catalog.map(result => result.href)).size, catalog.length);
});

test('il catalogo rispetta le sezioni, le impostazioni e le azioni consentite per ogni ruolo', () => {
  for (const role of ['admin', ...managedRoles]) {
    const catalog = catalogFor(role);
    for (const [section, { href }] of Object.entries(workspaceNavigation)) {
      assert.equal(catalog.some(result => result.href === href), canAccessSection(role, section), role + ' ' + section);
    }
    for (const section of ['azienda', 'prezzari', 'backup', 'indicizzazione-documenti']) {
      assert.equal(catalog.some(result => result.href === '/impostazioni?sezione=' + section), role === 'admin');
    }
    assert.equal(rankWorkspaceSearch(catalog, 'fatture').some(result => result.href.endsWith('tipo=invoice')),
      canAccessSection(role, 'amministrazione'));
    assert.equal(rankWorkspaceSearch(catalog, 'cerca cantieri').some(result => result.href.endsWith('cerca=1')),
      canAccessSection(role, 'cantieri'));
  }
  assert.deepEqual(rankWorkspaceSearch(catalogFor('foreman'), 'backup'), []);
});

test('la demo espone i collegamenti documentali e account realmente disponibili', () => {
  const catalog = catalogFor('admin', true);
  assert.equal(rankWorkspaceSearch(catalog, 'documenti')[0].label, 'Documenti');
  assert.equal(catalog.some(result => /vista=caricati|indicizzazione-documenti|#account-password-title/.test(result.href)), false);
});
