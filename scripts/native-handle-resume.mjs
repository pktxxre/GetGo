// Local-only native QA: a real OTP session left before claiming a handle, then resumed cold.
// Real OTP/session/claim; the only injection is one armed REST 500 on the cold /you handle read.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { writeFileSync } from 'node:fs';

export function createNativeHandleResume({ backend, output, fixtures, saveManifest }) {
  assert.equal(backend.protocol, 'http:');
  assert.ok(['127.0.0.1', 'localhost'].includes(backend.hostname));
  assert.equal(backend.port, '54321');
  const events = [];
  const counts = { verifies: 0, sends: 0, claims: 0, handleReads: 0, storageWrites: 0, createPost: 0, injected: 0 };
  let phase = 'sign-in';
  let armed = false;
  let failed;
  fixtures.handleResume = { counts, events };
  const record = () => saveManifest();
  const healthy = () => { if (failed) throw failed; };
  const proxy = createServer(async (req, res) => {
    try {
      const target = new URL(req.url, backend.origin);
      assert.equal(target.origin, backend.origin);
      assert.ok(events.length < 600, 'bounded handle-resume trace');
      const event = { phase, method: req.method, path: target.pathname };
      events.push(event);
      const chunks = []; let size = 0;
      for await (const chunk of req) { size += chunk.length; assert.ok(size <= 500_000); chunks.push(chunk); }
      const body = Buffer.concat(chunks);
      if (req.method === 'POST' && target.pathname === '/auth/v1/otp') { assert.equal(JSON.parse(body).email, fixtures.email); counts.sends++; }
      if (req.method === 'POST' && target.pathname === '/auth/v1/verify') counts.verifies++;
      if (target.pathname.startsWith('/storage/v1/object') && !['GET', 'HEAD'].includes(req.method)) counts.storageWrites++;
      if (target.pathname === '/rest/v1/rpc/create_post') counts.createPost++;
      if (target.pathname === '/rest/v1/users' && req.method === 'PATCH') {
        assert.equal(target.searchParams.get('id'), `eq.${fixtures.viewer}`);
        assert.deepEqual(JSON.parse(body), { handle: fixtures.handle });
        counts.claims++;
      }
      const handleRead = req.method === 'GET' && target.pathname === '/rest/v1/users' &&
        target.searchParams.get('select') === 'handle' && fixtures.viewer && target.searchParams.get('id') === `eq.${fixtures.viewer}`;
      if (handleRead) counts.handleReads++;
      // 500, not 503: postgrest-js transparently retries idempotent GETs on 503/520.
      if (handleRead && armed) {
        armed = false; counts.injected++;
        event.injected = 'profile_500'; event.clientStatus = 500; record();
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ code: 'LOCAL_QA_PROFILE', message: 'local native QA: profile unavailable' })); return;
      }
      const headers = { ...req.headers };
      for (const key of ['host', 'connection', 'content-length', 'accept-encoding', 'keep-alive', 'proxy-authenticate',
        'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade']) delete headers[key];
      if (['GET', 'HEAD'].includes(req.method)) { delete headers['content-type']; headers['content-length'] = '0'; }
      const upstream = await fetch(target, { method: req.method, headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body,
        redirect: 'manual', signal: AbortSignal.timeout(30_000) });
      const bytes = Buffer.from(await upstream.arrayBuffer());
      if (req.method === 'POST' && target.pathname === '/auth/v1/verify' && upstream.ok) {
        const verified = JSON.parse(bytes);
        assert.match(verified.user.id, /^[0-9a-f-]{36}$/i);
        fixtures.viewer = verified.user.id;
      }
      if (!upstream.ok && target.pathname.startsWith('/rest/v1/')) {
        // Safe classification only: who refused (PostgREST code/SQLSTATE vs the API gateway's
        // fixed message) and whether a bearer was a user JWT. Never tokens or arbitrary text.
        try {
          const error = JSON.parse(bytes);
          if (typeof error.code === 'string' && /^[A-Z0-9_]{1,32}$/.test(error.code)) event.backendCode = error.code;
          else if (/^(No API key found in request|Invalid authentication credentials|Unauthorized)$/.test(error.message ?? '')) event.gateway = error.message;
        } catch { event.unparsedError = true; }
        event.userBearer = (req.headers.authorization ?? '').split('.').length === 3;
        event.hasApiKey = Boolean(req.headers.apikey);
      }
      const responseHeaders = Object.fromEntries(upstream.headers);
      for (const key of ['connection', 'transfer-encoding', 'content-encoding', 'content-length']) delete responseHeaders[key];
      event.clientStatus = upstream.status; record(); res.writeHead(upstream.status, responseHeaders); res.end(bytes);
    } catch (error) {
      failed ??= error;
      writeFileSync(`${output}/proxy-error.log`, `${error.message}\n`);
      if (!res.headersSent) res.writeHead(502);
      res.end('native handle-resume proxy failed');
    }
  });
  record();
  return {
    origin: 'http://127.0.0.1:8094',
    start: () => new Promise((ok, fail) => { proxy.once('error', fail); proxy.listen(8094, '127.0.0.1', ok); }),
    async run({ runFlow, sql, otp }) {
      const handle = () => sql(`select coalesce(handle,'NULL') from public.users where id='${fixtures.viewer}';`);
      const viewerPosts = () => sql(`select count(*) from public.posts where user_id='${fixtures.viewer}';`);
      await runFlow('handle-resume-leave', { OTP: otp }); healthy();
      assert.ok(fixtures.viewer, 'real OTP verified an account');
      assert.equal(counts.verifies, 1); assert.equal(counts.sends, 1); assert.equal(counts.claims, 0);
      assert.equal(handle(), 'NULL', 'left onboarding without a handle');

      phase = 'compose'; record();
      const readsBeforeCompose = counts.handleReads;
      await runFlow('handle-resume-compose'); healthy();
      assert.ok(counts.handleReads > readsBeforeCompose, 'compose checked the handle');
      assert.equal(counts.storageWrites, 0, 'nothing uploaded before a handle exists');
      assert.equal(counts.createPost, 0, 'no post RPC before a handle exists');
      assert.equal(viewerPosts(), '0'); assert.equal(handle(), 'NULL');

      phase = 'log-error'; armed = true; record();
      await runFlow('handle-resume-log-error'); healthy();
      assert.equal(counts.injected, 1, 'exactly one injected cold profile failure');
      assert.equal(armed, false);

      phase = 'claim'; record();
      await runFlow('handle-resume-claim'); healthy();
      assert.equal(handle(), fixtures.handle); assert.equal(counts.claims, 1);
      assert.equal(counts.verifies, 1, 'no code replay'); assert.equal(counts.sends, 1, 'no new code');
      assert.equal(counts.storageWrites, 0); assert.equal(counts.createPost, 0); assert.equal(viewerPosts(), '0');

      phase = 'sign-out'; record();
      await runFlow('post-recovery-sign-out'); healthy();
      fixtures.handleResume.verified = true; record();
      writeFileSync(`${output}/state-checks.log`, `PASS: one real Mailpit code/verification; left at the handle step with handle NULL; cold compose checked the handle and opened the resume sheet with zero Storage writes/create_post calls, draft kept after closing; cold /you showed one injected REST 500 as a profile error (not a missing handle) and an explicit retry found the NULL handle; resume claimed exactly one handle without a code; no posts; actual sign-out. Counts: ${JSON.stringify(counts)}\n`);
    },
    async close() { proxy.closeAllConnections(); await new Promise((ok) => proxy.close(ok)); },
  };
}
