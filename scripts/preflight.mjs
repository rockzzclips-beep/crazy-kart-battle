// A safety check to run before you publish:   npm run preflight
//   --server  only the checks the room server needs
//   --site    only the checks the website needs
//   --secrets only look for secrets in the code (used by the automatic GitHub check)
// It stops you from launching with an open server, a missing server address, or a secret in the code.
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SECRET_PATTERNS = [
  [/CLOUDFLARE_API_TOKEN\s*[=:]\s*['"]?[A-Za-z0-9_-]{20,}/, 'a Cloudflare API token'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'a private key'],
  [/gh[pousr]_[A-Za-z0-9]{30,}/, 'a GitHub token'],
  [/github_pat_[A-Za-z0-9_]{30,}/, 'a GitHub token'],
  [/\bsk-[A-Za-z0-9]{20,}/, 'an API key'],
  [/\bAKIA[0-9A-Z]{16}\b/, 'an AWS key'],
];
const SKIP_DIRS = new Set(['node_modules', 'dist', '.wrangler', '.git', '.test-out']);
const SKIP_FILES = new Set(['package-lock.json', 'preflight.mjs', 'deploy.test.ts']);   // this file and its test list the patterns on purpose
const TEXT = /\.(ts|js|mjs|json|toml|html|css|md|yml|yaml|txt|example|webmanifest)$|^\.env|^\.dev\.vars/;

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const p = path.join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) yield* walk(p);
    else if (st.size < 400_000 && TEXT.test(name) && !SKIP_FILES.has(name)) yield p;
  }
}

/** Returns { problems: string[], notes: string[] }. */
export function preflight(root, { server = true, site = true } = {}) {
  const problems = [];
  const notes = [];
  const read = (rel) => { try { return readFileSync(path.join(root, rel), 'utf8'); } catch { return null; } };

  if (server) {
    const toml = read('server/wrangler.toml');
    const m = toml?.match(/^ALLOWED_ORIGINS\s*=\s*"(.*)"\s*$/m);
    if (!toml || !m) problems.push('server/wrangler.toml has no ALLOWED_ORIGINS line.');
    else if (!m[1].trim()) problems.push('ALLOWED_ORIGINS in server/wrangler.toml is empty, which lets ANY website use your server. Run: node scripts/configure.mjs --site https://YOUR-SITE.pages.dev');
    else for (const o of m[1].split(',').map((s) => s.trim()).filter(Boolean)) {
      if (!/^https:\/\/[a-z0-9.-]+$/i.test(o)) problems.push(`ALLOWED_ORIGINS has "${o}", which is not a plain https address (no path, no slash at the end).`);
    }
    if (toml && /^\s*\[\[?routes\]\]?/m.test(toml)) notes.push('Your wrangler.toml has routes: that needs a domain you own. Remove them for the free workers.dev address.');
  }

  if (site) {
    const env = read('client/.env.production');
    const m = env?.match(/^VITE_SERVER_URL\s*=\s*(\S*)\s*$/m);
    if (!env || !m || !m[1]) problems.push('client/.env.production is missing or has no server address. Run: node scripts/configure.mjs --server https://YOUR-SERVER.workers.dev');
    else if (!/^https:\/\/[a-z0-9.-]+$/i.test(m[1])) problems.push(`VITE_SERVER_URL is "${m[1]}". It must be a plain https address with no slash at the end.`);
  }

  const gi = read('.gitignore') ?? '';
  for (const need of ['node_modules/', '.dev.vars']) if (!gi.includes(need)) problems.push(`.gitignore does not list ${need}`);

  for (const f of walk(root)) {
    const text = readFileSync(f, 'utf8');
    for (const [re, what] of SECRET_PATTERNS) if (re.test(text)) problems.push(`${path.relative(root, f)} looks like it contains ${what}. Remove it and use a secret instead.`);
  }

  if (!existsSync(path.join(root, 'deploy.config.json'))) notes.push('deploy.config.json is missing; the default Pages project name will be used.');
  return { problems, notes };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const only = process.argv.slice(2);
  const opts = only.includes('--secrets') ? { server: false, site: false } : only.includes('--server') ? { server: true, site: false } : only.includes('--site') ? { server: false, site: true } : {};
  const { problems, notes } = preflight(root, opts);
  for (const n of notes) console.log('NOTE  ' + n);
  if (problems.length) {
    for (const p of problems) console.error('STOP  ' + p);
    console.error('\nFix the lines above, then run this again. Nothing was published.');
    process.exit(1);
  }
  console.log('OK  Safe to publish. (Money check: everything here is on the free plans. Never click "Upgrade" or subscribe to "Workers Paid".)');
}
