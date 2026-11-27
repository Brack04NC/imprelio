import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import { documentByteRange, documentContentDisposition, documentShareAction, documentShareToken,
  internalDocumentPath, internalDocumentReturnPath } from '../lib/document-share.ts';

test('Le condivisioni accettano solo token canonici e durate ammesse, con sette giorni predefiniti', () => {
  for (let index = 0; index < 64; index++) assert.match(randomBytes(32).toString('base64url'), documentShareToken);
  for (const invalid of ['', 'a'.repeat(42), 'a'.repeat(43), 'A'.repeat(43) + '=', 'A'.repeat(42) + '/']) {
    assert.doesNotMatch(invalid, documentShareToken);
  }
  const create = { action: 'create', source: 'estimate-pdf', id: randomUUID() };
  assert.equal(documentShareAction.parse(create).duration, '7d');
  assert.equal(documentShareAction.parse({ ...create, duration: '24h' }).duration, '24h');
  assert.equal(documentShareAction.safeParse({ ...create, duration: '30d' }).success, false);
  assert.equal(documentShareAction.safeParse({ ...create, duration: 'permanent', recipient_email: null }).success, false);
  assert.deepEqual(documentShareAction.parse({ ...create, duration: 'permanent', mode: 'preview', recipient_email: ' Destinatario@esempio.it ' }),
    { ...create, duration: 'permanent', mode: 'preview', recipient_email: 'destinatario@esempio.it' });
  assert.equal(documentShareAction.safeParse({ ...create, duration: 'permanent', recipient_email: 'destinatario@esempio.it,altro@esempio.it' }).success, false);
  assert.equal(documentShareAction.safeParse({ ...create, storagePath: '../cantiere.pdf' }).success, false);
});

test('Il rientro dal login accetta solo il percorso interno con identificativi validi', () => {
  const file = { azienda: randomUUID(), fonte: 'intake', id: randomUUID() };
  const path = internalDocumentPath(file);
  assert.equal(internalDocumentReturnPath(path), path);
  assert.equal(internalDocumentReturnPath(path + '&next=https://altro.example'), path);
  for (const value of [undefined, '//altro.example/documenti-interni', '/\\altro.example', '/documenti-interni?azienda=errata',
    internalDocumentPath(file, true), path + '#pagina', '/documenti-interni%3F' + path]) {
    assert.equal(internalDocumentReturnPath(value), null);
  }
});

test('Il link semplice ha un’azione separata dalle opzioni della condivisione avanzata', () => {
  for (const source of ['intake', 'estimate-pdf']) {
    const id = randomUUID();
    const create = { action: 'create_simple', source, id };
    assert.deepEqual(documentShareAction.parse({ ...create, id: id.toUpperCase() }), create);
    for (const options of [{ duration: '24h' }, { mode: 'preview' }, { recipient_email: 'destinatario@example.org' }, { url: 'https://altro.example' }]) {
      assert.equal(documentShareAction.safeParse({ ...create, ...options }).success, false);
    }
  }
});

test('La risposta file normalizza gli intervalli singoli e codifica i nomi Unicode', () => {
  assert.equal(documentByteRange(null, 32), undefined);
  assert.deepEqual(documentByteRange('bytes=0-10', 32), { start: 0, end: 10 });
  assert.deepEqual(documentByteRange('bytes=20-', 32), { start: 20, end: 31 });
  assert.deepEqual(documentByteRange('bytes=-5', 32), { start: 27, end: 31 });
  assert.deepEqual(documentByteRange('bytes=-200', 32), { start: 0, end: 31 });
  assert.deepEqual(documentByteRange('bytes=20-99', 32), { start: 20, end: 31 });
  for (const invalid of ['bytes=5-2', 'bytes=32-', 'bytes=-0', 'bytes=1-2,4-6', 'bytes=-', 'items=0-10']) {
    assert.equal(documentByteRange(invalid, 32), null);
  }
  assert.equal(documentContentDisposition('Foto qualità (1).png', true),
    'attachment; filename="Foto qualita (1).png"; filename*=UTF-8\'\'Foto%20qualit%C3%A0%20%281%29.png');
  assert.doesNotMatch(documentContentDisposition('File"\r\n.pdf', false), /[\r\n]/);
});
