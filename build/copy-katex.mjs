// Copies KaTeX's stylesheet and its woff2 fonts next to the bundle (every browser the editor supports reads woff2).
import { copyFileSync, mkdirSync, readdirSync } from 'node:fs';
const from = new URL('./node_modules/katex/dist/', import.meta.url);
const to = new URL('../lib/katex/', import.meta.url);
mkdirSync(new URL('fonts/', to), { recursive: true });
copyFileSync(new URL('katex.min.css', from), new URL('katex.min.css', to));
for (const f of readdirSync(new URL('fonts/', from))) {
  if (f.endsWith('.woff2')) copyFileSync(new URL(`fonts/${f}`, from), new URL(`fonts/${f}`, to));
}
console.log('KaTeX stylesheet and fonts copied');
