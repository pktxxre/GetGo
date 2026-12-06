// Native touch regression, local Supabase + an explicitly selected, already booted iOS sim.
// Requires Expo Go (with its first-run education dismissed), Maestro and Java 17+.
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, writeFileSync, openSync, closeSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';

if (existsSync('.env')) process.loadEnvFile('.env');
const backend = new URL(process.env.EXPO_PUBLIC_SUPABASE_URL ?? 'http://missing');
if (backend.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(backend.hostname) || backend.port !== '54321') {
  throw new Error('Native QA requires local Supabase at http://127.0.0.1:54321. Hosted runs are refused.');
}
if (!process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY) throw new Error('Missing local anonymous key.');
const udid = process.env.GETGO_IOS_UDID;
if (!udid || !/^[0-9A-F-]{36}$/i.test(udid)) throw new Error('Set GETGO_IOS_UDID to an isolated, booted test simulator UUID.');
const devices = JSON.parse(execFileSync('xcrun', ['simctl', 'list', 'devices', 'available', '--json'], { encoding: 'utf8' }));
const device = Object.values(devices.devices).flat().find((item) => item.udid === udid);
if (device?.state !== 'Booted') throw new Error('The explicitly selected test simulator must already be booted.');
execFileSync('xcrun', ['simctl', 'get_app_container', udid, 'host.exp.Exponent', 'app'], { stdio: 'pipe' });
const maestro = process.env.MAESTRO_BIN ?? 'maestro';
const childEnv = { ...process.env, CI: '1', EXPO_NO_TELEMETRY: '1',
  MAESTRO_CLI_NO_ANALYTICS: '1', MAESTRO_CLI_ANALYSIS_NOTIFICATION_DISABLED: 'true',
  EXPO_PUBLIC_SUPABASE_URL: backend.origin };
execFileSync(maestro, ['--version'], { env: childEnv, stdio: 'pipe' });
const projectId = /^project_id\s*=\s*"([a-zA-Z0-9_-]+)"/m.exec(readFileSync('supabase/config.toml', 'utf8'))?.[1];
if (!projectId) throw new Error('Cannot identify the workspace-local Supabase container.');
const sql = (input) => execFileSync('docker', ['exec', '-i', `supabase_db_${projectId}`, 'psql',
  '-U', 'postgres', '-d', 'postgres', '-qAt', '-v', 'ON_ERROR_STOP=1'], {
  input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 15_000,
}).trim();
sql('select 1;');

const tag = randomUUID().replaceAll('-', '').slice(0, 10);
const author = randomUUID();
const quests = Array.from({ length: 6 }, () => ({ id: randomUUID(), template: randomUUID() }));
const output = resolve(`.context/ios-gestures/${Date.now()}-${tag}`);
mkdirSync(output, { recursive: true });
writeFileSync(`${output}/fixtures.json`, JSON.stringify({ tag, author, quests }, null, 2));
const pixels = readFileSync('assets/noise.png'); // Synthetic pixels, not fabricated catalog content.
const images = createServer((req, res) => {
  if (req.url !== '/photo.png') { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'Content-Type': 'image/png' }); res.end(pixels);
});
let metro;
let flow;
let interrupted = false;
const interrupt = () => { interrupted = true; flow?.kill('SIGTERM'); };
process.once('SIGINT', interrupt);
process.once('SIGTERM', interrupt);
let seeded = false;
let metroLog;
let commandsLog;
try {
  // Both ports must be free; never reuse an unrelated development server or another test.
  await new Promise((ok, fail) => { images.once('error', fail); images.listen(8092, '127.0.0.1', ok); });
  const occupied = await fetch('http://127.0.0.1:8084/status', { signal: AbortSignal.timeout(1000) }).then(() => true).catch(() => false);
  if (occupied) throw new Error('Native QA port 8084 is occupied. Leave it free before running.');
  metroLog = openSync(`${output}/metro.log`, 'w');
  metro = spawn('npx', ['expo', 'start', '--localhost', '--port', '8084'], {
    env: childEnv, detached: true, stdio: ['ignore', metroLog, metroLog],
  });
  let spawnError;
  metro.on('error', (error) => { spawnError = error; });
  const deadline = Date.now() + 120_000;
  let ready = false;
  while (Date.now() < deadline) {
    if (interrupted) throw new Error('Native QA interrupted.');
    if (spawnError) throw spawnError;
    if (metro.exitCode !== null) throw new Error('Isolated Metro exited; see metro.log.');
    ready = await fetch('http://127.0.0.1:8084/status', { signal: AbortSignal.timeout(1000) })
      .then(async (r) => r.ok && (await r.text()).includes('packager-status:running')).catch(() => false);
    if (ready) break;
    await new Promise((ok) => setTimeout(ok, 250));
  }
  if (!ready) throw new Error('Isolated Metro did not become ready; see metro.log.');
  sql(`begin;
    insert into auth.users(id,instance_id,email) values
      ('${author}','00000000-0000-0000-0000-000000000000','native-seed-${tag}@getgo.test');
    update public.users set handle='seed_${tag}' where id='${author}';
    ${quests.map((q, index) => `
      insert into public.quest_templates(id,slug,title,origin) values
        ('${q.template}','${q.template}','native quest ${tag} ${index}','curated');
      insert into public.posts(id,user_id,template_id,title,caption,visibility,completion_ordinal,created_at)
        values ('${q.id}','${author}','${q.template}','native quest ${tag} ${index}',
          'native smoke ${tag} ${index}','public',1,now()-interval '${index} seconds');
      insert into public.post_photos(post_id,storage_path,idx,width,height)
        values ('${q.id}','http://127.0.0.1:8092/photo.png',0,800,1000);
    `).join('\n')}
    commit;`);
  seeded = true;
  commandsLog = openSync(`${output}/maestro.log`, 'w');
  const code = await new Promise((ok, fail) => {
    flow = spawn(maestro, ['--device', udid, 'test', '--test-output-dir', `${output}/results`,
      '--debug-output', `${output}/debug`, '-e', `TAG=${tag}`, '-e', 'PROJECT_URL=exp://127.0.0.1:8084',
      '.maestro/quest-gestures.yaml'], { env: childEnv, stdio: ['ignore', commandsLog, commandsLog] });
    flow.once('error', fail); flow.once('exit', ok);
  });
  if (code !== 0) throw new Error(`Native gesture regression failed (${code}); see ${output}/maestro.log`);
  console.log(`PASS: native tab tap/swipe, four-page carousel, mid-article scroll and top drag-dismiss. Evidence: ${output}`);
} finally {
  // Only this run's fixture IDs. No database reset, hosted write or cleanup of other users.
  try {
    if (seeded) sql(`begin; delete from auth.users where id='${author}';
      delete from public.quest_templates where id in (${quests.map((q) => `'${q.template}'`).join(',')}); commit;`);
  } finally {
    if (flow) {
      try { execFileSync('xcrun', ['simctl', 'terminate', udid, 'host.exp.Exponent'], { stdio: 'pipe' }); } catch { /* already stopped */ }
    }
    if (metro?.pid) { try { process.kill(-metro.pid, 'SIGTERM'); } catch { /* already stopped */ } }
    images.closeAllConnections();
    await new Promise((ok) => images.close(ok));
    if (metroLog !== undefined) closeSync(metroLog);
    if (commandsLog !== undefined) closeSync(commandsLog);
    process.removeListener('SIGINT', interrupt);
    process.removeListener('SIGTERM', interrupt);
  }
}
