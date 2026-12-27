// Prints the compressed size of the first-load payload and fails the build if over budget.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync } from 'node:zlib';

const BUDGET_KB = 50; // HTML + JS + CSS needed for first paint, Brotli-compressed
const dist = fileURLToPath(new URL('../dist/', import.meta.url));

const html = readFileSync(path.join(dist, 'index.html'), 'utf8');
const refs = [...html.matchAll(/(?:src|href)="\.?\/?(assets\/[^"]+\.(?:js|css))"/g)].map((m) => m[1]);
const files = ['index.html', ...new Set(refs)];

const size = (f) => {
  const p = path.join(dist, f);
  const br = p + '.br';
  return existsSync(br) ? statSync(br).size : brotliCompressSync(readFileSync(p)).length;
};

let total = 0;
console.log('\nFirst-load payload (brotli):');
for (const f of files) {
  const s = size(f);
  total += s;
  console.log(`  ${(s / 1024).toFixed(1).padStart(6)} KB  ${f}`);
}
const lazy = readdirSync(path.join(dist, 'assets')).filter((f) => /\.(js|css)$/.test(f) && !refs.includes('assets/' + f));
for (const f of lazy) console.log(`  ${(size('assets/' + f) / 1024).toFixed(1).padStart(6)} KB  assets/${f} (lazy)`);
console.log(`  ------\n  ${(total / 1024).toFixed(1).padStart(6)} KB  total (budget ${BUDGET_KB} KB)\n`);

if (total > BUDGET_KB * 1024) {
  console.error(`✖ First-load size ${(total / 1024).toFixed(1)} KB exceeds budget of ${BUDGET_KB} KB`);
  process.exit(1);
}
