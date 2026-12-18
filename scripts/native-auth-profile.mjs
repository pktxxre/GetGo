// Local-only native QA. Real OTP/session/profile actions; only selected reads lose transport.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { writeFileSync } from 'node:fs';

export function createNativeAuthProfile({ backend, output, fixtures, saveManifest }) {
  assert.equal(backend.protocol, 'http:');
  assert.ok(['127.0.0.1', 'localhost'].includes(backend.hostname));
  assert.equal(backend.port, '54321');
  const cases = [{ mode: 'new', fault: true, verifies: 0, sends: 0, claims: 0 }];
  const events = [];
  let active = cases[0];
  let latestToken;
  let failed;
  fixtures.authProfile = { cases, events };
  const record = () => saveManifest();
  const healthy = () => { if (failed) throw failed; };
  const proxy = createServer(async (req, res) => {
    try {
      const target = new URL(req.url, backend.origin);
      assert.equal(target.origin, backend.origin);
      assert.ok(events.length < 600, 'bounded auth-profile trace');
      const event = { case: active.mode, method: req.method, path: target.pathname };
      events.push(event);
      if (target.pathname.startsWith('/rest/v1/') && req.headers.authorization) {
        const bearer = req.headers.authorization.replace(/^Bearer /i, '');
        if (latestToken) event.matchesLatestSession = bearer === latestToken;
        try {
          const expires = JSON.parse(Buffer.from(bearer.split('.')[1], 'base64url')).exp;
          if (Number.isFinite(expires)) event.remainingLifetimeSeconds = Math.floor(expires - Date.now() / 1000);
        } catch { /* never persist JWTs or payloads */ }
      }
      const chunks = []; let size = 0;
      for await (const chunk of req) { size += chunk.length; assert.ok(size <= 500_000); chunks.push(chunk); }
      const body = Buffer.concat(chunks);
      const otp = req.method === 'POST' && target.pathname === '/auth/v1/otp';
      const verifying = req.method === 'POST' && target.pathname === '/auth/v1/verify';
      if (otp || verifying) assert.equal(JSON.parse(body).email, fixtures.email);
      if (otp) active.sends++;
      if (verifying) active.verifies++;
      if (target.pathname === '/rest/v1/users' && req.method === 'PATCH') {
        assert.equal(target.searchParams.get('id'), `eq.${fixtures.viewer}`);
        assert.deepEqual(JSON.parse(body), { handle: fixtures.handle });
        active.claims++;
      }
      const handleRead = req.method === 'GET' && target.pathname === '/rest/v1/users' &&
        target.searchParams.get('select') === 'handle' && target.searchParams.get('id') === `eq.${fixtures.viewer}`;
      const authRead = req.method === 'GET' && target.pathname === '/auth/v1/user';
      if (active.fault && active.verifiedId && (active.mode === 'new' ? handleRead : authRead)) {
        event.injected = active.mode === 'new' ? 'profile_401' : 'auth_user_503';
        event.clientStatus = active.mode === 'new' ? 401 : 503; record();
        res.writeHead(event.clientStatus, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ code: 'LOCAL_QA_PROFILE', message: 'local native QA: profile unavailable' })); return;
      }
      const headers = { ...req.headers };
      for (const key of ['host', 'connection', 'content-length', 'accept-encoding', 'keep-alive', 'proxy-authenticate',
        'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade']) delete headers[key];
      if (['GET', 'HEAD'].includes(req.method)) { delete headers['content-type']; headers['content-length'] = '0'; }
      const upstream = await fetch(target, { method: req.method, headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body,
        redirect: 'manual', signal: AbortSignal.timeout(30_000) });
      const bytes = Buffer.from(await upstream.arrayBuffer());
      event.upstreamStatus = upstream.status;
      if (verifying && upstream.ok) {
        const verified = JSON.parse(bytes);
        assert.match(verified.user.id, /^[0-9a-f-]{36}$/i);
        if (fixtures.viewer) assert.equal(verified.user.id, fixtures.viewer);
        fixtures.viewer = verified.user.id; active.verifiedId = verified.user.id;
        latestToken = verified.access_token;
      }
      if (!upstream.ok && target.pathname.startsWith('/rest/v1/')) {
        try {
          const error = JSON.parse(bytes);
          if (typeof error.code === 'string' && /^[A-Z0-9_]{1,32}$/.test(error.code)) event.backendCode = error.code;
          if (error.code === 'PGRST303' && /expired/i.test(error.message ?? '')) event.backendReason = 'jwt_expired';
          if (error.code === 'PGRST303' && /not yet valid/i.test(error.message ?? '')) event.backendReason = 'jwt_not_yet_valid';
        } catch { /* no arbitrary backend text */ }
      }
      const responseHeaders = Object.fromEntries(upstream.headers);
      for (const key of ['connection', 'transfer-encoding', 'content-encoding', 'content-length']) delete responseHeaders[key];
      event.clientStatus = upstream.status; record(); res.writeHead(upstream.status, responseHeaders); res.end(bytes);
    } catch (error) {
      failed ??= error;
      writeFileSync(`${output}/proxy-error.log`, `${error.message}\n`);
      if (!res.headersSent) res.writeHead(502);
      res.end('native auth-profile proxy failed');
    }
  });
  record();
  return {
    origin: 'http://127.0.0.1:8093',
    start: () => new Promise((ok, fail) => { proxy.once('error', fail); proxy.listen(8093, '127.0.0.1', ok); }),
    async run({ runFlow, sql, otp, readOtp }) {
      const history = () => sql(`select jsonb_build_object(
        'posts',(select jsonb_agg(to_jsonb(p) order by p.id) from public.posts p where user_id='${fixtures.author}'),
        'photos',(select jsonb_agg(to_jsonb(ph) order by ph.id) from public.post_photos ph join public.posts p on p.id=ph.post_id where p.user_id='${fixtures.author}'),
        'templates',(select jsonb_agg(to_jsonb(t) order by t.id) from public.quest_templates t where id in (${fixtures.quests.map((q) => `'${q.template}'`).join(',')})),
        'xp',(select jsonb_agg(to_jsonb(x) order by x.id) from public.xp_ledger x where user_id='${fixtures.author}'));`);
      const original = history();
      for (const mode of ['new', 'returning']) {
        if (mode === 'returning') {
          active = { mode, fault: true, verifies: 0, sends: 0, claims: 0 }; cases.push(active); record();
          await runFlow('log-request-code', { CASE: 'returning' }); otp = await readOtp();
        }
        await runFlow('auth-profile-verify', { CASE: mode, OTP: otp }); healthy();
        assert.ok(active.verifiedId); assert.equal(active.verifies, 1); assert.equal(active.sends, 1); assert.equal(active.claims, 0);
        assert.ok(events.some((event) => event.case === mode && event.injected));
        const handle = () => sql(`select coalesce(handle,'NULL') from public.users where id='${fixtures.viewer}';`);
        assert.equal(handle(), mode === 'new' ? 'NULL' : fixtures.handle);
        active.fault = false; record();
        await runFlow(mode === 'new' ? 'auth-profile-claim' : 'auth-profile-returning', { CASE: mode }); healthy();
        assert.equal(handle(), fixtures.handle); assert.equal(active.verifies, 1); assert.equal(active.sends, 1);
        assert.equal(active.claims, mode === 'new' ? 1 : 0);
        assert.equal(history(), original);
        assert.equal(sql(`select count(*) from public.posts where user_id='${fixtures.viewer}';`), '0');
        assert.equal(sql(`select count(*) from public.saves where user_id='${fixtures.viewer}';`), '0');
        active.verified = true; record();
      }
      await runFlow('post-recovery-sign-out'); healthy();
      assert.equal(history(), original);
      fixtures.authProfile.verified = true; record();
      writeFileSync(`${output}/state-checks.log`, 'PASS: two real Mailpit codes/OTP verifications for the same account; first-time profile REST 401 and returning auth-user 503 remain profile errors, not bad codes/null handles; explicit profile-only retries; one initial handle claim and no returning claim; original log intent opens; source history unchanged and no posts/saves created; actual sign-out.\n');
    },
    async close() { proxy.closeAllConnections(); await new Promise((ok) => proxy.close(ok)); },
  };
}
