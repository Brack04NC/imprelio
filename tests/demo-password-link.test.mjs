import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import { createDemoPasswordToken, readDemoPasswordLink } from '../lib/demo-password-link.ts';

test('Il link demo associa azienda, profilo e recupero alla scadenza senza esporre la credenziale Auth', () => {
  const target = { companyId: randomUUID(), userId: randomUUID(), email: 'demo@example.test', hash: randomBytes(32).toString('hex') };
  const secret = randomBytes(32).toString('hex');
  const now = 100000;
  const expiresAt = now + 30 * 60_000;
  const token = createDemoPasswordToken(target, secret, now);
  assert.notEqual(createDemoPasswordToken(target, secret, now), token);
  const bytes = Buffer.from(token.slice(3), 'base64url');
  for (const value of Object.values(target)) assert.equal(bytes.includes(Buffer.from(value)), false);
  assert.deepEqual(readDemoPasswordLink(token, secret, expiresAt - 1), { ...target, expiresAt });
  assert.equal(readDemoPasswordLink(token, secret, expiresAt), null);
  bytes[bytes.length - 1] ^= 1;
  assert.equal(readDemoPasswordLink('v1.' + bytes.toString('base64url'), secret, now), null);
  assert.equal(readDemoPasswordLink(token, randomBytes(32).toString('hex'), now), null);
  assert.equal(readDemoPasswordLink('link scaduto', secret, now), null);
});
