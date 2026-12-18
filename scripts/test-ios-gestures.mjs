// Native touch regression, local Supabase + an explicitly selected, already booted iOS sim.
// Requires Expo Go (with its first-run education dismissed), Maestro and Java 17+.
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, writeFileSync, openSync, closeSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createNativePostRecovery } from './native-post-recovery.mjs';
import { createNativeBlockLifecycle } from './native-block-lifecycle.mjs';
import { createNativeNearby } from './native-nearby.mjs';
import { createNativeReports } from './native-reports.mjs';
import { createNativeAuthProfile } from './native-auth-profile.mjs';
import { createNativeHandleResume } from './native-handle-resume.mjs';

const logOnly = process.argv.includes('--log-only');
const postRecovery = process.argv.includes('--post-recovery');
const uploadRecovery = process.argv.includes('--upload-recovery');
const blocksOnly = process.argv.includes('--blocks');
const postRemoval = process.argv.includes('--post-removal');
const nearbyOnly = process.argv.includes('--nearby');
const composeLocation = process.argv.includes('--compose-location');
const reportsOnly = process.argv.includes('--reports');
const authProfileOnly = process.argv.includes('--auth-profile');
const handleResumeOnly = process.argv.includes('--handle-resume');
const modes = ['--log-only', '--post-recovery', '--upload-recovery', '--blocks', '--post-removal', '--nearby', '--compose-location', '--reports', '--auth-profile', '--handle-resume'];
if ([logOnly, postRecovery, uploadRecovery, blocksOnly, postRemoval, nearbyOnly, composeLocation, reportsOnly, authProfileOnly, handleResumeOnly].filter(Boolean).length > 1 || process.argv.slice(2).some((arg) => !modes.includes(arg))) throw new Error(`Choose one of ${modes.join(', ')}.`);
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
  MAESTRO_DISABLE_UPDATE_CHECK: 'true',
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
const email = `native-log-${tag}@getgo.test`;
const handle = `native_${tag}`;
// Two visible saves and 31 metadata-only saves exercise the manager's 30-row boundary.
const bookmarks = Array.from({ length: 33 }, (_, index) => ({
  id: randomUUID(), template: index < 2 ? quests[index].template : randomUUID(),
}));
const templateIds = [...quests.map((q) => q.template), ...bookmarks.slice(2).map((b) => b.template)]
  .map((id) => `'${id}'`).join(',');
const output = resolve(`.context/ios-gestures/${Date.now()}-${tag}`);
mkdirSync(output, { recursive: true });
const fixtures = { tag, author, quests, email, handle, bookmarks, viewer: null };
const saveManifest = () => writeFileSync(`${output}/fixtures.json`, JSON.stringify(fixtures, null, 2));
saveManifest();
const recovery = postRecovery || uploadRecovery || postRemoval || composeLocation ? createNativePostRecovery({ backend, anonKey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY,
  output, fixtures, saveManifest, uploadOnly: uploadRecovery, removalOnly: postRemoval, locationOnly: composeLocation }) : null;
