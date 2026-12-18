// Native-only, loopback-only QA. Location comes from Core Location, not a product test hook.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { writeFileSync } from 'node:fs';

export function createNativeNearby({ backend, output, fixtures, saveManifest }) {
  assert.equal(backend.protocol, 'http:');
  assert.ok(['127.0.0.1', 'localhost'].includes(backend.hostname));
  assert.equal(backend.port, '54321');
  let phase = 'onboarding';
  let outage = false;
  let failed;
  let device;
  const events = [];
  fixtures.nearby = { events, origins: { first: { lat: 51.5, lon: -0.1 }, moved: { lat: 51.5, lon: -0.2 } } };
  const record = () => saveManifest();
  const healthy = () => { if (failed) throw failed; };
  const sim = (...args) => execFileSync('xcrun', ['simctl', ...args], { stdio: 'pipe', timeout: 20_000 });
  const proxy = createServer(async (req, res) => {
    try {
      const target = new URL(req.url, backend.origin);
      assert.equal(target.origin, backend.origin);
      assert.ok(events.length < 500, 'bounded native Nearby trace');
      const event = { phase, method: req.method, path: target.pathname };
      events.push(event);
      const chunks = []; let size = 0;
      for await (const chunk of req) { size += chunk.length; assert.ok(size <= 500_000); chunks.push(chunk); }
      const body = Buffer.concat(chunks);
      if (target.pathname === '/auth/v1/otp' && req.method === 'POST') assert.equal(JSON.parse(body).email, fixtures.email);
      const nearby = target.pathname === '/rest/v1/rpc/feed_nearby_page';
      if (nearby) {
        assert.equal(req.method, 'POST');
        const request = JSON.parse(body);
        assert.deepEqual(Object.keys(request).sort(), ['p_after_id', 'p_after_point', 'p_lat', 'p_limit', 'p_lon']);
        event.request = request; // Only the known Nearby arguments; never auth bodies/headers.
        if (outage) {
          event.clientStatus = 503; record();
          res.writeHead(503, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ message: 'local native QA: Nearby temporarily unavailable' })); return;
        }
      }
      const headers = { ...req.headers };
      for (const key of ['host', 'connection', 'content-length', 'accept-encoding', 'keep-alive', 'proxy-authenticate',
        'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade']) delete headers[key];
      if (['GET', 'HEAD'].includes(req.method)) { delete headers['content-type']; headers['content-length'] = '0'; }
      const upstream = await fetch(target, { method: req.method, headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body,
        redirect: 'manual', signal: AbortSignal.timeout(30_000) });
      const bytes = Buffer.from(await upstream.arrayBuffer());
      event.clientStatus = upstream.status;
      if (nearby && upstream.ok) event.ids = JSON.parse(bytes).map((row) => row.id);
      const responseHeaders = Object.fromEntries(upstream.headers);
      for (const key of ['connection', 'transfer-encoding', 'content-encoding', 'content-length']) delete responseHeaders[key];
      record(); res.writeHead(upstream.status, responseHeaders); res.end(bytes);
    } catch (error) {
      failed ??= error;
      writeFileSync(`${output}/proxy-error.log`, `${error.message}\n`);
      if (!res.headersSent) res.writeHead(502);
      res.end('native Nearby QA proxy failed');
    }
  });
  record();
  const reads = (label) => events.filter((event) => event.phase === label && event.request);
  const assertOrigin = (rows, lon) => {
    assert.ok(rows.length > 0);
    for (const row of rows) {
      assert.ok(Math.abs(row.request.p_lon - lon) < 0.00001);
      assert.ok(Math.abs(row.request.p_lat - 51.5) < 0.00001);
      assert.equal(row.request.p_after_id, null); assert.equal(row.request.p_after_point, null);
    }
  };
  return {
    origin: 'http://127.0.0.1:8093',
    start: () => new Promise((ok, fail) => { proxy.once('error', fail); proxy.listen(8093, '127.0.0.1', ok); }),
    async run({ runFlow, sql, viewer, udid }) {
      device = udid;
      sql(`begin; ${fixtures.quests.map((quest, index) => `update public.posts
        set geog=extensions.st_setsrid(extensions.st_makepoint(${-0.1 - index * 0.02},51.5),4326)::extensions.geography
        where id='${quest.id}';`).join('\n')} commit;`);
      const history = () => sql(`select jsonb_build_object(
        'posts',(select jsonb_agg(to_jsonb(p) order by p.id) from public.posts p where user_id='${fixtures.author}'),
        'photos',(select jsonb_agg(to_jsonb(ph) order by ph.id) from public.post_photos ph join public.posts p on p.id=ph.post_id where p.user_id='${fixtures.author}'),
        'templates',(select jsonb_agg(to_jsonb(t) order by t.id) from public.quest_templates t where id in (${fixtures.quests.map((q) => `'${q.template}'`).join(',')})),
        'xp',(select jsonb_agg(to_jsonb(x) order by x.id) from public.xp_ledger x where user_id in ('${fixtures.author}','${viewer}')),
        'saves',(select jsonb_agg(to_jsonb(s) order by s.id) from public.saves s where user_id='${viewer}'));`);
      const originalHistory = history();
      assert.equal(events.filter((event) => event.request).length, 0, 'auth/log never activates Nearby');
      sim('terminate', udid, 'host.exp.Exponent');
      sim('privacy', udid, 'reset', 'location', 'host.exp.Exponent');
      sim('location', udid, 'set', '51.5,-0.1');
      phase = 'denied';
      await runFlow('nearby-denied'); healthy();
      assert.equal(reads('denied').length, 0, 'denial and return must not query Nearby');
      // Reset only this dedicated host's foreground-location permission to exercise a new
      // real system prompt. No app data, keychain, photo permission or broad TCC reset.
      sim('terminate', udid, 'host.exp.Exponent');
      sim('privacy', udid, 'reset', 'location', 'host.exp.Exponent');
      phase = 'outage'; outage = true;
      await runFlow('nearby-opt-in'); healthy();
      assertOrigin(reads('outage'), -0.1);
      assert.ok(reads('outage').every((event) => event.clientStatus === 503));
      sim('location', udid, 'set', '51.5,-0.2');
      phase = 'retry'; outage = false;
      await runFlow('nearby-retry'); healthy();
      assertOrigin(reads('retry'), -0.1);
      assert.equal(reads('retry').at(-1).ids[0], fixtures.quests[0].id);
      phase = 'return';
      await runFlow('nearby-return'); healthy();
      assertOrigin(reads('return'), -0.1);
      assert.equal(reads('return').at(-1).ids[0], fixtures.quests[0].id);
      phase = 'update';
      await runFlow('nearby-update'); healthy();
      assertOrigin(reads('update'), -0.2);
      assert.equal(reads('update').at(-1).ids[0], fixtures.quests[5].id);
      phase = 'signout';
      await runFlow('post-recovery-sign-out'); healthy();
      const count = events.filter((event) => event.request).length;
      phase = 'cold-home';
      await runFlow('nearby-cold-home'); healthy();
      assert.equal(events.filter((event) => event.request).length, count, 'cold anonymous home remains location-lazy');
      assert.equal(history(), originalHistory, 'location browsing never changes completions/photos/templates/XP/bookmarks');
      fixtures.nearby.verified = true; record();
      writeFileSync(`${output}/state-checks.log`, 'PASS: cold OTP/handle remains location-lazy; actual system denial leaves inline state and reachable tabs; denied quest return sends no Nearby RPC; actual foreground opt-in; first-read HTTP outage; explicit same-origin retry after simulated movement; quest return keeps origin/order; explicit update captures moved origin and changes real server order; cold signed-out home stays lazy; source posts/photos/templates/ordinals/XP and saves unchanged.\n');
    },
    async close() {
      try {
        if (device) {
          sim('location', device, 'clear');
          sim('privacy', device, 'reset', 'location', 'host.exp.Exponent');
        }
      } finally { proxy.closeAllConnections(); await new Promise((ok) => proxy.close(ok)); }
    },
  };
}
