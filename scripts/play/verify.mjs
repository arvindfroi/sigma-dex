// One patch, decoded with the website's own patcher (the same wasm and block settings as in the browser) and checked by SHA-1.
//   node verify.mjs SITE/play SOURCE.nds PATCH.xdelta NEW_SHA1 BLOCK BLOCKS      (BLOCK 0 = the page's usual settings)
import fs from 'node:fs'; import { createHash } from 'node:crypto'; import { pathToFileURL } from 'node:url'; import path from 'node:path';
const [site, source, patch, want, block, blocks] = process.argv.slice(2);
const at = f => pathToFileURL(path.join(site, f));
const { default: create } = await import(at('vendor/xdelta-wasm/xdelta3.js'));
const { applyPatch } = await import(at('patch-tool/xdelta-run.js'));
const src = fs.openSync(source, 'r'), pat = fs.openSync(patch, 'r');
let read = 0;
const reader = (fd, count) => (off, n) => { const b = new Uint8Array(n), got = fs.readSync(fd, b, 0, n, off); if (count) read += got; return b.subarray(0, got); };
const sha = createHash('sha1'); let size = 0;
const t = Date.now();
const res = await applyPatch(create, { wasmBinary: fs.readFileSync(path.join(site, 'vendor/xdelta-wasm/xdelta3.wasm')), readSource: reader(src, true), readPatch: reader(pat),
  blockSize: +block || undefined, blocks: +blocks || undefined, onOutput: b => { sha.update(b); size += b.length; } });
const sha1 = sha.digest('hex');
if (!res.ok || sha1 !== want) { console.error('verify: FAIL', path.basename(patch), res.message || sha1); process.exit(1); }
console.log(`verify: ${path.basename(patch)} ok, ${size} bytes in ${((Date.now() - t) / 1000).toFixed(1)} s, ${(read / 1e6).toFixed(0)} MB read from the source`);
