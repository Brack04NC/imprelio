import assert from 'node:assert/strict';
import test from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { updateOwnPassword } from '../lib/password-change.ts';

const account = { id: '00000000-0000-4000-8000-000000000001', email: 'account@example.test' };
const user = { ...account, email_confirmed_at: '2026-01-01T12:00:00Z' };
const currentPassword = 'Password di collaudo';
const password = 'Nuova password di collaudo';

function client(overrides = {}) {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const sessionToken = encode({ alg: 'HS256' }) + '.' + encode({ sub: account.id, exp }) + '.ZmFrZQ';
  const requests = [];
  const db = createClient('https://auth.example.test', 'publishable-test-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (url, init) => {
      const { pathname, search } = new URL(url);
      const method = init.method;
      requests.push(`${method} ${pathname}${search}`);
      if (pathname === '/auth/v1/token') {
        assert.equal(search, '?grant_type=password');
        assert.deepEqual(JSON.parse(init.body), { email: account.email, password: currentPassword, gotrue_meta_security: {} });
        if (overrides.loginError) return Response.json({ code: overrides.loginError }, {
          status: 400, headers: { 'X-Supabase-Api-Version': '2024-01-01' },
        });
        return Response.json({
          access_token: sessionToken, refresh_token: 'refresh-for-test', expires_in: 3600, expires_at: exp,
          token_type: 'bearer', user: overrides.loginUser ?? user,
        });
      }
      assert.equal(new Headers(init.headers).get('authorization'), 'Bearer ' + sessionToken);
      if (pathname === '/auth/v1/user' && method === 'GET') return Response.json(overrides.verifiedUser ?? user);
      if (pathname === '/auth/v1/user' && method === 'PUT') {
        assert.deepEqual(JSON.parse(init.body), {
          password, current_password: currentPassword, code_challenge: null, code_challenge_method: null,
        });
        return Response.json(user);
      }
      if (pathname === '/auth/v1/logout') return new Response(null, { status: 204 });
      throw new Error('Richiesta inattesa durante il collaudo del cambio password');
    } },
  });
  return { db, requests };
}

const signIn = 'POST /auth/v1/token?grant_type=password';
const verifyOwner = 'GET /auth/v1/user';
const signOut = 'POST /auth/v1/logout?scope=local';

test('Il cambio della propria password usa una nuova autenticazione, verifica il titolare e chiude la sessione temporanea', async () => {
  const { db, requests } = client();
  assert.equal(await updateOwnPassword(db, account, currentPassword, password), null);
  assert.deepEqual(requests, [signIn, verifyOwner, 'PUT /auth/v1/user', signOut]);
  assert.equal((await db.auth.getSession()).data.session, null);
});

test('Il cambio della propria password si ferma di fronte a credenziali errate, identità diversa o verifica MFA richiesta', async () => {
  const invalid = client({ loginError: 'invalid_credentials' });
  assert.equal((await updateOwnPassword(invalid.db, account, currentPassword, password)).field, 'current_password');
  assert.deepEqual(invalid.requests, [signIn]);

  const otherAccount = client({ loginUser: { ...user, id: 'other-account' } });
  assert.ok(await updateOwnPassword(otherAccount.db, account, currentPassword, password));
  assert.deepEqual(otherAccount.requests, [signIn, signOut]);

  const renamed = client({ verifiedUser: { ...user, email: 'changed@example.test' } });
  assert.ok(await updateOwnPassword(renamed.db, account, currentPassword, password));
  assert.deepEqual(renamed.requests, [signIn, verifyOwner, signOut]);

  const mfa = client({ verifiedUser: { ...user, factors: [{ status: 'verified', factor_type: 'totp' }] } });
  assert.match((await updateOwnPassword(mfa.db, account, currentPassword, password)).error, /verifica di sicurezza/);
  assert.deepEqual(mfa.requests, [signIn, verifyOwner, signOut]);
});
