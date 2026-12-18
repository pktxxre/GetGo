// Local native QA only: ordinary app auth/reads/writes; SQL seeds and verifies exact fixtures.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { writeFileSync } from 'node:fs';

export function createNativeBlockLifecycle({ backend, output, fixtures, saveManifest }) {
  assert.equal(backend.protocol, 'http:');
  assert.ok(['127.0.0.1', 'localhost'].includes(backend.hostname));
  assert.equal(backend.port, '54321');
  const origin = 'http://127.0.0.1:8093';
  const actors = Array.from({ length: 31 }, () => ({ id: randomUUID() })).sort((a, b) => a.id.localeCompare(b.id))
    .map((actor, index) => ({ ...actor, handle: `hidden_${fixtures.tag}_${String(index).padStart(2, '0')}` }));
  fixtures.blockActors = actors;
  let active;
  let failed;
  let sql;
  let preferenceFault = false;
  let pageFault = false;
  const cases = [];
  const events = [];
  const record = () => { fixtures.blockLifecycle = { cases, events }; saveManifest(); };
  record();
  const blockCount = () => Number(sql(`select count(*) from public.blocks where blocker_id='${fixtures.viewer}' and blocked_id='${fixtures.author}';`));
  const proxy = createServer(async (req, res) => {
    try {
      const target = new URL(req.url, backend.origin);
      assert.equal(target.origin, backend.origin);
      if (events.length >= 1000) throw new Error('Native block trace exceeded its bound.');
      const event = { case: active?.mode, method: req.method, path: target.pathname };
      events.push(event);
      const chunks = []; let size = 0;
      for await (const chunk of req) { size += chunk.length; assert.ok(size <= 500_000); chunks.push(chunk); }
      const body = Buffer.concat(chunks);
      if (req.method === 'POST' && target.pathname === '/auth/v1/otp') assert.equal(JSON.parse(body).email, fixtures.email);
      const blocks = target.pathname === '/rest/v1/blocks';
      const owner = target.searchParams.get('blocker_id');
      const blocked = target.searchParams.get('blocked_id');
      const deleting = blocks && req.method === 'DELETE';
      if (blocks) {
        event.filters = Object.fromEntries(['blocker_id', 'blocked_id', 'order', 'limit'].filter((key) => target.searchParams.has(key))
          .map((key) => [key, target.searchParams.get(key)]));
        if (req.method === 'GET' || deleting) assert.equal(owner, `eq.${fixtures.viewer}`);
        if (deleting) {
          assert.ok(active);
          assert.equal(blocked, `eq.${active.mode === 'pagination' ? actors[0].id : fixtures.author}`);
          const filters = target.search;
          if (active.deleteFilters) assert.equal(filters, active.deleteFilters, 'uncertain unblocks must retry the exact filters');
          else active.deleteFilters = filters;
          active.attempts++;
        }
        if (req.method === 'POST') {
          assert.deepEqual(JSON.parse(body), { blocker_id: fixtures.viewer, blocked_id: fixtures.author });
          active.blocks++;
        }
      }
      const unavailable = () => {
        event.clientStatus = 503; record();
        res.writeHead(503, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ message: 'local native QA: response unavailable' }));
      };
      if (blocks && req.method === 'GET' && ((preferenceFault && blocked === `eq.${fixtures.author}`) || (pageFault && blocked?.startsWith('gt.')))) {
        event.fault = preferenceFault ? 'preference' : 'page'; unavailable(); return;
      }
      if (deleting && active.fault && active.mode === 'before') {
        active.fault = false; active.countAtLostAck = blockCount(); event.fault = 'before'; unavailable(); return;
      }
      const headers = { ...req.headers };
      for (const key of ['host', 'connection', 'content-length', 'accept-encoding', 'keep-alive', 'proxy-authenticate',
        'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade']) delete headers[key];
      if (['GET', 'HEAD'].includes(req.method)) { delete headers['content-type']; headers['content-length'] = '0'; }
      const upstream = await fetch(target, { method: req.method, headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body,
        redirect: 'manual', signal: AbortSignal.timeout(30_000) });
      const bytes = Buffer.from(await upstream.arrayBuffer());
      event.upstreamStatus = upstream.status;
      if (target.pathname === '/rest/v1/posts' && req.method === 'GET' && target.searchParams.get('user_id') === `eq.${fixtures.author}` && upstream.ok) {
        event.authorPosts = JSON.parse(bytes).map((post) => post.id);
      }
      if (deleting && active.fault && active.mode === 'after') {
        assert.ok(upstream.ok); active.fault = false; active.countAtLostAck = blockCount();
        event.fault = 'after'; unavailable(); return;
      }
      if (deleting && active.mode !== 'pagination' && upstream.ok) preferenceFault = true;
      const responseHeaders = Object.fromEntries(upstream.headers);
      for (const key of ['connection', 'transfer-encoding', 'content-encoding', 'content-length']) delete responseHeaders[key];
      event.clientStatus = upstream.status; record();
      res.writeHead(upstream.status, responseHeaders); res.end(bytes);
    } catch (error) {
      failed ??= error;
      writeFileSync(`${output}/proxy-error.log`, `${error.message}\n`);
      if (!res.headersSent) res.writeHead(502);
      res.end('native block QA proxy failed');
    }
  });
  const healthy = () => { if (failed) throw failed; };
  return {
    origin,
    start: () => new Promise((ok, fail) => { proxy.once('error', fail); proxy.listen(8093, '127.0.0.1', ok); }),
    async run({ runFlow, sql: query, viewer }) {
      sql = query;
      const history = () => sql(`select jsonb_build_object(
        'posts',(select jsonb_agg(to_jsonb(p) order by p.id) from public.posts p where user_id='${fixtures.author}'),
        'photos',(select jsonb_agg(to_jsonb(ph) order by ph.id) from public.post_photos ph join public.posts p on p.id=ph.post_id where p.user_id='${fixtures.author}'),
        'xp',(select jsonb_agg(to_jsonb(x) order by x.id) from public.xp_ledger x where user_id in ('${fixtures.author}','${viewer}')),
        'saves',(select jsonb_agg(to_jsonb(s) order by s.id) from public.saves s where user_id in ('${fixtures.author}','${viewer}')));`);
      const originalHistory = history();
      const variables = { AUTHOR_HANDLE: `seed_${fixtures.tag}`, QUEST_ID: fixtures.quests[0].id };
      for (const mode of ['before', 'after']) {
        active = { mode, fault: true, attempts: 0, blocks: 0 }; cases.push(active); record();
        await runFlow('block-lifecycle', { ...variables, CASE: mode });
        healthy();
        assert.equal(active.blocks, 1, 'cancel must not send a block');
        assert.equal(active.attempts, 2, 'cancel must not DELETE; explicit retry is the same DELETE');
        assert.equal(active.countAtLostAck, mode === 'before' ? 1 : 0);
        assert.equal(blockCount(), 0);
        assert.ok(events.some((e) => e.case === mode && e.fault === 'preference'));
        assert.ok(events.some((e) => e.case === mode && e.authorPosts?.length === 0));
        const acknowledgedRetry = events.findIndex((e) => e.case === mode && e.method === 'DELETE' && e.clientStatus >= 200 && e.clientStatus < 300);
        assert.ok(acknowledgedRetry >= 0 && events.slice(acknowledgedRetry + 1).some((e) => e.case === mode && e.authorPosts?.length === 6),
          'posts returned after unblock must stay hidden behind the last confirmed block while its preference read fails');
        preferenceFault = false;
        await runFlow('block-profile-restored', { ...variables, CASE: mode });
        healthy(); assert.equal(history(), originalHistory);
        active.verified = true; record();
      }
      active = { mode: 'pagination', attempts: 0, blocks: 0 }; cases.push(active); record();
      sql(`begin;
        ${actors.map((actor) => `insert into auth.users(id,instance_id,email) values ('${actor.id}','00000000-0000-0000-0000-000000000000','${actor.id}@getgo.test');
          update public.users set handle='${actor.handle}' where id='${actor.id}';
          insert into public.blocks(blocker_id,blocked_id) values ('${viewer}','${actor.id}');`).join('\n')}
        commit;`);
      const retained = () => sql(`select jsonb_agg(to_jsonb(b) order by b.blocked_id) from public.blocks b where blocker_id='${viewer}' and blocked_id<>'${actors[0].id}';`);
      const originalBlocks = retained();
      pageFault = true;
      const pageVariables = { CASE: 'pagination', FIRST_HANDLE: actors[0].handle, LAST_HANDLE: actors[30].handle };
      await runFlow('block-pagination-outage', pageVariables);
      healthy(); assert.equal(active.attempts, 1);
      assert.equal(sql(`select count(*) from public.blocks where blocker_id='${viewer}';`), '30');
      assert.equal(retained(), originalBlocks);
      pageFault = false;
      await runFlow('block-pagination-retry', pageVariables);
      healthy();
      const pages = events.filter((e) => e.case === 'pagination' && e.method === 'GET' && e.filters?.blocked_id?.startsWith('gt.'));
      assert.ok(pages.some((e) => e.clientStatus === 503) && pages.some((e) => e.clientStatus === 200));
      assert.ok(pages.every((e) => e.filters.blocked_id === `gt.${actors[29].id}`), 'page retries keep the original cursor after removal');
      assert.equal(retained(), originalBlocks); assert.equal(history(), originalHistory);
      active.verified = true; record();
      await runFlow('block-signed-out');
      healthy(); assert.equal(retained(), originalBlocks); assert.equal(history(), originalHistory);
      writeFileSync(`${output}/state-checks.log`, 'PASS: cold native auth; byline/profile block cancel/confirm; manager cancel; before/after DELETE acknowledgement loss; exact retry; known-block preference outage and recovery; profile quest return; settings manager; 31-account pagination after exact removal and continuation outage; signed-out cold links; source posts/photos/ordinals/saves/XP and other blocks/dates unchanged.\n');
    },
    async close() { proxy.closeAllConnections(); await new Promise((ok) => proxy.close(ok)); },
  };
}
