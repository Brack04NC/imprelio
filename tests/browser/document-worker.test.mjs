import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createCanvas } from '@napi-rs/canvas';

const tenant = '8a446b59-40ba-401c-a15b-1e9abfba1817';
const document = '45cc6ee3-8687-40d2-8e26-e3d9b9459265';
const source = 'faff8993-b243-4ded-a344-bd064ee63883';
const jobId = '27068b59-fa05-41e9-92de-edf75819a316';
const token = '1d2b03d5-3d30-40d1-b489-60e76b4224eb';
const original = tenant + '/' + source + '.png';

async function startFake(t) {
  const page = createCanvas(700, 200);
  const graphics = page.getContext('2d');
  graphics.fillStyle = '#fff';
  graphics.fillRect(0, 0, page.width, page.height);
  graphics.fillStyle = '#000';
  graphics.font = '56px sans-serif';
  graphics.fillText('PONTEGGIO BIANCO', 24, 110);
  const bytes = await page.encode('png');
  const hash = createHash('sha256').update(bytes).digest('hex');
  const events = [];
  let claims = 0;
  let checkpoint;
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    let body;
    if (req.method === 'POST') {
      let input = '';
      for await (const part of req) input += part;
      body = input ? JSON.parse(input) : {};
    }
    function json(value, status = 200) {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(value));
    }
    if (url.pathname === '/storage/v1/object/document-originals/' + original) {
      events.push({ action: 'storage' });
      res.writeHead(200, { 'content-type': 'image/png', 'content-length': bytes.length });
      return res.end(bytes);
    }
    const action = url.pathname.split('/').at(-1);
    events.push({ action, body });
    switch (action) {
      case 'imprelio_document_claim':
        return json(++claims > 1 ? null : { id: jobId, organization_id: tenant, document_id: document,
          lease_token: token, attempts: 0, next_page: 1, bucket: 'document-originals', object_key: original,
          file_name: 'fixture.png', mime_type: 'image/png', size_bytes: bytes.length });
      case 'imprelio_document_duplicate': return json({ duplicate: false, next_page: 1 });
      case 'imprelio_document_checkpoint':
        checkpoint = body;
        return json(null);
      case 'imprelio_document_finish': return json(null);
      case 'document_content':
        if (url.searchParams.get('organization_id') !== 'eq.' + tenant || url.searchParams.get('document_id') !== 'eq.' + document) {
          return json({ error: 'wrong tenant or document' }, 403);
        }
        return json(url.searchParams.get('truncated') === 'eq.true' ? [] : checkpoint ? [checkpoint] : []);
      default: return json({ error: 'unrecognized test request' }, 404);
    }
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  return { origin: 'http://127.0.0.1:' + server.address().port, events, hash };
}

async function startApp(t, supabase, secret) {
  const listener = createServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const port = listener.address().port;
  await new Promise(resolve => listener.close(resolve));
  const app = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', String(port)], {
    stdio: 'inherit',
    env: { ...process.env, NEXT_PUBLIC_SUPABASE_URL: supabase, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'configurazione-fixture',
      SUPABASE_SECRET_KEY: 'service-fixture-locale', SUPABASE_SERVICE_ROLE_KEY: '', CRON_SECRET: secret, NEXT_TELEMETRY_DISABLED: '1' },
  });
  const stopped = once(app, 'exit');
  t.after(async () => { app.kill(); await stopped; });
  const origin = 'http://127.0.0.1:' + port;
  for (let attempt = 0; attempt < 100; attempt++) {
    if (app.exitCode !== null) throw new Error('Il server di prova è terminato.');
    if (await fetch(origin + '/manifest.webmanifest', { signal: AbortSignal.timeout(1000) }).then(response => response.ok).catch(() => false)) return origin;
    await delay(100);
  }
  throw new Error('Il server di prova non è disponibile.');
}

test('la build di produzione elabora un originale privato e salva l’OCR con verifica di integrità', { timeout: 65_000 }, async t => {
  const fake = await startFake(t);
  const secret = randomBytes(32).toString('hex');
  const origin = await startApp(t, fake.origin, secret);
  const route = origin + '/api/document-index-cron';
  const unauthorized = await fetch(route);
  assert.equal(unauthorized.status, 401);
  assert.deepEqual(fake.events, []);

  const result = await fetch(route, { headers: { authorization: 'Bearer ' + secret }, signal: AbortSignal.timeout(50_000) });
  assert.equal(result.status, 200);
  assert.equal(await result.json().then(data => data.completed), 1);
  assert.match(result.headers.get('cache-control'), /no-store/);
  const stored = fake.events.find(e => e.action === 'imprelio_document_checkpoint')?.body;
  assert.equal(stored.token, token);
  assert.equal(stored.job_id, jobId);
  assert.equal(stored.page_number, 1);
  assert.equal(stored.native_text, '');
  assert.match(stored.ocr_text, /PONTEGGIO BIANCO/i);
  const done = fake.events.find(e => e.action === 'imprelio_document_finish')?.body;
  assert.equal(done.sha256, fake.hash);
  assert.equal(done.page_count, 1);
  assert.equal(done.error_code, null);
  assert.equal(done.extracted.metadata.width, 700);
});
