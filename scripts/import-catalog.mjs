#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import catalog from './catalog.cjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const HELP = `Curated quest catalog (D15)
  npm run catalog:check [-- --file path.json]    validate and preview; no database needed
  npm run catalog:plan [-- --file path.json]     emit a reviewable SQL transaction
  npm run catalog:import [-- --file path.json]   apply to this workspace's LOCAL Supabase

Options: --file PATH, --check, --sql, --apply-local, --help
The default is a read-only preview. Hosted writes are not performed by this command.
`;

function main() {
  const args = process.argv.slice(2);
  let file = resolve(root, 'content/quests.json');
  let mode = 'check';
  let selected = false;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === '--help') { console.log(HELP); return; }
    if (arg === '--file') {
      if (!args[index + 1] || args[index + 1].startsWith('--')) throw new Error('--file needs a path');
      file = resolve(args[++index]);
    } else if (['--check', '--sql', '--apply-local'].includes(arg)) {
      if (selected) throw new Error('choose exactly one of --check, --sql or --apply-local');
      mode = arg.slice(2); selected = true;
    } else throw new Error(`unknown argument: ${arg}`);
  }
  const quests = catalog.validateCatalog(JSON.parse(readFileSync(file, 'utf8')));
  if (mode === 'sql') { process.stdout.write(catalog.renderCatalogSql(quests)); return; }
  console.log(`catalog: ${quests.length} quest(s), ${quests.filter((q) => q.originPostId).length} with a real origin post`);
  if (!quests.length) { console.log('catalog is empty — add verified content to content/quests.json; no changes made.'); return; }
  if (mode === 'check') {
    console.table(quests.map((q) => ({ slug: q.slug, title: q.title,
      location: `${q.latitude}, ${q.longitude}`, origin: q.originPostId ?? 'template only (not a feed post)' })));
    console.log('preview only; database state and source-post eligibility have not been checked.');
    return;
  }
  const projectId = /^project_id\s*=\s*"([a-zA-Z0-9_-]+)"/m.exec(
    readFileSync(resolve(root, 'supabase/config.toml'), 'utf8'),
  )?.[1];
  if (!projectId) throw new Error('cannot identify this workspace\'s local Supabase container');
  console.log(`target: LOCAL supabase_db_${projectId} (never the hosted project in .env)`);
  const result = execFileSync('docker', ['exec', '-i', `supabase_db_${projectId}`, 'psql',
    '-U', 'postgres', '-d', 'postgres', '-qAt', '-v', 'ON_ERROR_STOP=1'], {
    input: catalog.renderCatalogSql(quests), encoding: 'utf8', timeout: 60_000,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  console.log(result.trim());
}

try { main(); } catch (error) {
  console.error(error.stderr?.toString().trim() || error.message);
  process.exitCode = 1;
}
