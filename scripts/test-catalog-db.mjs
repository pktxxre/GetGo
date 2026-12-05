// Explicit local-only integration checks for generated import transactions. No schema is changed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import catalog from './catalog.cjs';

const root = new URL('../', import.meta.url);
const projectId = /^project_id\s*=\s*"([a-zA-Z0-9_-]+)"/m.exec(
  readFileSync(new URL('supabase/config.toml', root), 'utf8'),
)?.[1];
if (!projectId) throw new Error('Cannot identify the workspace-local Supabase container.');
const psql = ['exec', '-i', `supabase_db_${projectId}`, 'psql', '-U', 'postgres', '-d', 'postgres',
  '-qAt', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=verbose'];
const sql = (input) => execFileSync('docker', psql, {
  input, encoding: 'utf8', timeout: 15_000, stdio: ['pipe', 'pipe', 'pipe'],
});
const literal = (value) => `E'${String(value).replace(/\\/g, '\\\\').replace(/'/g, "''")}'`;
const body = (quests) => catalog.renderCatalogSql(catalog.validateCatalog({ version: 1, quests }))
  .replace(/^begin;\n/m, '').replace(/commit;\n$/, '') + '\ndrop table getgo_catalog_import;\n';
const lastJson = (output) => JSON.parse(output.trim().split('\n').at(-1));

function fixture() {
  const author = randomUUID(), post = randomUUID(), template = randomUUID();
  const slug = `catalog-test-${randomUUID()}`;
  const quest = { slug, title: "a 'quiet' corner \\ $catalog$", neighbourhood: 'Peckham',
    latitude: 51.47, longitude: -0.07, effort: 1, nerve: 2, costPence: 0, originPostId: post };
  const setup = `
    insert into auth.users(id,instance_id,email) values
      ('${author}','00000000-0000-0000-0000-000000000000','${author}@getgo.test');
    insert into public.posts(id,user_id,title,caption,visibility,created_at)
      values ('${post}','${author}','original title','original caption','public','2026-01-01');
    insert into public.post_photos(post_id,storage_path,idx,width,height)
      values ('${post}','https://catalog-test.invalid/photo.jpg',0,600,800);
    insert into public.xp_ledger(user_id,kind,source_id,delta) values ('${author}','post','${post}',50);
  `;
  const existing = (origin = 'curated', ordinal = null) => `
    insert into public.quest_templates(id,slug,title,origin,created_by) values
      ('${template}',${literal(slug)},'existing title','${origin}',${origin === 'user' ? `'${author}'` : 'null'});
    ${ordinal === null ? '' : `update public.posts set template_id='${template}', completion_ordinal=${ordinal} where id='${post}';`}
  `;
  return { author, post, template, slug, quest, setup, existing };
}

test('real origin links once; replay preserves identity, photo, ordinal, time and XP', () => {
  const f = fixture();
  const result = lastJson(sql(`begin; ${f.setup}
    ${body([f.quest])}
    create temporary table first_id as select id from public.quest_templates where slug=${literal(f.slug)};
    ${body([{ ...f.quest, neighbourhood: 'Nunhead' }])}
    select jsonb_build_object(
      'title',t.title,'same_id',t.id=(select id from first_id),'neighbourhood',t.neighbourhood,
      'lon',extensions.st_x(t.geog::extensions.geometry),'lat',extensions.st_y(t.geog::extensions.geometry),
      'ordinal',p.completion_ordinal,'caption',p.caption,'post_title',p.title,
      'created_at_unchanged',p.created_at='2026-01-01'::timestamptz,'location_unchanged',p.geog is null,
      'photos',(select count(*) from public.post_photos where post_id=p.id),
      'xp',(select sum(delta) from public.xp_ledger where user_id=p.user_id),
      'posts',(select count(*) from public.posts where template_id=t.id)
    ) from public.quest_templates t join public.posts p on p.template_id=t.id where p.id='${f.post}';
    rollback;`));
  assert.deepEqual(result, { title: f.quest.title, same_id: true, neighbourhood: 'Nunhead',
    lon: -0.07, lat: 51.47, ordinal: 1, caption: 'original caption', post_title: 'original title',
    created_at_unchanged: true, location_unchanged: true, photos: 1, xp: 50, posts: 1 });
});

test('template-only import never creates feed posts, users, photos or XP', () => {
  const f = fixture();
  const result = lastJson(sql(`begin;
    create temporary table before_counts as select
      (select count(*) from public.posts) as posts, (select count(*) from auth.users) as users,
      (select count(*) from public.post_photos) as photos, (select count(*) from public.xp_ledger) as xp;
    ${body([{ ...f.quest, originPostId: null }])}
    select jsonb_build_object(
      'posts',(select count(*) from public.posts)-posts,'users',(select count(*) from auth.users)-users,
      'photos',(select count(*) from public.post_photos)-photos,'xp',(select count(*) from public.xp_ledger)-xp
    ) from before_counts;
    rollback;`));
  assert.deepEqual(result, { posts: 0, users: 0, photos: 0, xp: 0 });
});

test('metadata-only edits retain an established curated template and its stamped completions', () => {
  const f = fixture();
  const result = lastJson(sql(`begin; ${f.setup} ${f.existing('curated', 7)}
    ${body([{ ...f.quest, originPostId: null }])}
    select jsonb_build_object('same_template',template_id='${f.template}','ordinal',completion_ordinal)
      from public.posts where id='${f.post}'; rollback;`));
  assert.deepEqual(result, { same_template: true, ordinal: 7 });
});

test('the CLI explicitly applies locally, replays stable IDs and never follows a hosted env URL', () => {
  const f = fixture();
  const directory = mkdtempSync(join(tmpdir(), 'getgo-catalog-db-'));
  const path = join(directory, 'quests.json');
  const run = () => execFileSync(process.execPath, [fileURLToPath(new URL('scripts/import-catalog.mjs', root)),
    '--apply-local', '--file', path], { encoding: 'utf8', timeout: 15_000,
    env: { ...process.env, EXPO_PUBLIC_SUPABASE_URL: 'https://example.invalid' } });
  try {
    writeFileSync(path, JSON.stringify({ version: 1, quests: [{ ...f.quest, originPostId: null }] }));
    assert.match(run(), new RegExp(`LOCAL supabase_db_${projectId}`));
    const first = lastJson(sql(`select jsonb_build_object('id',id,'title',title) from public.quest_templates where slug=${literal(f.slug)};`));
    writeFileSync(path, JSON.stringify({ version: 1, quests: [{ ...f.quest, title: 'updated title', originPostId: null }] }));
    assert.match(run(), /"imported": 1/);
    const second = lastJson(sql(`select jsonb_build_object('id',id,'title',title) from public.quest_templates where slug=${literal(f.slug)};`));
    assert.equal(first.id, second.id);
    assert.equal(second.title, 'updated title');
  } finally {
    sql(`delete from public.quest_templates where slug=${literal(f.slug)};`);
    rmSync(directory, { recursive: true, force: true });
  }
});

const failures = [
  ['a missing source', (f) => '', (f) => ({ ...f.quest, originPostId: randomUUID() }), /must be a live public post/],
  ['a private source', (f) => `update public.posts set visibility='private' where id='${f.post}';`, (f) => f.quest, /must be a live public post/],
  ['a soft-deleted source', (f) => `update public.posts set deleted_at=now() where id='${f.post}';`, (f) => f.quest, /must be a live public post/],
  ['a source with no photo', (f) => `delete from public.post_photos where post_id='${f.post}';`, (f) => f.quest, /existing photo/],
  ['a tombstoned author', (f) => `update public.users set tombstoned_at=now() where id='${f.author}';`, (f) => f.quest, /live author/],
  ['a user-created slug', (f) => f.existing('user'), (f) => ({ ...f.quest, originPostId: null }), /user-created quest/],
  ['a source already in another quest', (f) => f.existing('curated', 1), (f) => ({ ...f.quest, slug: `${f.slug}-other` }), /already belongs to another quest/],
  ['a non-origin ordinal', (f) => f.existing('curated', 7), (f) => f.quest, /not the first completion/],
  ['a replacement origin', (f) => `${f.existing()}
    insert into public.posts(user_id,template_id,visibility,completion_ordinal)
      values ('${f.author}','${f.template}','public',1);`, (f) => f.quest, /already has completions/],
];
for (const [name, prepare, entry, error] of failures) {
  test(`refuses ${name} and rolls back earlier entries in the same file`, () => {
    const f = fixture();
    // The earlier slug sorts first: a later error must not leave a partial import behind.
    const earlier = { ...f.quest, slug: `a-${f.slug}`, originPostId: null };
    const failing = entry(f);
    let caught;
    try { sql(`begin; ${f.setup} ${prepare(f)} ${body([earlier, failing])} rollback;`); }
    catch (failure) { caught = failure; }
    assert.ok(caught, 'expected the database to reject the import');
    assert.match(caught.stderr.toString(), error);
    assert.equal(sql(`select count(*) from public.quest_templates where slug in
      (${literal(earlier.slug)},${literal(failing.slug)});`).trim(), '0');
    assert.equal(sql(`select count(*) from auth.users where id='${f.author}';`).trim(), '0');
  });
}

function launch(input) {
  const child = spawn('docker', psql, { stdio: ['pipe', 'pipe', 'pipe'] });
  let output = '', error = '';
  child.stdout.on('data', (data) => { output += data; });
  child.stderr.on('data', (data) => { error += data; });
  const closed = new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, output, error }));
  });
  child.stdin.write(input);
  return { child, closed, output: () => output };
}
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check, label) {
  const deadline = Date.now() + 5000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`);
    await pause(40);
  }
}

for (const importFirst of [true, false]) {
  test(`concurrent first-save: ${importFirst ? 'catalog' : 'save'} wins without restamping history`, async () => {
    const f = fixture();
    const application = `catalog-race-${f.post}`;
    const mint = `set local role authenticated;
      set local request.jwt.claims='{"sub":"${f.author}"}';
      select public.mint_template_from_post('${f.post}');`;
    let first, second;
    sql(`begin; ${f.setup} commit;`);
    try {
      first = launch(`begin; ${importFirst ? body([f.quest]) : mint} select 'READY';\n`);
      await until(() => first.output().includes('READY'), 'first transaction');
      second = launch(`set application_name=${literal(application)}; begin;
        ${importFirst ? mint : body([f.quest])} commit;\n`);
      second.child.stdin.end();
      await until(() => sql(`select count(*) from pg_stat_activity where
        application_name=${literal(application)} and wait_event_type='Lock';`).trim() === '1', 'shared source-post lock');
      first.child.stdin.end('commit;\n');
      assert.equal((await first.closed).code, 0);
      const result = await second.closed;
      if (importFirst) assert.equal(result.code, 0, result.error);
      else { assert.notEqual(result.code, 0); assert.match(result.error, /already belongs to another quest/); }
      const persisted = lastJson(sql(`select jsonb_build_object('ordinal',p.completion_ordinal,
        'origin',t.origin,'count',(select count(*) from public.quest_templates where created_by='${f.author}' or slug=${literal(f.slug)}))
        from public.posts p join public.quest_templates t on t.id=p.template_id where p.id='${f.post}';`));
      assert.deepEqual(persisted, { ordinal: 1, origin: importFirst ? 'curated' : 'user', count: 1 });
    } finally {
      for (const process of [first, second]) if (process && process.child.exitCode === null) process.child.kill();
      await Promise.all([first?.closed, second?.closed]);
      sql(`begin;
        delete from public.posts where user_id='${f.author}';
        delete from public.quest_templates where created_by='${f.author}' or slug=${literal(f.slug)};
        delete from auth.users where id='${f.author}'; commit;`);
    }
  });
}
