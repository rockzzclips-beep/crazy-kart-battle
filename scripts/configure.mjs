// Sets the two web addresses the game needs, in every place they are used.
//
//   node scripts/configure.mjs --site https://crazy-kart-battle.pages.dev
//   node scripts/configure.mjs --server https://crazy-kart-server.YOURNAME.workers.dev
//   node scripts/configure.mjs --project my-own-name          (only if the default Pages name is taken)
//
// --site    where the game lives. Written to server/wrangler.toml (ALLOWED_ORIGINS), so only YOUR website can use your server.
// --server  where the room server lives. Written to client/.env.production, which the game reads when it is built.
// These are public web addresses, not secrets, so it is fine that they are saved in the project.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function cleanOrigin(raw, what) {
  let u;
  try { u = new URL(String(raw).trim()); } catch { throw new Error(`${what}: "${raw}" is not a web address. It should look like https://something.pages.dev`); }
  if (u.protocol !== 'https:') throw new Error(`${what}: the address must start with https:// (you gave ${u.protocol}//)`);
  if (u.pathname !== '/' || u.search || u.hash) throw new Error(`${what}: leave off everything after the host name. Use ${u.origin}`);
  if (u.username || u.password) throw new Error(`${what}: the address must not contain a user name or password.`);
  return u.origin;                 // lower-case, no trailing slash
}

export function cleanProject(raw) {
  const p = String(raw).trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{0,56}[a-z0-9]$/.test(p)) throw new Error('--project: use 2-58 letters, numbers or dashes, for example my-kart-game');
  return p;
}

export function applyAllowedOrigins(toml, site) {
  const re = /^ALLOWED_ORIGINS\s*=\s*".*"\s*$/m;
  if (!re.test(toml)) throw new Error('Could not find the ALLOWED_ORIGINS line in server/wrangler.toml');
  return toml.replace(re, `ALLOWED_ORIGINS = "${site}"`);
}

export function configure(rootDir, opts) {
  const out = [];
  const cfgPath = path.join(rootDir, 'deploy.config.json');
  const cfg = existsSync(cfgPath) ? JSON.parse(readFileSync(cfgPath, 'utf8')) : { pagesProject: 'crazy-kart-battle', siteUrl: '', serverUrl: '' };
  if (Object.hasOwn(opts, 'project')) { cfg.pagesProject = cleanProject(opts.project); out.push(`Pages project name: ${cfg.pagesProject}`); }
  if (Object.hasOwn(opts, 'site')) {
    cfg.siteUrl = cleanOrigin(opts.site, '--site');
    const tomlPath = path.join(rootDir, 'server', 'wrangler.toml');
    writeFileSync(tomlPath, applyAllowedOrigins(readFileSync(tomlPath, 'utf8'), cfg.siteUrl));
    out.push(`server/wrangler.toml: only ${cfg.siteUrl} may use your server`);
  }
  if (Object.hasOwn(opts, 'server')) {
    cfg.serverUrl = cleanOrigin(opts.server, '--server');
    writeFileSync(path.join(rootDir, 'client', '.env.production'), `# Public address of the room server (not a secret). Used when the game is built for the internet.\nVITE_SERVER_URL=${cfg.serverUrl}\n`);
    out.push(`client/.env.production: the game will use ${cfg.serverUrl}`);
  }
  writeFileSync(cfgPath, JSON.stringify(cfg, null, 2) + '\n');
  return out;
}

function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--site' || a === '--server' || a === '--project') o[a.slice(2)] = argv[++i] ?? '';
    else throw new Error(`Unknown option "${a}". Use --site, --server or --project.`);
  }
  return o;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (Object.keys(opts).length === 0) {
      console.log('Usage:\n  node scripts/configure.mjs --site https://YOUR-SITE.pages.dev\n  node scripts/configure.mjs --server https://YOUR-SERVER.workers.dev');
      process.exit(1);
    }
    for (const line of configure(root, opts)) console.log('OK  ' + line);
  } catch (e) {
    console.error('PROBLEM: ' + e.message);
    process.exit(1);
  }
}
