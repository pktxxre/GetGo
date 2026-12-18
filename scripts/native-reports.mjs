// Local native QA: actual report UI/auth/INSERTs, exact SQL fixtures and read-only verification.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { writeFileSync } from 'node:fs';

export function createNativeReports({ backend, output, fixtures, saveManifest }) {
  assert.equal(backend.protocol, 'http:');
  assert.ok(['127.0.0.1', 'localhost'].includes(backend.hostname));
  assert.equal(backend.port, '54321');
  const cases = [];
  const events = [];
  let active;
  let sql;
  let failed;
  let latestToken;
  fixtures.reports = { cases, events };
  const record = () => saveManifest();
  const healthy = () => { if (failed) throw failed; };
  const reportRows = () => JSON.parse(sql(`select coalesce(jsonb_agg(to_jsonb(r) order by r.id),'[]')
    from public.reports r where reporter_id='${fixtures.viewer}' and post_id='${active.postId}';`));
  const proxy = createServer(async (req, res) => {
    try {
      const target = new URL(req.url, backend.origin);
      assert.equal(target.origin, backend.origin);
      assert.ok(events.length < 500, 'bounded native report trace');
      const event = { case: active?.mode, method: req.method, path: target.pathname };
      events.push(event);
      if (target.pathname.startsWith('/rest/v1/') && req.headers.authorization) {
        const bearer = req.headers.authorization.replace(/^Bearer /i, '');
        if (latestToken) event.matchesLatestSession = bearer === latestToken;
        try {
          const expires = JSON.parse(Buffer.from(bearer.split('.')[1], 'base64url')).exp;
          if (Number.isFinite(expires)) event.remainingLifetimeSeconds = Math.floor(expires - Date.now() / 1000);
        } catch { /* never retain tokens or their payloads */ }
      }
      const chunks = []; let size = 0;
      for await (const chunk of req) { size += chunk.length; assert.ok(size <= 500_000); chunks.push(chunk); }
      const body = Buffer.concat(chunks);
      if (req.method === 'POST' && target.pathname === '/auth/v1/otp') assert.equal(JSON.parse(body).email, fixtures.email);
      const reporting = req.method === 'POST' && target.pathname === '/rest/v1/reports';
      if (reporting) {
        assert.ok(active);
        const request = JSON.parse(body);
        assert.deepEqual(Object.keys(request).sort(), ['note', 'post_id', 'reason', 'reporter_id']);
        assert.equal(request.post_id, active.postId); assert.equal(request.reporter_id, fixtures.viewer);
        assert.ok(['spam', 'other'].includes(request.reason));
        assert.ok(typeof request.note === 'string' && request.note.startsWith(`native report ${fixtures.tag} `));
        active.requests.push(request);
        if (active.requests.length === 2) assert.deepEqual(request, active.requests[0], 'explicit retry preserves the original reason and note');
        event.request = request; // Only known synthetic report fields. Never retain auth data.
      }
      const unavailable = () => {
        active.rowsAtLostAck = reportRows(); event.clientStatus = 503; record();
        res.writeHead(503, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ message: 'local native QA: report response unavailable' }));
      };
      if (reporting && active.fault && active.mode === 'before') { active.fault = false; unavailable(); return; }
      const headers = { ...req.headers };
      for (const key of ['host', 'connection', 'content-length', 'accept-encoding', 'keep-alive', 'proxy-authenticate',
        'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade']) delete headers[key];
      if (['GET', 'HEAD'].includes(req.method)) { delete headers['content-type']; headers['content-length'] = '0'; }
      const upstream = await fetch(target, { method: req.method, headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body,
        redirect: 'manual', signal: AbortSignal.timeout(30_000) });
      const bytes = Buffer.from(await upstream.arrayBuffer());
      event.upstreamStatus = upstream.status;
      if (reporting && upstream.ok) active.originalRows ??= reportRows();
      if (!upstream.ok && target.pathname.startsWith('/rest/v1/')) {
        try {
          const error = JSON.parse(bytes);
          const code = error.code;
          if (typeof code === 'string' && /^[A-Z0-9_]{1,32}$/.test(code)) event.backendCode = code;
          if (code === 'PGRST303' && /expired/i.test(error.message ?? '')) event.backendReason = 'jwt_expired';
          if (code === 'PGRST303' && /not yet valid/i.test(error.message ?? '')) event.backendReason = 'jwt_not_yet_valid';
        } catch { /* no arbitrary backend text or response body */ }
      }
      if (upstream.ok && ['/auth/v1/verify', '/auth/v1/token'].includes(target.pathname)) latestToken = JSON.parse(bytes).access_token ?? latestToken;
      if (reporting && active.fault && active.mode === 'after') {
        assert.ok(upstream.ok, 'withhold only a real successful report');
        active.fault = false; unavailable(); return;
      }
      const responseHeaders = Object.fromEntries(upstream.headers);
      for (const key of ['connection', 'transfer-encoding', 'content-encoding', 'content-length']) delete responseHeaders[key];
      event.clientStatus = upstream.status; record(); res.writeHead(upstream.status, responseHeaders); res.end(bytes);
    } catch (error) {
      failed ??= error;
      writeFileSync(`${output}/proxy-error.log`, `${error.message}\n`);
      if (!res.headersSent) res.writeHead(502);
      res.end('native report QA proxy failed');
    }
  });
  record();
  return {
    origin: 'http://127.0.0.1:8093',
    start: () => new Promise((ok, fail) => { proxy.once('error', fail); proxy.listen(8093, '127.0.0.1', ok); }),
    async run({ runFlow, sql: query, viewer }) {
      sql = query;
      const bookmark = fixtures.bookmarks[0];
      sql(`insert into public.saves(id,user_id,template_id) values ('${bookmark.id}','${viewer}','${bookmark.template}');`);
      const history = () => sql(`select jsonb_build_object(
        'posts',(select jsonb_agg(to_jsonb(p) order by p.id) from public.posts p where user_id in ('${fixtures.author}','${viewer}')),
        'photos',(select jsonb_agg(to_jsonb(ph) order by ph.id) from public.post_photos ph join public.posts p on p.id=ph.post_id where p.user_id in ('${fixtures.author}','${viewer}')),
        'templates',(select jsonb_agg(to_jsonb(t) order by t.id) from public.quest_templates t where id in (${fixtures.quests.map((q) => `'${q.template}'`).join(',')})),
        'ratings',(select jsonb_agg(to_jsonb(r) order by r.id) from public.ratings r where rater_id in ('${fixtures.author}','${viewer}')),
        'xp',(select jsonb_agg(to_jsonb(x) order by x.id) from public.xp_ledger x where user_id in ('${fixtures.author}','${viewer}')),
        'saves',(select jsonb_agg(to_jsonb(s) order by s.id) from public.saves s where user_id='${viewer}'));`);
      const originalHistory = history();
      for (const [index, mode] of ['before', 'after'].entries()) {
        active = { mode, postId: fixtures.quests[index].id, fault: true, requests: [] };
        cases.push(active); record();
        const note = `native report ${fixtures.tag} ${mode}`;
        await runFlow('reports-lifecycle', { CASE: mode, POST_ID: active.postId, TITLE: `native quest ${fixtures.tag} ${index}`, NOTE: note });
        healthy();
        assert.equal(active.requests.length, 3, 'cancel sends nothing; one attempt, one retry and one deliberate duplicate');
        assert.deepEqual(active.requests[2], { post_id: active.postId, reporter_id: viewer, reason: 'other', note: `${note} duplicate` });
        assert.equal(active.rowsAtLostAck.length, mode === 'before' ? 0 : 1);
        const rows = reportRows();
        assert.equal(rows.length, 1);
        assert.deepEqual(rows, active.originalRows, 'duplicate attempts preserve the first report ID/date/content');
        assert.deepEqual({ post_id: rows[0].post_id, reporter_id: rows[0].reporter_id, reason: rows[0].reason, note: rows[0].note },
          { post_id: active.postId, reporter_id: viewer, reason: 'spam', note });
        if (mode === 'after') assert.deepEqual(rows, active.rowsAtLostAck, 'duplicate retries preserve original report ID/date/content');
        const replies = events.filter((event) => event.case === mode && event.request);
        assert.deepEqual(replies.map((event) => event.clientStatus), mode === 'before' ? [503, 201, 409] : [503, 409, 409]);
        assert.equal(replies.at(-1).backendCode, '23505');
        assert.equal(history(), originalHistory, 'reporting must not hide/edit posts or change photos/ordinals/XP/bookmarks');
        active.stored = rows[0]; active.verified = true; record();
      }
      assert.equal(sql(`select count(*) from public.reports where reporter_id='${viewer}';`), '2');
      await runFlow('post-recovery-sign-out');
      await runFlow('reports-anonymous', { POST_ID: fixtures.quests[0].id, TITLE: `native quest ${fixtures.tag} 0` });
      healthy(); assert.equal(history(), originalHistory);
      fixtures.reports.verified = true; record();
      writeFileSync(`${output}/state-checks.log`, 'PASS: real OTP/handle; report cancel without INSERT; native note/keyboard and ordinary send; before/after commit HTTP outages; explicit same-body retry; original report ID/date/reason/note retained after duplicates; real report/quest Back return; source posts/photos/templates/ordinals/ratings/XP/bookmark/date unchanged; sign-out and anonymous report-control absence.\n');
    },
    async close() { proxy.closeAllConnections(); await new Promise((ok) => proxy.close(ok)); },
  };
}
