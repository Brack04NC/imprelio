import assert from 'node:assert/strict';
import test from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { invalidLink, passwordIssue, updateDemoPassword } from '../app/auth/accesso-demo/redeem.ts';

const proof = { hash: 'synthetic-recovery-hash', userId: 'target-user', companyId: 'demo-org', email: 'demo@example.test' };
const password = 'Password di collaudo';

function authFixture(changes = {}) {
  const calls = [];
  const user = { id: proof.userId, email: proof.email, ...changes.user };
  const db = {
    auth: {
      async verifyOtp(params) {
        calls.push('verify');
        assert.deepEqual(params, { type: 'recovery', token_hash: proof.hash });
        return changes.expired ? { error: { code: 'otp_expired' }, data: { session: null } } : { data: { user, session: {} } };
      },
      async updateUser(params) {
        calls.push('password');
        assert.deepEqual(params, { password, data: { imprelio_password_pending: false, imprelio_demo_password_configured: true } });
        return { error: changes.updateError };
      },
      async signOut(options) {
        calls.push('signOut');
        assert.deepEqual(options, { scope: 'local' });
        return { error: null };
      },
    },
    async rpc(name, args) {
      calls.push('eligibility');
      assert.equal(name, 'imprelio_demo_password_self_eligible');
      assert.deepEqual(args, { org: proof.companyId });
      return { data: changes.eligible ?? true, error: changes.rpcError };
    },
  };
  return { db, calls };
}

test('La scelta iniziale e il reset salvano la password soltanto per il profilo e l’azienda autorizzati', async () => {
  const { db, calls } = authFixture();
  assert.equal(await updateDemoPassword(db, proof, password), null);
  assert.deepEqual(calls, ['verify', 'eligibility', 'password', 'signOut']);
  for (const changes of [{ user: { id: 'other-user' } }, { user: { email: 'renamed@example.test' } }]) {
    const target = authFixture(changes);
    assert.deepEqual(await updateDemoPassword(target.db, proof, password), invalidLink);
    assert.deepEqual(target.calls, ['verify', 'signOut']);
  }
  for (const changes of [{ eligible: false }, { rpcError: { code: '42501' } }]) {
    const target = authFixture(changes);
    assert.deepEqual(await updateDemoPassword(target.db, proof, password), invalidLink);
    assert.deepEqual(target.calls, ['verify', 'eligibility', 'signOut']);
  }
});

test('Il riscatto segnala link scaduto, conferma diversa e password rifiutata dal servizio Auth', async () => {
  assert.equal(passwordIssue(password, password), null);
  assert.equal(passwordIssue(password, 'altra').needsNewLink, false);
  assert.equal(passwordIssue('corta', 'corta').needsNewLink, false);
  const expired = authFixture({ expired: true });
  assert.deepEqual(await updateDemoPassword(expired.db, proof, password), invalidLink);
  assert.deepEqual(expired.calls, ['verify']);
  for (const code of ['weak_password', 'same_password']) {
    const target = authFixture({ updateError: { code } });
    const result = await updateDemoPassword(target.db, proof, password);
    assert.equal(result.needsNewLink, true);
    assert.match(result.message, /nuovo link/);
    assert.deepEqual(target.calls, ['verify', 'eligibility', 'password', 'signOut']);
  }
});

test('Il client Supabase usa la sessione del titolare del link per la verifica aziendale e il cambio password', async () => {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const sessionToken = encode({ alg: 'HS256' }) + '.' + encode({ sub: proof.userId, exp }) + '.ZmFrZQ';
  const user = { id: proof.userId, email: proof.email };
  const requests = [];
  const db = createClient('https://auth.example.test', 'publishable-test-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (url, init) => {
      const { pathname, search } = new URL(url);
      requests.push({ path: pathname + search, auth: new Headers(init.headers).get('authorization'), method: init.method });
      if (pathname === '/auth/v1/verify') return Response.json({
        access_token: sessionToken, refresh_token: 'refresh-for-test', expires_in: 3600, expires_at: exp, token_type: 'bearer', user,
      });
      if (pathname.endsWith('/imprelio_demo_password_self_eligible')) return Response.json(true);
      if (pathname === '/auth/v1/user') return Response.json(user);
      if (pathname === '/auth/v1/logout') return new Response(null, { status: 204 });
      return Response.json({}, { status: 404 });
    } },
  });
  assert.equal(await updateDemoPassword(db, proof, password), null);
  assert.deepEqual(requests.map(call => call.path), [
    '/auth/v1/verify', '/rest/v1/rpc/imprelio_demo_password_self_eligible', '/auth/v1/user', '/auth/v1/logout?scope=local',
  ]);
  assert.equal(requests[0].auth, 'Bearer publishable-test-key');
  assert.ok(requests.slice(1).every(call => call.auth === 'Bearer ' + sessionToken));
  assert.equal((await db.auth.getSession()).data.session, null);
});
