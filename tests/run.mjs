// Runs every *.test.ts in this folder. Use:  cd client && npm test
import { createRequire } from 'node:module';
import { readdirSync, rmSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const clientDir = path.join(here, '..', 'client');
const { build } = createRequire(path.join(clientDir, 'package.json'))('esbuild');
const outDir = path.join(clientDir, '.test-out');

let failed = 0;
for (const f of readdirSync(here).filter((n) => n.endsWith('.test.ts'))) {
  console.log(`\n${f}`);
  await build({
    entryPoints: [path.join(here, f)], bundle: true, platform: 'node', format: 'esm', outdir: outDir, outExtension: { '.js': '.mjs' },
    alias: { '@shared': path.join(here, '..', 'shared') }, external: ['jsdom'], logLevel: 'error',
  });
  try { await import(pathToFileURL(path.join(outDir, f.replace('.ts', '.mjs'))).href + `?t=${Date.now()}`); }
  catch (e) { failed++; console.error('  FAILED:', e?.message ?? e); }
}
rmSync(outDir, { recursive: true, force: true });
if (failed) { console.error(`\n${failed} test file(s) failed`); process.exit(1); }
console.log('\nAll tests passed.');
process.exit(0);   // some tests leave timers running
