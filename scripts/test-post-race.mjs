// Real concurrent RPC regression. Uses uniquely owned, disposable LOCAL fixtures, never hosted.
import { execFileSync, spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';

const projectId = /^project_id\s*=\s*"([a-zA-Z0-9_-]+)"/m.exec(
  readFileSync(new URL('../supabase/config.toml', import.meta.url), 'utf8'),
)?.[1];
if (!projectId) throw new Error('Cannot identify the workspace-local Supabase container.');
const args = ['exec','-i',`supabase_db_${projectId}`,'psql','-U','postgres','-d','postgres','-qAt','-v','ON_ERROR_STOP=1'];
const sql = (input) => execFileSync('docker', args, { input, encoding: 'utf8', timeout: 15_000, stdio: ['pipe','pipe','pipe'] }).trim();
function launch(input) {
  const child = spawn('docker', args);
  let output = '', error = '';
  child.stdout.on('data', (data) => { output += data; });
  child.stderr.on('data', (data) => { error += data; });
  const done = new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, output, error }));
  });
  child.stdin.write(input);
  return { child, done, output: () => output };
}
async function until(check) {
  const deadline = Date.now() + 5000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('Timed out waiting for the concurrent post retry');
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
}
const author = randomUUID(), post = randomUUID();
const application = `post-retry-${post}`;
const client = `set local role authenticated; set local request.jwt.claims='{"sub":"${author}"}';`;
const rpc = `select public.create_post('${post}',array['${author}/${post}/0.jpg'],p_caption=>'one intent');`;
let first, second;
try {
  sql(`insert into auth.users(id,instance_id,email) values ('${author}','00000000-0000-0000-0000-000000000000','post-race-${author}@getgo.test');
    update public.users set handle='race_${author.replace(/-/g, '').slice(0, 15)}' where id='${author}';`);
  first = launch(`begin; ${client} ${rpc} select 'READY';\n`);
  await until(() => first.output().includes('READY'));
  second = launch(`set application_name='${application}'; begin; ${client} ${rpc} commit;\n`);
  second.child.stdin.end();
  await until(() => sql(`select count(*) from pg_stat_activity where application_name='${application}' and wait_event_type='Lock';`) === '1');
  first.child.stdin.end('commit;\n');
  const results = await Promise.all([first.done,second.done]);
  for (const result of results) {
    assert.equal(result.code,0,result.error);
    const data = JSON.parse(result.output.split('\n').find((line) => line.startsWith('{')));
    assert.equal(data.post.id,post);
    assert.equal(data.xp_total,50);
  }
  const persisted = JSON.parse(sql(`select jsonb_build_object(
    'posts',(select count(*) from public.posts where id='${post}'),
    'photos',(select count(*) from public.post_photos where post_id='${post}'),
    'awards',(select count(*) from public.xp_ledger where user_id='${author}'),
    'xp',(select sum(delta) from public.xp_ledger where user_id='${author}'));`));
  assert.deepEqual(persisted,{ posts:1,photos:1,awards:1,xp:50 });
  console.log('PASS: observed lock wait; both concurrent RPCs returned the same post; one photo and one XP award.');
} finally {
  for (const running of [first,second]) if (running && running.child.exitCode === null) running.child.kill();
  await Promise.all([first?.done,second?.done]);
  sql(`delete from auth.users where id='${author}';`);
}
