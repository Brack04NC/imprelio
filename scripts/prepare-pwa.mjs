import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const publicFolder = new URL('../public/', import.meta.url);
const template = await readFile(new URL('./pwa-service-worker.js', import.meta.url), 'utf8');
const symbol = await sharp(fileURLToPath(new URL('brand/imprelio-simbolo-originale.png', publicFolder)))
  .trim().png().toBuffer();

const iconSpecs = [
  { path: 'brand/imprelio-pwa-192.png', size: 192, fraction: 0.8 },
  { path: 'brand/imprelio-pwa-512.png', size: 512, fraction: 0.8 },
  { path: 'brand/imprelio-pwa-maskable.png', size: 512, fraction: 0.58 },
];

const icons = await Promise.all(iconSpecs.map(async ({ path, size, fraction }) => {
  const innerSize = Math.floor(size * fraction);
  const image = await sharp(symbol).resize(innerSize, innerSize, { fit: 'inside' }).png().toBuffer();
  const bytes = await sharp({ create: { width: size, height: size, channels: 3, background: '#fff' } })
    .composite([{ input: image, gravity: 'centre' }]).png().toBuffer();
  return { path, bytes };
}));

const assets = ['offline.html', 'offline-view.js', 'offline-view.css', 'pwa-vault.js',
  'brand/imprelio-apple-touch-icon.png', 'brand/imprelio-favicon.ico'];
const files = await Promise.all(assets.map(async path => ({ path, bytes: await readFile(new URL(path, publicFolder)) })));
const version = createHash('sha256').update(template);
for (const { path, bytes } of [...files, ...icons]) {
  version.update(path).update(createHash('sha256').update(bytes).digest());
}

await Promise.all(icons.map(({ path, bytes }) => writeFile(new URL(path, publicFolder), bytes)));
await writeFile(new URL('sw.js', publicFolder), template
  .replace('__IMPRELIO_PWA_VERSION__', version.digest('hex').slice(0, 20))
  .replace('/* __IMPRELIO_PWA_ASSETS__ */ []', JSON.stringify([...assets, ...icons.map(icon => icon.path)].map(path => '/' + path))));
