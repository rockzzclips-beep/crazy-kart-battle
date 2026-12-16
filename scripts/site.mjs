// Creates and updates the website on Cloudflare Pages.
//   node scripts/site.mjs create     (once)
//   node scripts/site.mjs deploy     (every time you want to publish a new version)
// Add --dry to only print what would run.
import { readFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { preflight } from './preflight.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function plan(rootDir, action) {
  const cfgPath = path.join(rootDir, 'deploy.config.json');
  const project = existsSync(cfgPath) ? JSON.parse(readFileSync(cfgPath, 'utf8')).pagesProject || 'crazy-kart-battle' : 'crazy-kart-battle';
  if (!/^[a-z0-9][a-z0-9-]*$/.test(project)) throw new Error(`Bad Pages project name "${project}" in deploy.config.json`);
  const server = path.join(rootDir, 'server');
  if (action === 'create') return [{ cwd: server, cmd: `npx wrangler pages project create ${project} --production-branch main` }];
  if (action === 'deploy') return [
    { cwd: rootDir, cmd: 'npm --prefix client run build' },
    { cwd: server, cmd: `npx wrangler pages deploy ../client/dist --project-name ${project} --branch main --commit-dirty=true` },
  ];
  throw new Error('Use:  node scripts/site.mjs create   or   node scripts/site.mjs deploy');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [action, ...flags] = process.argv.slice(2);
  const dry = flags.includes('--dry');
  try {
    if (action === 'deploy') {
      const { problems } = preflight(root, { server: false, site: true });
      if (problems.length) { for (const p of problems) console.error('STOP  ' + p); console.error('\nNothing was published.'); process.exit(1); }
    }
    for (const step of plan(root, action)) {
      console.log(`\n> ${step.cmd}`);
      if (dry) continue;
      const r = spawnSync(step.cmd, { cwd: step.cwd, stdio: 'inherit', shell: true });
      if (r.status !== 0) { console.error(`\nThat step failed (exit ${r.status}). Read the message above it, then try again.`); process.exit(r.status ?? 1); }
    }
    if (action === 'deploy' && !dry) console.log('\nPublished. Open the https://...pages.dev address on your phone. (It can take up to a minute to appear.)');
  } catch (e) {
    console.error('PROBLEM: ' + e.message);
    process.exit(1);
  }
}
