import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { createServer } from 'node:http';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright-core';

const account = '38c0ba30-855b-4bee-acc6-83d442325314';
const company = '8a446b59-40ba-401c-a15b-1e9abfba1817';
const otherCompany = '1883b539-d229-468a-8f72-b074157efbf6';
const id = '45cc6ee3-8687-40d2-8e26-e3d9b9459265';
const original = 'faff8993-b243-4ded-a344-bd064ee63883';
const client = '00d722ba-ccd0-4705-9dfe-a13f99e62122';
const now = '2026-03-01T10:00:00.000Z';
const user = { id: account, email: 'archivio@example.test', aud: 'authenticated', role: 'authenticated' };
const archive = '/gestione/archivio-documenti';

function fixturePdf() {
  const page = '<< /Parent 2 0 R /Type /Page /MediaBox [0 0 250 250] /Resources << >> /Contents 5 0 R >>';
  const content = '0.5 0.5 0.5 rg 10 10 60 60 re f';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
    page, page, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const [index, object] of objects.entries()) {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = pdf.length;
  pdf += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) pdf += String(offset).padStart(10, '0') + ' 00000 n \n';
  pdf += `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf);
}

const pdf = fixturePdf();

function sessionCookie() {
  const b64 = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const expires = Math.floor(Date.now() / 1000) + 3600;
  const signed = b64({ alg: 'HS256', typ: 'JWT' }) + '.' + b64({ sub: account, exp: expires, aud: 'authenticated' });
  const jwt = signed + '.' + createHmac('sha256', 'solo-fixture-locale').update(signed).digest('base64url');
  return 'base64-' + b64({ access_token: jwt, refresh_token: 'fixture', token_type: 'bearer', expires_at: expires, user });
}

async function startFakeSupabase(t) {
  let paused = false;
  let links = [];
  let row = {
    id, organization_id: company, source: 'intake', source_id: original, kind: 'invoice', site_id: null,
    file_name: 'fattura.pdf', mime_type: 'application/pdf', size_bytes: pdf.length, page_count: 2, uploaded_by: account,
    uploaded_at: now, created_at: now, updated_at: now, record_date: '2026-03-01', archived: false,
    base_title: 'Fattura sintetica', title: '', description: '', author: '', notes: '', tags: [],
    structured: {}, extracted: { fields: { number: '125/26' }, metadata: { title: 'Fattura 125' } },
    status: 'ready', operational_status: null, processing_error: null, search_excluded: false,
    checksum: null, extractor_version: 'fixture',
  };
  const searches = [];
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

    switch (url.pathname) {
      case '/auth/v1/user': return json(user);
      case '/rest/v1/organization_members':
        return json([
          { role: 'admin', organizations: { id: company, name: 'Azienda di prova' } },
          { role: 'accounting', organizations: { id: otherCompany, name: 'Seconda azienda di prova' } },
        ]);
      case '/rest/v1/rpc/imprelio_search_documents': {
        searches.push(body);
        if (body.org !== company || body.page !== 1) return json({ results: [], has_more: false, page: body.page });
        const term = body.term || '';
        return json({ results: [{
          id, source: 'intake', source_id: original, kind: 'invoice', title: row.title || row.base_title,
          snippet: term ? `Estratto OCR con la parola ${term}` : '',
          match_source: term ? 'ocr' : null, page_number: term ? 2 : null,
          created_at: now, status: 'ready', site_id: null,
        }], has_more: true, page: 1 });
      }
      case '/rest/v1/document_registry':
        return json(url.searchParams.get('organization_id') === 'eq.' + company ? [row] : []);
      case '/rest/v1/document_content':
        return json(url.searchParams.get('page_number') === 'eq.2'
          ? [{ page_number: 2, native_text: 'Testo nativo di prova', ocr_text: 'La scansione parla di ponteggio.' }]
          : [{ page_number: 1, native_text: 'Prima pagina di prova', ocr_text: '' }]);
      case '/rest/v1/document_links': return json(links);
      case '/rest/v1/clients': return json([{ id: client, name: 'Cliente sintetico' }]);
      case '/rest/v1/rpc/imprelio_document_can_edit': return json(true);
      case '/rest/v1/rpc/imprelio_document_update':
        row = { ...row, ...body.metadata, updated_at: new Date().toISOString() };
        return json(null);
      case '/rest/v1/rpc/imprelio_document_link':
        links = body.remove ? [] : [{ target_type: body.target_type, target_id: body.target_id }];
        return json(null);
      case '/rest/v1/rpc/imprelio_document_index_status':
        return json({ paused, pending: 1, processing: 0, ready: 3, error: 0, review: 1, ocr_pages: 2, bytes: 4096, estimated_seconds: 45 });
      case '/rest/v1/rpc/imprelio_document_index_control':
        paused = body.action === 'pause' ? true : body.action === 'resume' ? false : paused;
        return json(null);
      default: return json([]);
    }
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  return { origin: 'http://127.0.0.1:' + server.address().port, searches };
}

async function startApp(t, supabase) {
  const listener = createServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const port = listener.address().port;
  await new Promise(resolve => listener.close(resolve));
  const app = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', String(port)], {
    stdio: 'inherit',
    env: { ...process.env, NEXT_PUBLIC_SUPABASE_URL: supabase, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'configurazione-fixture',
      SUPABASE_SECRET_KEY: '', IMPRELIO_PERFORMANCE_ROLLOUT: '', NEXT_TELEMETRY_DISABLED: '1' },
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

test('registro documenti nella build di produzione con Supabase di prova', { timeout: 90_000 }, async t => {
  const fake = await startFakeSupabase(t);
  const origin = await startApp(t, fake.origin);
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  const artifacts = process.env.IMPRELIO_DOCUMENT_TEST_ARTIFACTS;
  if (artifacts) await mkdir(artifacts, { recursive: true, mode: 0o700 });
  t.after(() => browser.close());

  await t.test('La ricerca delle funzioni segue azienda attiva e ruolo', async () => {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    try {
      await context.addCookies([{ name: 'sb-127-auth-token', value: sessionCookie(), url: origin }]);
      const page = await context.newPage();
      const trigger = page.getByRole('button', { name: 'Cerca funzioni e sezioni' });
      const input = page.getByRole('combobox', { name: 'Cerca nel menu' });
      const dialog = page.getByRole('dialog', { name: 'Cerca funzioni e sezioni' });
      await page.goto(origin + archive + '?azienda=' + company);
      await trigger.click();
      await input.fill('OCR');
      assert.equal(await dialog.getByRole('option', { name: /Indicizzazione documenti/ }).getAttribute('href'),
        '/impostazioni?sezione=indicizzazione-documenti&azienda=' + company);
      await input.press('Escape');

      await page.goto(origin + archive + '?azienda=' + otherCompany);
      await trigger.click();
      await input.fill('OCR');
      assert.equal(await dialog.getByRole('option', { name: 'Tutti Documenti', exact: true }).getAttribute('href'),
        archive + '?azienda=' + otherCompany);
      assert.equal(await dialog.getByRole('option', { name: /Indicizzazione documenti/ }).count(), 0);
      await input.fill('Backup');
      await dialog.getByText('Nessuna funzione trovata.', { exact: true }).waitFor();
      await input.fill('Caricati');
      await dialog.getByRole('option', { name: 'Caricati Documenti', exact: true }).click();
      await page.waitForURL(url => url.searchParams.get('vista') === 'caricati' && url.searchParams.get('azienda') === otherCompany);
    } finally {
      await context.close();
    }
  });

  for (const mobile of [false, true]) {
    await t.test(mobile ? 'ricerca, scheda e isolamento su telefono' : 'ricerca, scheda e isolamento su desktop', async () => {
      const context = await browser.newContext({
        viewport: { width: mobile ? 390 : 1440, height: 900 }, isMobile: mobile, hasTouch: mobile, serviceWorkers: 'allow',
      });
      try {
        await context.addCookies([{ name: 'sb-127-auth-token', value: sessionCookie(), url: origin }]);
        const page = await context.newPage();
        await page.route('**/documenti-interni/file?**', route => route.fulfill({ contentType: 'application/pdf', body: pdf }));
        page.setDefaultTimeout(10_000);
        const requests = [];
        page.on('response', async response => {
          if (response.url().includes('/api/ricerca-documenti')) requests.push([response.status(), (await response.json().catch(() => null))?.code]);
        });
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.goto(origin + archive + '?azienda=' + company);
        await page.getByRole('heading', { name: 'Documenti', exact: true }).waitFor();
        await page.getByRole('link', { name: 'Tutti', exact: true }).waitFor();
        await page.getByRole('list', { name: 'Risultati' }).waitFor().catch(error => {
          throw new Error(JSON.stringify({ requests, errors }), { cause: error });
        });

        await page.waitForFunction(() => navigator.serviceWorker.controller?.scriptURL.endsWith('/sw.js'));
        const search = page.getByRole('searchbox', { name: 'Cerca documenti e record collegati' });
        await search.fill('p');
        await page.getByText('Premi Invio per cercare con meno di tre caratteri.').waitFor();
        assert.equal(fake.searches.at(-1).term, '');
        await search.press('Enter');
        await page.locator('mark', { hasText: /^p$/i }).first().waitFor();
        assert.equal(fake.searches.at(-1).term, 'p');
        const searched = page.waitForResponse(response => response.url().includes('/api/ricerca-documenti')
          && response.request().postDataJSON().term === 'ponteggio');
        await search.fill('ponteggio');
        const response = await searched;
        assert.match(response.headers()['cache-control'], /no-store/);
        const result = page.getByRole('list', { name: 'Risultati' }).getByRole('link').first();
        const device = mobile ? 'mobile' : 'desktop';
        if (artifacts) await page.screenshot({ path: join(artifacts, `ricerca-${device}.png`), animations: 'disabled' });
        await result.click();
        await page.waitForURL(/documento=.*&pagina=2/);
        const dialog = page.getByRole('dialog');
        await dialog.getByText('La scansione parla di', { exact: false }).waitFor();
        assert.ok(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth));
        if (artifacts) await page.screenshot({ path: join(artifacts, `scheda-${device}.png`), animations: 'disabled' });
        await dialog.getByRole('button', { name: 'Pagina precedente' }).click();
        await dialog.getByText('Prima pagina di prova').waitFor();
        await dialog.getByRole('button', { name: 'Dati estratti', exact: true }).click();
        await dialog.getByText('125/26', { exact: true }).waitFor();
        await dialog.getByRole('button', { name: 'Originale', exact: true }).click();
        const download = await dialog.getByRole('link', { name: 'Scarica', exact: true }).getAttribute('href');
        assert.match(download, /[?&]download=1/);
        await dialog.getByRole('button', { name: 'Mostra anteprima' }).click();
        await dialog.getByRole('img', { name: 'Pagina 1 di 2' }).waitFor();
        await dialog.getByRole('button', { name: 'Riepilogo', exact: true }).click();
        if (!mobile) {
          await dialog.getByRole('button', { name: 'Usa suggerimento per Titolo' }).click();
          assert.equal(await dialog.getByLabel('Titolo', { exact: true }).inputValue(), 'Fattura 125');
          await dialog.getByRole('button', { name: 'Salva metadati' }).click();
          await dialog.getByText('Modifiche salvate.').waitFor();
          await dialog.getByRole('button', { name: 'Collegamenti', exact: true }).click();
          await dialog.getByRole('combobox', { name: 'Cliente', exact: true }).selectOption(client);
          await dialog.getByRole('button', { name: 'Collega scheda' }).click();
          await dialog.getByRole('link', { name: 'Cliente sintetico' }).waitFor();
        }
        await dialog.getByRole('button', { name: 'Chiudi', exact: true }).click();
        await dialog.waitFor({ state: 'hidden' });
        await page.waitForFunction(() => document.activeElement?.matches('#document-register-heading, [aria-label="Risultati"] a'));
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await context.setOffline(true);
        await page.getByRole('dialog', { name: 'Consultazione offline', exact: true }).waitFor();
        await page.getByRole('list', { name: 'Risultati' }).waitFor({ state: 'hidden' });
        await context.setOffline(false);
        await page.getByRole('list', { name: 'Risultati' }).waitFor();

        await page.goto(origin + archive + '?azienda=' + otherCompany);
        await page.getByText('Nessun documento disponibile.').waitFor();
        assert.equal(fake.searches.at(-1).org, otherCompany);
        assert.equal(await page.getByRole('list', { name: 'Risultati' }).count(), 0);
        const privateCacheEntries = await page.evaluate(async () => {
          const keys = await caches.keys();
          const entries = await Promise.all(keys.map(async key => (await (await caches.open(key)).keys()).map(item => item.url)));
          return entries.flat().filter(url => /api\/(ricerca-documenti|registro-documenti|indicizzazione-documenti)/.test(url)).length;
        });
        assert.equal(privateCacheEntries, 0);

        const forbidden = await page.goto(origin + '/impostazioni?sezione=indicizzazione-documenti&azienda=' + otherCompany);
        assert.equal(forbidden.status(), 404);
        await page.goto(origin + '/impostazioni?sezione=indicizzazione-documenti&azienda=' + company);
        await page.getByRole('heading', { name: 'Indicizzazione documenti' }).waitFor();
        await page.getByRole('button', { name: 'Metti in pausa' }).click();
        await page.getByRole('button', { name: 'Riprendi', exact: true }).waitFor();
        await page.getByRole('button', { name: 'Riprendi', exact: true }).click();
        await page.getByRole('button', { name: 'Metti in pausa' }).waitFor();
        assert.deepEqual(errors, []);
      } finally {
        await context.close();
      }
    });
  }
});
