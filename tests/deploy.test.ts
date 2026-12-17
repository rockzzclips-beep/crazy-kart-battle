import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const repo = path.resolve(import.meta.dirname ?? '.', '..');
const rootDir = existsSync(path.join(repo, 'scripts')) ? repo : path.resolve(process.cwd(), '..');

let n = 0; const t = (name: string, fn: () => void) => { fn(); n++; console.log('  ok', name); };

/** A throw-away copy of just the files the scripts touch. */
const sandbox = () => {
  const d = mkdtempSync(path.join(tmpdir(), 'ckb-deploy-'));
  cpSync(path.join(rootDir, 'scripts'), path.join(d, 'scripts'), { recursive: true });
  mkdirSync(path.join(d, 'server')); mkdirSync(path.join(d, 'client'));
  // Always start from a CLEAN, unconfigured project, whatever the real project looks like now
  // (once you have published, the real files hold your own addresses).
  const realToml = readFileSync(path.join(rootDir, 'server', 'wrangler.toml'), 'utf8');
  writeFileSync(path.join(d, 'server', 'wrangler.toml'), realToml.replace(/^ALLOWED_ORIGINS\s*=\s*".*"\s*$/m, 'ALLOWED_ORIGINS = ""'));
  cpSync(path.join(rootDir, '.gitignore'), path.join(d, '.gitignore'));
  writeFileSync(path.join(d, 'package.json'), '{"type":"module"}');
  writeFileSync(path.join(d, 'deploy.config.json'), JSON.stringify({ pagesProject: 'crazy-kart-battle', siteUrl: '', serverUrl: '' }, null, 2));
  return d;
};
const run = (d: string, script: string, ...args: string[]) => spawnSync(process.execPath, [path.join(d, 'scripts', script), ...args], { cwd: d, encoding: 'utf8' });

const SITE = 'https://crazy-kart-battle.pages.dev';
const SERVER = 'https://crazy-kart-server.roshan.workers.dev';

t('preflight refuses an unconfigured project', () => {
  const d = sandbox();
  const r = run(d, 'preflight.mjs');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /ALLOWED_ORIGINS .* empty/);
  assert.match(r.stderr, /\.env\.production/);
});
t('configure writes both places and preflight then passes', () => {
  const d = sandbox();
  assert.equal(run(d, 'configure.mjs', '--site', SITE + '/').status, 0);          // a trailing slash is tidied
  assert.equal(run(d, 'configure.mjs', '--server', SERVER).status, 0);
  assert.match(readFileSync(path.join(d, 'server/wrangler.toml'), 'utf8'), /^ALLOWED_ORIGINS = "https:\/\/crazy-kart-battle\.pages\.dev"$/m);
  assert.match(readFileSync(path.join(d, 'client/.env.production'), 'utf8'), /^VITE_SERVER_URL=https:\/\/crazy-kart-server\.roshan\.workers\.dev$/m);
  const cfg = JSON.parse(readFileSync(path.join(d, 'deploy.config.json'), 'utf8'));
  assert.equal(cfg.siteUrl, SITE); assert.equal(cfg.serverUrl, SERVER);
  const r = run(d, 'preflight.mjs'); assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /Safe to publish/);
});
t('configure rejects bad addresses', () => {
  const d = sandbox();
  for (const bad of ['http://x.pages.dev', 'crazy.pages.dev', 'https://x.pages.dev/game', 'https://user:pw@x.pages.dev', 'https://x.pages.dev?a=1', '']) {
    const r = run(d, 'configure.mjs', '--site', bad);
    assert.equal(r.status, 1, bad); assert.match(r.stderr, /PROBLEM/);
  }
  assert.equal(run(d, 'configure.mjs', '--wat', 'x').status, 1);
  assert.equal(run(d, 'configure.mjs', '--project', 'Bad Name!').status, 1);
  assert.match(readFileSync(path.join(d, 'server/wrangler.toml'), 'utf8'), /^ALLOWED_ORIGINS = ""$/m);      // nothing was changed
});
t('preflight finds secrets in code', () => {
  const d = sandbox();
  run(d, 'configure.mjs', '--site', SITE); run(d, 'configure.mjs', '--server', SERVER);
  mkdirSync(path.join(d, 'client/src'), { recursive: true });
  writeFileSync(path.join(d, 'client/src/oops.ts'), "const token = 'ghp_" + 'a'.repeat(36) + "';\n");
  const r = run(d, 'preflight.mjs'); assert.equal(r.status, 1); assert.match(r.stderr, /oops\.ts.*GitHub token/);
  writeFileSync(path.join(d, 'client/src/oops.ts'), 'CLOUDFLARE_API_TOKEN=' + 'x'.repeat(40));
  assert.match(run(d, 'preflight.mjs', '--secrets').stderr, /Cloudflare API token/);
  writeFileSync(path.join(d, 'client/src/oops.ts'), '// nothing secret here\n');
  assert.equal(run(d, 'preflight.mjs').status, 0);
});
t('preflight rejects a slash or http in ALLOWED_ORIGINS and a bad server address', () => {
  const d = sandbox();
  const toml = path.join(d, 'server/wrangler.toml');
  writeFileSync(toml, readFileSync(toml, 'utf8').replace('ALLOWED_ORIGINS = ""', 'ALLOWED_ORIGINS = "https://a.pages.dev/,http://localhost:5173"'));
  mkdirSync(path.join(d, 'client'), { recursive: true });
  writeFileSync(path.join(d, 'client/.env.production'), 'VITE_SERVER_URL=http://localhost:8787\n');
  const r = run(d, 'preflight.mjs');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /not a plain https address/); assert.match(r.stderr, /VITE_SERVER_URL is/);
});
t('site.mjs --dry prints the right commands and refuses to deploy unconfigured', () => {
  const d = sandbox();
  const blocked = run(d, 'site.mjs', 'deploy', '--dry'); assert.equal(blocked.status, 1); assert.match(blocked.stderr, /Nothing was published/);
  const create = run(d, 'site.mjs', 'create', '--dry'); assert.equal(create.status, 0);
  assert.match(create.stdout, /wrangler pages project create crazy-kart-battle --production-branch main/);
  run(d, 'configure.mjs', '--site', SITE); run(d, 'configure.mjs', '--server', SERVER); run(d, 'configure.mjs', '--project', 'my-kart-game');
  const dep = run(d, 'site.mjs', 'deploy', '--dry'); assert.equal(dep.status, 0, dep.stderr);
  assert.match(dep.stdout, /npm --prefix client run build/);
  assert.match(dep.stdout, /wrangler pages deploy \.\.\/client\/dist --project-name my-kart-game --branch main/);
  assert.equal(run(d, 'site.mjs', 'nonsense', '--dry').status, 1);
});
t('the real project is not secretly leaking anything', () => {
  const r = spawnSync(process.execPath, [path.join(rootDir, 'scripts', 'preflight.mjs'), '--secrets'], { cwd: rootDir, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
});
console.log(`${n} deployment tests passed`);
