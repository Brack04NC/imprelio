import assert from 'node:assert/strict';
import test from 'node:test';
import { createServerClient } from '@supabase/ssr';
import { readSessionMemberships, selectSessionOrganization, sessionRequestHeaders, sessionSubjectHeader } from '../lib/session-memberships.ts';

const first = '00000000-0000-4000-8000-000000000001';
const second = '00000000-0000-4000-8000-000000000002';
const authenticated = id => ({ data: { user: { id } }, error: null });
const member = id => ({ role: 'admin', organizations: { id, name: 'Azienda' } });
const successful = rows => ({ data: rows, error: null });
const tick = () => new Promise(resolve => setImmediate(resolve));

test('Solo i collegamenti senza azienda utilizzano la prima membership attiva', () => {
  const a = { id: first, name: 'A', role: 'admin' };
  const b = { id: 'abcdef00-0000-4000-8000-000000000002', name: 'B', role: 'coordinator' };
  assert.equal(selectSessionOrganization([a,b], undefined), a);
  assert.equal(selectSessionOrganization([a,b], null), a);
  assert.equal(selectSessionOrganization([a,b], b.id.toUpperCase()), b);
  for (const requested of [b.id, '', 'non-valida', [first,b.id], [first]]) {
    assert.equal(selectSessionOrganization([a], requested), undefined);
  }
  assert.equal(selectSessionOrganization([], null), undefined);
  assert.equal(selectSessionOrganization([], first), undefined);
});

function mockDb(getUser, load, claim = () => ({ error: null })) {
  return {
    auth: { getUser },
    rpc(name) {
      assert.equal(name, 'claim_imprelio_invitations');
      return claim();
    },
    from(table) {
      assert.equal(table, 'organization_members');
      const filters = {};
      let selection;
      return {
        select(value) { selection = value; return this; },
        eq(key,value) { filters[key] = value; return this; },
        order(key) { assert.equal(key,'organization_id'); return this; },
        overrideTypes() { return this; },
        then(resolve, reject) {
          assert.equal(filters.active,true);
          Promise.resolve().then(() => load(filters.user_id,selection)).then(resolve,reject);
        },
      };
    },
  };
}

test('Il proxy rimuove il suggerimento del client e inoltra solo il soggetto verificato', () => {
  const source = new Headers({ [sessionSubjectHeader]: first, cookie: 'session=refreshed' });
  assert.equal(sessionRequestHeaders(source).get(sessionSubjectHeader),null);
  assert.equal(sessionRequestHeaders(source,'invalid').get(sessionSubjectHeader),null);
  const forwarded = sessionRequestHeaders(source,second);
  assert.equal(forwarded.get(sessionSubjectHeader),second);
  assert.equal(forwarded.get('cookie'),'session=refreshed');
  assert.equal(source.get(sessionSubjectHeader),first);
});

test('Lettura e autenticazione si sovrappongono e la risposta attende la conferma dell’utente', async () => {
  const auth = Promise.withResolvers();
  let authStarted = false;
  const ids = [];
  const db = mockDb(() => { authStarted = true; return auth.promise; }, id => {
    assert.ok(authStarted);
    ids.push(id);
    return successful([member(id)]);
  });
  let completed = false;
  const result = readSessionMemberships(db,first,false,false).then(value => { completed = true; return value; });
  await tick();
  assert.deepEqual(ids,[first]);
  assert.equal(completed,false);
  auth.resolve(authenticated(first));
  assert.deepEqual((await result).members,[member(first)]);
  assert.deepEqual(ids,[first]);
});

test('Il client Supabase SSR avvia la richiesta PostgREST mentre la verifica Auth è ancora in volo', { timeout: 3000 }, async () => {
  const verified = Promise.withResolvers();
  const reading = Promise.withResolvers();
  const checking = Promise.withResolvers();
  const expiry = Math.floor(Date.now() / 1000) + 3600;
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const token = [encode({ alg:'HS256', typ:'JWT' }),encode({ sub:first, exp:expiry, role:'authenticated' }),'signature'].join('.');
  const session = { access_token:token, refresh_token:'local-test', expires_at:expiry, expires_in:3600, token_type:'bearer', user:{id:first} };
  const db = createServerClient('https://testproject.supabase.test','public-test-key',{
    cookies:{
      getAll:() => [{ name:'sb-testproject-auth-token',value:'base64-' + encode(session) }],
      setAll:() => {},
    },
    global:{ fetch:async (input,init) => {
      const url = new URL(input);
      assert.equal(new Headers(init.headers).get('authorization'),'Bearer ' + token);
      if (url.pathname === '/auth/v1/user') {
        checking.resolve();
        await verified.promise;
        return Response.json({id:first,email:'user@example.test'});
      }
      assert.equal(url.pathname,'/rest/v1/organization_members');
      assert.equal(url.searchParams.get('user_id'),'eq.' + first);
      assert.equal(url.searchParams.get('active'),'eq.true');
      reading.resolve();
      return Response.json([member(first)]);
    } },
  });
  const result = readSessionMemberships(db,first,false,false);
  try { await Promise.all([checking.promise,reading.promise]); }
  finally { verified.resolve(); }
  assert.deepEqual((await result).members,[member(first)]);
});

test('Un soggetto discordante fa rileggere le membership per l’identità confermata', async () => {
  const auth = Promise.withResolvers();
  const ids = [];
  const db = mockDb(() => auth.promise,id => { ids.push(id); return successful([member(id)]); });
  const work = readSessionMemberships(db,first,false,false);
  await tick();
  auth.resolve(authenticated(second));
  const result = await work;
  assert.equal(result.user.id,second);
  assert.deepEqual(result.members,[member(second)]);
  assert.deepEqual(ids,[first,second]);
});

test('Una lettura anticipata fallita o sospesa non altera l’esito di autenticazione', async () => {
  const failingAuth = { data:{user:null}, error:{name:'AuthRetryableFetchError',status:503} };
  const failure = new Error('membership service unavailable');
  const db = mockDb(() => failingAuth,() => { throw failure; });
  assert.deepEqual(await readSessionMemberships(db,first,false,false),{user:null,members:[]});
  await assert.rejects(readSessionMemberships(db,first,false,true),error => error===failingAuth.error);
  const suspended = mockDb(() => ({data:{user:null},error:null}),() => new Promise(() => {}));
  assert.deepEqual(await readSessionMemberships(suspended,first,false,true),{user:null,members:[]});
  const matching = mockDb(() => authenticated(first),() => { throw failure; });
  await assert.rejects(readSessionMemberships(matching,first,false,false),error => error===failure);
});

test('Gli inviti precedono le letture e le proiezioni storiche conservano i filtri utente', async () => {
  const auth = Promise.withResolvers();
  const calls = [];
  const db = mockDb(() => auth.promise,(id,columns) => {
    assert.equal(id,second);
    calls.push(columns);
    if (columns.includes('profile_alias')) return {data:null,error:{code:'42703'}};
    if (columns.includes('organization_branding')) return {data:null,error:{code:'PGRST200'}};
    return successful([member(second)]);
  },() => { calls.push('claim');return {error:null}; });
  const work = readSessionMemberships(db,first,true,false);
  await tick();
  assert.deepEqual(calls,[]);
  auth.resolve(authenticated(second));
  assert.deepEqual((await work).members,[member(second)]);
  assert.equal(calls[0],'claim');
  assert.equal(calls.length,4);
  assert.equal(calls.at(-1),'role, organizations!inner(id,name)');
});