if (recovery) childEnv.EXPO_PUBLIC_SUPABASE_URL = recovery.origin;
const blockLifecycle = blocksOnly ? createNativeBlockLifecycle({ backend, output, fixtures, saveManifest }) : null;
if (blockLifecycle) childEnv.EXPO_PUBLIC_SUPABASE_URL = blockLifecycle.origin;
const nativeNearby = nearbyOnly ? createNativeNearby({ backend, output, fixtures, saveManifest }) : null;
if (nativeNearby) childEnv.EXPO_PUBLIC_SUPABASE_URL = nativeNearby.origin;
const nativeReports = reportsOnly ? createNativeReports({ backend, output, fixtures, saveManifest }) : null;
if (nativeReports) childEnv.EXPO_PUBLIC_SUPABASE_URL = nativeReports.origin;
const nativeAuthProfile = authProfileOnly ? createNativeAuthProfile({ backend, output, fixtures, saveManifest }) : null;
if (nativeAuthProfile) childEnv.EXPO_PUBLIC_SUPABASE_URL = nativeAuthProfile.origin;
const nativeHandleResume = handleResumeOnly ? createNativeHandleResume({ backend, output, fixtures, saveManifest }) : null;
if (nativeHandleResume) childEnv.EXPO_PUBLIC_SUPABASE_URL = nativeHandleResume.origin;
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
const runFlow = async (name, variables = {}) => {
  if (interrupted) throw new Error('Native QA interrupted.');
  const label = variables.CASE ? `${name}-${variables.CASE}` : name;
  const commandsLog = openSync(`${output}/${label}.log`, 'w');
  try {
    const code = await new Promise((ok, fail) => {
      flow = spawn(maestro, ['--device', udid, 'test', '--test-output-dir', `${output}/results/${label}`,
        '--debug-output', `${output}/debug/${label}`,
        ...Object.entries({ TAG: tag, PROJECT_URL: 'exp://127.0.0.1:8084', EMAIL: email, HANDLE: handle, ...variables })
          .flatMap(([key, value]) => ['-e', `${key}=${value}`]),
        `.maestro/${name}.yaml`], { env: childEnv, stdio: ['ignore', commandsLog, commandsLog] });
      flow.once('error', fail); flow.once('exit', ok);
    });
    if (code !== 0) throw new Error(`Native flow ${label} failed (${code}); see ${output}/${label}.log`);
  } finally { closeSync(commandsLog); }
};
const assertSql = (statement, expected, message) => {
  if (sql(statement) !== expected) throw new Error(`Native state check failed: ${message}`);
};
try {
  if (recovery) await recovery.start();
  if (blockLifecycle) await blockLifecycle.start();
  if (nativeNearby) await nativeNearby.start();
  if (nativeReports) await nativeReports.start();
  if (nativeAuthProfile) await nativeAuthProfile.start();
  if (nativeHandleResume) await nativeHandleResume.start();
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
  if (!logOnly && !recovery && !blockLifecycle && !nativeNearby && !nativeReports && !nativeAuthProfile && !nativeHandleResume) await runFlow('quest-gestures');
  await runFlow('log-request-code');
  // Read only this run's real Mailpit message. No fixed OTP, admin token mint or app auth bypass.
  const usedMessages = new Set();
  const readOtp = async () => {
  let otp = '';
  const mailDeadline = Date.now() + 30_000;
  while (!otp && Date.now() < mailDeadline) {
    if (interrupted) throw new Error('Native QA interrupted.');
    const mailbox = await fetch('http://127.0.0.1:54324/api/v1/messages?limit=200', { signal: AbortSignal.timeout(5000) }).then((r) => r.json());
    const hit = mailbox.messages?.find((message) => !usedMessages.has(message.ID) && message.To?.some((to) => to.Address.toLowerCase() === email));
    if (hit) {
      const message = await fetch(`http://127.0.0.1:54324/api/v1/message/${hit.ID}`, { signal: AbortSignal.timeout(5000) }).then((r) => r.json());
      otp = `${message.Text ?? ''} ${(message.HTML ?? '').replace(/<[^>]+>/g, ' ')}`.match(/\b(\d{6})\b/)?.[1] ?? '';
      if (otp) usedMessages.add(hit.ID);
    }
    if (!otp) await new Promise((ok) => setTimeout(ok, 250));
  }
  if (!otp) throw new Error('No OTP arrived in local Mailpit for this run.');
  return otp;
  };
  const otp = await readOtp();
  if (nativeHandleResume) {
    await nativeHandleResume.run({ runFlow, sql, otp });
    console.log(`PASS: native cold handle resume from compose (no upload) and /you (explicit profile retry), one code, one claim. Evidence: ${output}`);
  } else if (nativeAuthProfile) {
    await nativeAuthProfile.run({ runFlow, sql, otp, readOtp });
    console.log(`PASS: native verified-code profile recovery for first-time and returning sign-in, without OTP replay. Evidence: ${output}`);
  } else {
  await runFlow('log-claim-handle', { OTP: otp });
  const viewer = sql(`select id from auth.users where email='${email}';`);
  if (!/^[0-9a-f-]{36}$/i.test(viewer)) throw new Error('Native sign-in did not create the expected test account.');
  fixtures.viewer = viewer; saveManifest();
  assertSql(`select handle from public.users where id='${viewer}';`, handle, 'claimed handle persisted');
  if (recovery) {
    await recovery.run({ runFlow, sql, viewer, udid });
    console.log(`PASS: native ${composeLocation ? 'optional compose location denial, grant, clear and exact post metadata' : postRemoval ? 'author post-removal cancellation, uncertain retry, history/media retention and cold links' : uploadRecovery ? 'lost upload acknowledgement, immutable retry and unused-upload cleanup' : 'durable post recovery before/after commit'}. Evidence: ${output}`);
  } else if (blockLifecycle) {
    await blockLifecycle.run({ runFlow, sql, viewer });
    console.log(`PASS: native profile/block-manager return, before/after unblock outages, preference retry, pagination and signed-out cold links. Evidence: ${output}`);
  } else if (nativeNearby) {
    await nativeNearby.run({ runFlow, sql, viewer, udid });
    console.log(`PASS: native Nearby permission denial/opt-in, same-origin transport retry, quest return and explicit location update. Evidence: ${output}`);
  } else if (nativeReports) {
    await nativeReports.run({ runFlow, sql, viewer });
    console.log(`PASS: native report cancellation, keyboard note entry, before/after commit outages, retry, duplicates and return. Evidence: ${output}`);
  } else {
    sql(`begin;
      ${bookmarks.slice(2).map((b, index) => `insert into public.quest_templates(id,slug,title,origin)
        values ('${b.template}','${b.template}','native bookmark ${tag} ${index + 2}','curated');`).join('\n')}
      ${bookmarks.map((b, index) => `insert into public.saves(id,user_id,template_id,created_at)
        values ('${b.id}','${viewer}','${b.template}',now()-interval '${index} seconds');`).join('\n')}
      commit;`);
    const retainedSaves = `select coalesce(jsonb_agg(to_jsonb(s) order by s.id),'[]') from public.saves s
      where user_id='${viewer}' and id<>'${bookmarks[0].id}';`;
    const expectedSaves = sql(retainedSaves);
    const sourceHistory = `select jsonb_build_object(
      'posts', (select jsonb_agg(to_jsonb(p) order by p.id) from public.posts p where user_id='${author}'),
      'photos', (select jsonb_agg(to_jsonb(ph) order by ph.id) from public.post_photos ph
        join public.posts p on p.id=ph.post_id where p.user_id='${author}'),
      'xp', (select jsonb_agg(to_jsonb(x) order by x.id) from public.xp_ledger x where user_id='${author}')
    );`;
    const expectedHistory = sql(sourceHistory);
    await runFlow('log-bookmarks');
    assertSql(`select count(*) from public.saves where user_id='${viewer}';`, '32', 'only the confirmed bookmark was removed');
    assertSql(`select count(*) from public.saves where id='${bookmarks[0].id}';`, '0', 'exact listed bookmark removed');
    assertSql(`select count(*) from public.saves where id='${bookmarks[1].id}';`, '1', 'other visible bookmark retained');
    assertSql(`select count(*) from public.posts where user_id='${author}' and deleted_at is null;`, '6', 'source completions retained');
    assertSql(retainedSaves, expectedSaves, 'other bookmarks, IDs and original saved dates unchanged');
    assertSql(sourceHistory, expectedHistory, 'source posts, photos, ordinals and XP history unchanged');
    writeFileSync(`${output}/state-checks.log`, 'PASS: real OTP account + claimed handle; exact bookmark removed, 32 others and their saved dates retained; source posts, photos, ordinals and XP unchanged.\n');
    console.log(`PASS: ${logOnly ? '' : 'native feed/carousel gestures, '}real OTP + handle, restored log session, saved-tab swipe, paginated metadata manager, cancel/removal and return, sign-out. Evidence: ${output}`);
  }
  }
} finally {
  // Only this run's fixture IDs. No database reset, hosted write or cleanup of other users.
  try {
    if (seeded) {
      if (recovery) {
        const viewer = sql(`select id from auth.users where email='${email}';`);
        if (viewer) await recovery.cleanup({ sql, viewer });
      }
      const extraActors = (fixtures.blockActors ?? []).map((a) => `'${a.id}'`).join(',') || 'null';
      sql(`begin;
        delete from public.analytics_events where user_id in (select id from auth.users where email='${email}');
        delete from auth.users where id='${author}' or email='${email}' or id in (${extraActors});
        delete from public.quest_templates where id in (${templateIds});
        commit;`);
      assertSql(`select count(*) from auth.users where id='${author}' or email='${email}';`, '0', 'test accounts cleaned');
      assertSql(`select count(*) from public.quest_templates where id in (${templateIds});`, '0', 'test templates cleaned');
      assertSql(`select count(*) from auth.users where id in (${extraActors});`, '0', 'extra test identities cleaned');
      writeFileSync(`${output}/cleanup.log`, 'PASS: removed only this run\'s exact test accounts, posts, templates, bookmarks and identified analytics rows.\n');
    }
  } finally {
    if (flow) {
      try { execFileSync('xcrun', ['simctl', 'terminate', udid, 'host.exp.Exponent'], { stdio: 'pipe' }); } catch { /* already stopped */ }
    }
    if (metro?.pid) { try { process.kill(-metro.pid, 'SIGTERM'); } catch { /* already stopped */ } }
    images.closeAllConnections();
    await new Promise((ok) => images.close(ok));
    if (recovery) await recovery.close();
    if (blockLifecycle) await blockLifecycle.close();
    if (nativeNearby) await nativeNearby.close();
    if (nativeReports) await nativeReports.close();
    if (nativeAuthProfile) await nativeAuthProfile.close();
    if (nativeHandleResume) await nativeHandleResume.close();
    if (metroLog !== undefined) closeSync(metroLog);
    process.removeListener('SIGINT', interrupt);
    process.removeListener('SIGTERM', interrupt);
  }
}
