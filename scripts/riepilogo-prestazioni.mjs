// Read JSON lines exported from Vercel or captured from next start on stdin.
import { createInterface } from 'node:readline';
import { stdin } from 'node:process';

const groups = new Map();
for await (const line of createInterface({ input: stdin })) {
  let item;
  try {
    const start = line.indexOf('{');
    if (start < 0) continue;
    item = JSON.parse(line.slice(start));
    if (typeof item.message === 'string') item = JSON.parse(item.message);
  } catch { continue; }
  if (item.event !== 'imprelio.performance' || !Array.isArray(item.samples)) continue;
  for (const { name, value, route, source, device, display } of item.samples) {
    if (!Number.isFinite(value)) continue;
    const group = [route, device, display, source, name].join('\t');
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(value);
  }
}
console.log('funzione\tdispositivo\tmodalità\torigine\tmetrica\tn\tp50\tp75\tp95');
for (const [key, values] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
  values.sort((a, b) => a - b);
  const percentiles = [.50, .75, .95].map(q => values[Math.ceil(q * values.length) - 1]);
  console.log([key, values.length, ...percentiles].join('\t'));
}
