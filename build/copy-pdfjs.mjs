import { copyFileSync } from 'node:fs';
for (const f of ['pdf.min.mjs', 'pdf.worker.min.mjs']) {
  copyFileSync(new URL(`./node_modules/pdfjs-dist/build/${f}`, import.meta.url), new URL(`../lib/${f}`, import.meta.url));
}
console.log('pdf.js copied');
