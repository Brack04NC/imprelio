import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright-core';

async function startDemo(t) {
  const listener = createServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const port = listener.address().port;
  await new Promise(resolve => listener.close(resolve));
  const origin = `http://127.0.0.1:${port}`;
  const app = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', String(port)], {
    stdio: 'inherit',
    env: { ...process.env, NEXT_PUBLIC_SUPABASE_URL: '', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: '', SUPABASE_SECRET_KEY: '',
      IMPRELIO_PERFORMANCE_ROLLOUT: 'misure@*', NEXT_TELEMETRY_DISABLED: '1' },
  });
  const exited = once(app, 'exit');
  t.after(async () => { app.kill(); await exited; });
  for (let attempt = 0; attempt < 100; attempt++) {
    if (app.exitCode !== null) throw new Error(`Next.js è terminato con codice ${app.exitCode}.`);
    const response = await fetch(origin + '/manifest.webmanifest', { signal: AbortSignal.timeout(1000) }).catch(() => undefined);
    if (response?.ok) return origin;
    await delay(100);
  }
  throw new Error('La build di Imprelio non ha avviato il server di prova.');
}

async function followMenu(page, label, mobile) {
  if (mobile) {
    await page.getByRole('button', { name: 'Apri menu' }).click();
    await page.getByRole('dialog', { name: 'Navigazione' }).getByRole('link', { name: label, exact: true }).click();
  } else {
    await page.getByRole('navigation', { name: 'Menu principale' }).getByRole('link', { name: label, exact: true }).click();
  }
}

async function reportNavigation(page, origin, route) {
  const measurement = page.waitForResponse(response => response.url() === origin + '/api/prestazioni'
    && response.request().postDataJSON().samples.some(sample =>
      sample.name === 'readyMs' && sample.source === 'sidebar' && sample.route === route));
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => {
    window.dispatchEvent(new Event('pagehide'));
    resolve();
  }))));
  assert.equal((await measurement).status(), 204);
}

