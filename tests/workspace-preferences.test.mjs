import assert from 'node:assert/strict';
import test from 'node:test';
import { cleanWorkspacePreferences, defaultWorkspacePreferences, readableAccent, workspacePreferencesKey } from '../lib/workspace-preferences.ts';

const member = { email: ' Utente@imprelio.it ', org: { id: 'azienda-a', role: 'coordinator' } };

test('Le preferenze del dock rispettano ordine, ruoli e disattivazione', () => {
  assert.ok(defaultWorkspacePreferences(member).dock.sections.includes('impostazioni'));
  assert.ok(!defaultWorkspacePreferences(member).dock.sections.includes('accessi'));
  const valid = { dock: { sections: ['agenda', 'accessi', 'cantieri', 'agenda', 'inventata'] } };
  assert.deepEqual(cleanWorkspacePreferences(valid, member).dock, { enabled: true, sections: ['agenda', 'cantieri'] });
  assert.deepEqual(cleanWorkspacePreferences({ dock: { enabled: false, sections: [] } }, member).dock, { enabled: false, sections: [] });
});

test('Aspetto e colore vengono convalidati e customizzazioni restano distinte per azienda e profilo', () => {
  const changed = { appearance: { theme: 'sand', font: 'georgia', size: 'extra', accent: '#FFDD00', background: '#CC00CC', bold: true } };
  assert.deepEqual(cleanWorkspacePreferences(changed, member).appearance, { ...changed.appearance, accent: '#ffdd00', background: '#cc00cc' });
  const invalid = { appearance: { theme: 'constructor', font: 'url()', size: 12, accent: '#ggg000', bold: 'true' } };
  assert.deepEqual(cleanWorkspacePreferences(invalid, member).appearance, defaultWorkspacePreferences(member).appearance);
  assert.equal(workspacePreferencesKey(member), workspacePreferencesKey({ ...member, email: 'utente@imprelio.it' }));
  assert.notEqual(workspacePreferencesKey(member), workspacePreferencesKey({ ...member, org: { ...member.org, id: 'azienda-b' } }));
});

test('Anche gli accenti molto chiari producono pulsanti leggibili', () => {
  const light = readableAccent('#ffffff');
  const channel = parseInt(light.slice(1, 3), 16) / 255;
  const relative = ((channel + .055) / 1.055) ** 2.4;
  assert.ok(1.05 / (relative + .05) >= 4.5);
  assert.equal(readableAccent('#2447af'), '#2447af');
});