test('smoke della build di produzione nel browser', { timeout: 90_000 }, async t => {
  const origin = await startDemo(t);
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  t.after(() => browser.close());

  for (const mobile of [false, true]) {
    await t.test(mobile ? 'Navigazione su telefono' : 'Navigazione su desktop', async () => {
      const context = await browser.newContext({
        viewport: { width: mobile ? 390 : 1440, height: 900 }, isMobile: mobile, hasTouch: mobile, serviceWorkers: 'block',
      });
      try {
        await context.route('**/api/prestazioni', route => route.fulfill({ status: 204 }));
        const page = await context.newPage();
        page.setDefaultTimeout(10_000);
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));

        await page.goto(origin);
        await page.getByRole('heading', { level: 1 }).waitFor();
        await page.locator('html[data-imprelio-pilot]').waitFor({ state: 'attached' });
        await followMenu(page, 'Cantieri', mobile);
        await page.locator('[data-performance-ready="cantieri"]').waitFor();
        await reportNavigation(page, origin, 'cantieri');
        await followMenu(page, 'Agenda', mobile);
        await page.locator('[data-performance-ready="agenda"]').waitFor();
        await reportNavigation(page, origin, 'agenda');

        await page.goto(origin + '/agenda?periodo=data&data=2037-01-21');
        await page.getByText('Nessun intervento per questa data.').waitFor();
        await page.locator('[data-performance-ready="agenda"]').waitFor();
        await page.getByRole('link', { name: 'Calendario', exact: true }).click();
        await page.getByRole('heading', { level: 1, name: 'Calendario' }).waitFor();
        await page.locator('[data-performance-ready="agenda"]').waitFor();
        await page.goto(origin + '/cantieri?q=ricerca-senza-corrispondenze&vista=elenco');
        await page.getByText('Nessun risultato', { exact: true }).waitFor();
        await page.locator('[data-performance-ready="cantieri"]').waitFor();
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await page.goto(origin + '/cantieri/28d045ee-1b70-43cb-ba3a-8bbcd33adbb5');
        await page.getByText('Cantiere non disponibile.').waitFor();
        assert.equal(await page.locator('[data-performance-ready="cantieri"]').count(), 0);
        assert.deepEqual(errors, []);
      } finally {
        await context.close();
      }
    });
  }

  await t.test('La barra superiore cerca funzioni e mantiene la ricerca dei cantieri', async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    try {
      await page.goto(origin);
      const trigger = page.getByRole('button', { name: 'Cerca funzioni e sezioni' });
      await page.waitForFunction(() => Boolean(document.querySelector('html[data-imprelio-pilot]')));
      await page.keyboard.press('Control+k');
      const dialog = page.getByRole('dialog', { name: 'Cerca funzioni e sezioni' });
      const input = dialog.getByRole('combobox', { name: 'Cerca nel menu' });
      await input.waitFor();
      assert.equal(await input.evaluate(element => element === document.activeElement), true);
      await input.fill('prgoramma');
      await input.press('ArrowDown');
      assert.equal(await dialog.getByRole('option', { name: 'Programma', exact: true }).getAttribute('aria-selected'), 'true');
      await input.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
      assert.equal(await trigger.evaluate(element => element === document.activeElement), true);

      await trigger.click();
      await input.fill('ricerca-impossibile');
      await dialog.getByText('Nessuna funzione trovata.', { exact: true }).waitFor();
      await input.fill('Cerca cantieri');
      await input.press('Enter');
      await page.waitForURL(/\/cantieri/);
      const siteSearch = page.getByRole('textbox', { name: 'Cerca per nome, cliente o comune' });
      await page.waitForFunction(() => document.activeElement?.getAttribute('name') === 'q');
      await trigger.click();
      await input.fill('Cerca cantieri');
      await dialog.getByRole('option', { name: 'Cerca cantieri Cantieri', exact: true }).click();
      await dialog.waitFor({ state: 'hidden' });
      assert.equal(await siteSearch.evaluate(element => element === document.activeElement), true);
      await siteSearch.fill('Palazzo Manzoni');
      await page.waitForURL(url => url.searchParams.get('q') === 'Palazzo Manzoni');
      await page.getByRole('link', { name: /Palazzo Manzoni/ }).first().waitFor();
    } finally {
      await page.close();
    }
  });

  await t.test('La barra mobile separa Amministrazione e Documenti con testo ingrandito', async () => {
    for (const width of [320, 390, 844]) {
      const page = await browser.newPage({ viewport: { width, height: width === 844 ? 390 : 844 }, isMobile: true, hasTouch: true });
      try {
        await page.addInitScript(() => {
          localStorage.setItem('imprelio:preferenze:v1:74b7f7a0-27a7-4cad-a670-000000000001:marco%40example.test',
            JSON.stringify({ appearance: { size: 'extra', bold: true, font: 'georgia', theme: 'contrast' },
              dock: { enabled: true, sections: ['preventivi-computo', 'amministrazione', 'archivio-documenti'] } }));
        });
        await page.goto(origin + '/gestione/amministrazione');
        const dock = page.getByRole('navigation', { name: 'Scorciatoie' });
        const finance = dock.getByRole('link', { name: 'Amministrazione', exact: true });
        await dock.getByRole('link', { name: 'Preventivi da PDF', exact: true }).waitFor();
        await page.locator('html[data-imprelio-pilot]').waitFor({ state: 'attached' });
        assert.equal(await dock.getByRole('link').count(), 3);
        assert.equal(await finance.getAttribute('aria-current'), 'page');
        const documents = dock.getByRole('link', { name: 'Documenti', exact: true });
        assert.equal(await finance.getAttribute('href'), '/gestione/amministrazione');
        assert.equal(await documents.getAttribute('href'), '/gestione/archivio-documenti');
        const measurement = await dock.evaluate(dock => {
          const label = id => dock.querySelector(`a[data-section="${id}"] > span > span:last-child`).getBoundingClientRect();
          const finance = label('amministrazione');
          const documents = label('archivio-documenti');
          const breadcrumb = document.querySelector('.breadcrumbs').getBoundingClientRect();
          const search = document.querySelector('.global-search').getBoundingClientRect();
          return { gap: documents.left - finance.right, headerGap: search.left - breadcrumb.right,
            overflow: document.documentElement.scrollWidth - innerWidth };
        });
        assert.ok(measurement.gap >= 8 && measurement.headerGap >= 0 && measurement.overflow <= 0, JSON.stringify(measurement));
        await documents.tap();
        await page.waitForURL(/\/gestione\/archivio-documenti/);
        await page.getByRole('button', { name: 'Cerca funzioni e sezioni' }).tap();
        await page.getByRole('combobox', { name: 'Cerca nel menu' }).fill('fatture');
        await page.getByRole('option', { name: 'Fatture Amministrazione' }).tap();
        await page.waitForURL(/\/gestione\/amministrazione\?tipo=invoice/);
      } finally {
        await page.close();
      }
    }
  });

  await t.test('La chiusura dal telefono conserva entrambe le fasce della bozza', async () => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    try {
      await page.goto(origin + '/programma');
      await page.getByRole('button', { name: 'Nuova assegnazione', exact: true }).tap();
      const editor = page.getByRole('dialog', { name: 'Nuova assegnazione' });
      const site = editor.getByRole('combobox', { name: 'Cantiere', exact: true });
      const siteId = await site.locator('option:not([value=""])').first().getAttribute('value');
      await site.selectOption(siteId);
      await editor.getByLabel('Ora inizio', { exact: true }).fill('07:30');
      await editor.getByLabel('Ora fine', { exact: true }).fill('12:00');
      await editor.getByRole('button', { name: 'Aggiungi orario' }).tap();
      await editor.getByLabel('Ora inizio 2').fill('13:00');
      const end = editor.getByLabel('Ora fine 2');
      await end.fill('16:00');
      const close = editor.getByRole('button', { name: 'Chiudi', exact: true });
      await close.tap();
      const popup = page.getByRole('dialog', { name: 'Scartare la bozza?' });
      await popup.getByRole('button', { name: 'Continua a modificare' }).tap();
      await popup.waitFor({ state: 'hidden' });
      assert.equal(await site.inputValue(), siteId);
      assert.equal(await editor.getByLabel('Ora fine 1').inputValue(), '12:00');
      assert.equal(await end.inputValue(), '16:00');
      await close.tap();
      await popup.getByRole('button', { name: 'Scarta bozza' }).tap();
      await editor.waitFor({ state: 'hidden' });
    } finally {
      await page.close();
    }
  });

  await t.test('La PWA apre il programma offline della sola azienda selezionata', async () => {
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      await page.goto(origin + '/agenda');
      await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
      await context.setOffline(true);
      await page.reload();
      await page.getByRole('heading', { name: 'Consulta Imprelio offline' }).waitFor();
      assert.equal(await page.getByRole('heading', { name: 'Agenda', exact: true }).count(), 0);

      await context.setOffline(false);
      const orgId = 'c7400177-c4bf-4e16-ad69-cd4370cb0db6';
      const passphrase = 'Passphrase di prova Imprelio';
      await page.goto(origin + '/offline.html');
      await page.evaluate(async ({ orgId, passphrase }) => {
        const { saveVault } = await import('/pwa-vault.js');
        for (const [companyId, name] of [[orgId, 'Alfa'], [crypto.randomUUID(), 'Beta']]) {
          const siteId = crypto.randomUUID();
          const metadata = { id: crypto.randomUUID(), orgId: companyId, orgName: 'Impresa ' + name,
            accountId: crypto.randomUUID(), role: 'foreman', scopeRevision: 'smoke', schema: 1,
            updatedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
            datasets: [{ key: 'programme_turns', section: 'programma', label: 'Programma di oggi e domani' }] };
          await saveVault(metadata, passphrase, async () => ({
            nextCursor: null,
            rows: [{ id: siteId, title: 'Cantiere ' + name, site_id: siteId, work_date: new Date().toISOString().slice(0, 10),
              city: 'Pescara', address: 'Via delle Prove, 1', programme_staff: ['Squadra ' + name + ' · 07:30–12:00'],
              programme_equipment: ['Trapano'], programme_vehicles: ['Furgone'] }],
          }), async () => {}, () => {}, new AbortController().signal);
        }
      }, { orgId, passphrase });
      await page.close();
      await context.setOffline(true);
      const coldPage = await context.newPage();
      const response = await coldPage.goto(origin + '/programma?azienda=' + orgId);
      assert.equal(response.fromServiceWorker(), true);
      await coldPage.getByLabel('Passphrase per sbloccare la copia').fill(passphrase);
      assert.deepEqual(await coldPage.locator('#vault option').allTextContents(), ['Impresa Alfa']);
      await coldPage.getByRole('button', { name: 'Sblocca consultazione' }).click();
      await coldPage.getByRole('heading', { name: 'Programma di oggi e domani' }).waitFor();
      for (const detail of ['Cantiere Alfa', 'Squadra Alfa · 07:30–12:00', 'Trapano', 'Furgone']) {
        await coldPage.getByText(detail, { exact: true }).waitFor();
      }
      assert.equal(await coldPage.getByText('Cantiere Beta', { exact: true }).count(), 0);
    } finally {
      await context.close();
    }
  });
});
