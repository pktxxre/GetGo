// Native QA only. The app uses its ordinary HTTP client, picker, encoder and AsyncStorage.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { runNativeUploadRecovery } from './native-upload-recovery.mjs';
import { runNativePostRemoval } from './native-post-removal.mjs';
import { runNativeComposeLocation } from './native-compose-location.mjs';

export function createNativePostRecovery({ backend, anonKey, output, fixtures, saveManifest, uploadOnly = false, removalOnly = false, locationOnly = false }) {
  assert.ok([uploadOnly, removalOnly, locationOnly].filter(Boolean).length <= 1);
  assert.equal(backend.protocol, 'http:');
  assert.ok(['127.0.0.1', 'localhost'].includes(backend.hostname));
  assert.equal(backend.port, '54321');
  const origin = 'http://127.0.0.1:8093';
  let token;
  let active;
  let failed;
  let verifySql;
  let locationDevice;
  const cases = [];
  const uploads = [];
  const requests = [];
  const deletions = [];
  const infos = [];
  const network = [];
  const removals = [];
  const record = () => {
    fixtures.recovery = { origin, coverage: locationOnly ? 'location' : removalOnly ? 'removal' : uploadOnly ? 'uploads' : 'posts', cases, uploads, requests, deletions, infos, network, removals };
    saveManifest(); // Exact requests/paths only. Never persist JWTs or auth responses.
  };
  const proxy = createServer(async (req, res) => {
    let event;
    try {
      const target = new URL(req.url, backend.origin);
      if (target.origin !== backend.origin) { res.writeHead(400).end(); return; }
      if (network.length >= 1000) throw new Error('Native QA HTTP trace exceeded its bound.');
      event = { method: req.method, path: target.pathname };
      network.push(event); record();
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 2_000_000) throw new Error('Native QA request exceeded its bound.');
        chunks.push(chunk);
      }
      const body = Buffer.concat(chunks);
      if (req.method === 'POST' && target.pathname === '/auth/v1/otp') {
        assert.equal(JSON.parse(body.toString()).email, fixtures.email, 'native typing must preserve the exact fixture email before signup');
      }
      event.bodyBytes = body.length;
      if (target.pathname.startsWith('/rest/v1/') && req.headers.authorization) {
        const bearer = req.headers.authorization.replace(/^Bearer /i, '');
        if (token) event.matchesLatestSession = bearer === token;
        try {
          const expires = JSON.parse(Buffer.from(bearer.split('.')[1], 'base64url').toString()).exp;
          if (Number.isFinite(expires)) event.remainingLifetimeSeconds = Math.floor(expires - Date.now() / 1000);
        } catch { /* record no token or JWT payload */ }
      }
      event.requestHeaders = Object.fromEntries(['accept', 'content-type', 'content-length', 'content-encoding', 'transfer-encoding']
        .filter((name) => req.headers[name] !== undefined).map((name) => [name, req.headers[name]]));
      record();
      const commit = req.method === 'POST' && target.pathname === '/rest/v1/rpc/create_post';
      const removing = req.method === 'POST' && target.pathname === '/rest/v1/rpc/delete_post';
      if (removing) {
        assert.ok(removalOnly && active?.request, 'removal must follow this case’s real post');
        const request = JSON.parse(body.toString());
        assert.deepEqual(request, { p_post_id: active.request.p_post_id });
        active.removalAttempts++;
        removals.push({ case: active.mode, request }); record();
      }
      if (commit) {
        if (!active) throw new Error('Unexpected unarmed post request.');
        const request = JSON.parse(body.toString());
        assert.match(request.p_post_id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
        assert.deepEqual(request.p_photo_paths, [`${fixtures.viewer}/${request.p_post_id}/0.jpg`]);
        if (active.request) assert.deepEqual(request, active.request, 'replay must preserve every RPC argument');
        else active.request = request;
        active.attempts++;
        requests.push({ case: active.mode, request });
        record();
      }
      const uploading = req.method === 'POST' && target.pathname.startsWith('/storage/v1/object/photos/');
      const upload = uploading ? { case: active?.mode, path: decodeURIComponent(target.pathname.slice('/storage/v1/object/photos/'.length)),
        bytes: body.length, type: req.headers['content-type'], sha256: createHash('sha256').update(body).digest('hex') } : null;
      if (upload) {
        assert.match(upload.path, new RegExp(`^${fixtures.viewer}/[0-9a-f-]{36}/0[.]jpg$`));
        uploads.push(upload);
        record();
      }
      const unavailable = () => {
        // A deterministic HTTP outage avoids NSURLSession transparently retrying a broken
        // socket. No successful payload is fabricated; any real success is withheld.
        event.clientStatus = 503; record();
        res.writeHead(503, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ message: 'local native QA: post response unavailable' }));
      };
      if (commit && active.fault && active.mode === 'before') { unavailable(); return; }
      if (removing && active.fault && active.mode.endsWith('-before')) {
        active.fault = false; active.timestampAtLostAck = verifySql(`select deleted_at from public.posts where id='${active.request.p_post_id}';`) || null;
        unavailable(); return;
      }
      const prefixes = req.method === 'DELETE' && target.pathname === '/storage/v1/object/photos' ? JSON.parse(body.toString()).prefixes : null;
      if (prefixes !== null) assert.ok(Array.isArray(prefixes) && prefixes.every((path) => typeof path === 'string' && path.startsWith(`${fixtures.viewer}/`)));
      const headers = { ...req.headers };
      for (const key of ['host', 'connection', 'content-length', 'accept-encoding', 'keep-alive', 'proxy-authenticate',
        'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade']) delete headers[key];
      if (['GET', 'HEAD'].includes(req.method)) {
        delete headers['content-type']; delete headers['content-encoding']; headers['content-length'] = '0';
      }
      const upstream = await fetch(target, { method: req.method, headers,
        body: ['GET', 'HEAD'].includes(req.method) ? undefined : body,
        redirect: 'manual', signal: AbortSignal.timeout(30_000) });
      event.upstreamStatus = upstream.status; record();
      const bytes = Buffer.from(await upstream.arrayBuffer());
      if (!upstream.ok && target.pathname.startsWith('/rest/v1/')) {
        // A safe error code helps distinguish backend/auth failures without retaining
        // response bodies, credentials, or arbitrary server error text.
        try {
          const error = JSON.parse(bytes.toString());
          const code = error.code;
          if (typeof code === 'string' && /^[A-Z0-9_]{1,32}$/.test(code)) event.backendCode = code;
          if (code === 'PGRST303' && /expired/i.test(error.message ?? '')) event.backendReason = 'jwt_expired';
          if (code === 'PGRST303' && /not yet valid/i.test(error.message ?? '')) event.backendReason = 'jwt_not_yet_valid';
        } catch { /* non-JSON backend error */ }
        record();
      }
      if (upload) {
        upload.status = upstream.status;
        if (!upstream.ok) { const error = JSON.parse(bytes.toString()); upload.storageStatus = Number(error.statusCode); upload.error = error.error; }
        record();
      }
      if (prefixes !== null) {
        deletions.push({ case: active?.mode, prefixes, status: upstream.status }); record();
      }
      if (req.method === 'GET' && target.pathname.startsWith('/storage/v1/object/info/photos/')) {
        infos.push({ case: active?.mode, path: decodeURIComponent(target.pathname.slice('/storage/v1/object/info/photos/'.length)), status: upstream.status }); record();
      }
      if (target.pathname === '/auth/v1/token' || target.pathname === '/auth/v1/verify') {
        if (upstream.ok) token = JSON.parse(bytes.toString()).access_token ?? token;
      }
      if (removing && active.fault && active.mode.endsWith('-after')) {
        assert.equal(upstream.status, 200, 'withhold only a real successful removal');
        active.fault = false; active.timestampAtLostAck = verifySql(`select deleted_at from public.posts where id='${active.request.p_post_id}';`) || null;
        unavailable(); return;
      }
      if ((commit && active.fault && active.mode === 'after') || (upload && active?.fault && active.mode.startsWith('upload-'))) {
        assert.equal(upstream.status, 200, 'withheld reply must follow an actual successful write');
        if (upload) {
          active.attemptsAtLostAck = active.attempts;
          active.postsAtLostAck = Number(verifySql(`select count(*) from public.posts where user_id='${fixtures.viewer}';`));
          active.objectsAtLostAck = Number(verifySql(`select count(*) from storage.objects where bucket_id='photos' and name='${upload.path}';`));
          active.fault = false; // Only the first acknowledgement is lost; the UI still must explicitly retry.
        }
        active.withheldStatus = upstream.status; record(); unavailable(); return;
      }
      const responseHeaders = Object.fromEntries(upstream.headers);
      for (const key of ['connection', 'transfer-encoding', 'content-encoding', 'content-length']) delete responseHeaders[key];
      event.clientStatus = upstream.status; record();
      res.writeHead(upstream.status, responseHeaders); res.end(bytes);
    } catch (error) {
      failed ??= error;
      if (event) { event.error = error.message; record(); }
      writeFileSync(`${output}/proxy-error.log`, `${error.message}\n`);
      if (!res.headersSent) res.writeHead(502);
      res.end('native QA proxy failed');
    }
  });
  const verifyPost = async ({ sql, viewer, request, title, caption, visibility = 'private' }) => {
    const id = request.p_post_id;
    // Redo XP is keyed by author + template, not post ID: later completions must not
    // farm another award, including after soft deletion. Fresh posts use their source ID.
    const award = `user_id=p.user_id and kind='post' and
      ((p.template_id is null and source_id=p.id) or (p.template_id is not null and template_id=p.template_id and source_id is null))`;
    const stored = JSON.parse(sql(`select jsonb_build_object('id',p.id,'title',p.title,'caption',p.caption,
      'visibility',p.visibility,'photos',(select count(*) from public.post_photos where post_id=p.id),
      'xp',(select sum(delta) from public.xp_ledger where ${award}),
      'awards',(select count(*) from public.xp_ledger where ${award}))
      from public.posts p where p.id='${id}' and p.user_id='${viewer}';`));
    assert.deepEqual(stored, { id, title, caption, visibility, photos: 1, xp: 50, awards: 1 });
    const photo = JSON.parse(sql(`select jsonb_build_object('path',ph.storage_path,'width',ph.width,'height',ph.height,
      'bytes',(o.metadata->>'size')::int,'type',o.metadata->>'mimetype')
      from public.post_photos ph join storage.objects o on o.bucket_id='photos' and o.name=ph.storage_path where ph.post_id='${id}';`));
    assert.equal(photo.path, request.p_photo_paths[0]);
    assert.deepEqual([photo.width], request.p_photo_widths);
    assert.deepEqual([photo.height], request.p_photo_heights);
    assert.ok(photo.bytes > 0 && photo.bytes < 500_000);
    assert.ok(photo.width > 0 && photo.height > 0 && Math.max(photo.width, photo.height) <= 1600);
    assert.equal(photo.type, 'image/jpeg');
    const image = await fetch(`${backend.origin}/storage/v1/object/public/photos/${photo.path}`);
    assert.ok(image.ok); const bytes = Buffer.from(await image.arrayBuffer());
    assert.equal(bytes.length, photo.bytes); assert.equal(bytes.subarray(0, 2).toString('hex'), 'ffd8');
    assert.equal(createHash('sha256').update(bytes).digest('hex'), uploads.find((u) => u.path === photo.path && u.status === 200)?.sha256);
    return photo;
  };
  return {
    origin,
    start: () => new Promise((ok, fail) => { proxy.once('error', fail); proxy.listen(8093, '127.0.0.1', ok); }),
    async run({ runFlow, sql, viewer, udid }) {
      verifySql = sql;
      if (!existsSync('.context/native-qa/large-landscape.png')) {
        execFileSync('xcrun', ['swift', 'scripts/make-native-media.swift'], { stdio: 'pipe', timeout: 120_000 });
      }
      const media = `${output}/recovery-photo-${fixtures.tag}.png`;
      copyFileSync('.context/native-qa/large-landscape.png', media);
      execFileSync('xcrun', ['simctl', 'addmedia', udid, media], { stdio: 'pipe' });
      const postCount = () => sql(`select count(*) from public.posts where user_id='${viewer}';`);
      if (locationOnly) {
        locationDevice = udid;
        await runNativeComposeLocation({ runFlow, sql, viewer, udid, output, fixtures, uploads, requests, deletions, record, verifyPost,
          arm: (mode) => { active = { mode, fault: false, attempts: 0, request: null }; cases.push(active); record(); return active; },
          assertHealthy: () => { if (failed) throw failed; } });
        await this.cleanup({ sql, viewer });
        await runFlow('post-recovery-sign-out');
        writeFileSync(`${output}/state-checks.log`, 'PASS: actual native picker/encoder and Core Location; real foreground denial permits a location-free private post; real grant preserves captured coordinates and actual optional geocoder label; clearing a captured location posts no coordinates/label; three uploads/posts/photos/50-XP awards with no app Storage DELETE; source history unchanged; sign-out.\n');
        return;
      }
      if (removalOnly) {
        await runNativePostRemoval({ runFlow, sql, viewer, output, fixtures, uploads, requests, removals, deletions, record, verifyPost,
          arm: (mode) => { active = { mode, fault: true, attempts: 0, removalAttempts: 0, request: null }; cases.push(active); record(); return active; },
          assertHealthy: () => { if (failed) throw failed; } });
        await this.cleanup({ sql, viewer });
        await runFlow('post-recovery-sign-out');
        await runFlow('removal-anonymous', { FIRST_POST: cases[0].request.p_post_id, SECOND_POST: cases[1].request.p_post_id, SOURCE_POST: fixtures.quests[0].id });
        writeFileSync(`${output}/state-checks.log`, 'PASS: real native redo posts/picker/encoder; public-after/private-before removal outages; cancel without RPC; exact-ID retry; stable tombstones; preserved ordinals/XP/bookmark/photos and public photo bytes; empty refreshed log; owner/anonymous cold links; no foreign removal controls; sign-out.\n');
        return;
      }
      if (uploadOnly) {
        await runNativeUploadRecovery({ runFlow, sql, viewer, output, fixtures, uploads, requests, deletions, infos, record, verifyPost,
          arm: (mode) => { active = { mode, fault: true, attempts: 0, request: null }; cases.push(active); record(); return active; },
          assertHealthy: () => { if (failed) throw failed; } });
        await this.cleanup({ sql, viewer });
        await runFlow('post-recovery-sign-out');
        return;
      }
      for (const mode of ['before', 'after']) {
        active = { mode, fault: true, attempts: 0, request: null };
        cases.push(active); record();
        const title = `native recovery ${fixtures.tag} ${mode}`;
        const caption = `kept private ${fixtures.tag} ${mode}`;
        const variables = { CASE: mode, TITLE: title, CAPTION: caption, ERROR_COPY: 'your post may have gone through.*' };
        await runFlow('post-recovery-submit', variables);
        if (failed) throw failed;
        assert.ok(active.request, 'the real UI must reach the proxy');
        assert.equal(active.attempts, 1, 'no automatic post retry');
        assert.equal(active.request.p_title, title);
        assert.equal(active.request.p_caption, caption);
        assert.equal(active.request.p_visibility, 'private');
        assert.equal(postCount(), mode === 'before' ? '0' : '2', 'the outage occurred on the intended side of commit');
        const uploadsBeforeRestart = uploads.length;
        assert.equal(uploadsBeforeRestart, mode === 'before' ? 1 : 2);
        const id = active.request.p_post_id;
        assert.equal(sql(`select count(*) from storage.objects where bucket_id='photos' and name='${viewer}/${id}/0.jpg';`), '1');
        active.fault = false; record();
        await runFlow('post-recovery-check', variables);
        if (failed) throw failed;
        assert.equal(active.attempts, 2, 'one original attempt plus one explicit check');
        assert.equal(uploads.length, uploadsBeforeRestart, 'recovery must not re-encode/re-upload');
        active.photo = await verifyPost({ sql, viewer, request: active.request, title, caption });
        active.verified = true; record();
      }
      assert.equal(postCount(), '2');
      assert.equal(sql(`select sum(delta) from public.xp_ledger where user_id='${viewer}';`), '100');
      await this.cleanup({ sql, viewer });
      await runFlow('post-recovery-sign-out');
      writeFileSync(`${output}/state-checks.log`, 'PASS: native picker/encoder; before/after commit HTTP outages; real process restart; exact RPC replay; one upload/photo/post/50-XP award per intent; private text preserved; reminders cleared; sign-out.\n');
    },
    async cleanup({ sql, viewer }) {
      const paths = JSON.parse(sql(`select coalesce(json_agg(name),'[]') from storage.objects
        where bucket_id='photos' and (storage.foldername(name))[1]='${viewer}';`));
      if (!paths.length) return;
      assert.ok(token, 'retain the test account token in memory until Storage cleanup');
      assert.ok(paths.every((path) => path.startsWith(`${viewer}/`)));
      const response = await fetch(`${backend.origin}/storage/v1/object/photos`, { method: 'DELETE',
        headers: { apikey: anonKey, Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ prefixes: paths }), signal: AbortSignal.timeout(15_000) });
      assert.ok(response.ok, 'delete uploaded bytes through the real Storage API before account teardown');
      assert.equal(sql(`select count(*) from storage.objects where bucket_id='photos' and (storage.foldername(name))[1]='${viewer}';`), '0');
    },
    async close() {
      try {
        if (locationDevice) {
          execFileSync('xcrun', ['simctl', 'location', locationDevice, 'clear'], { stdio: 'pipe' });
          execFileSync('xcrun', ['simctl', 'privacy', locationDevice, 'reset', 'location', 'host.exp.Exponent'], { stdio: 'pipe' });
        }
      } finally { proxy.closeAllConnections(); await new Promise((ok) => proxy.close(ok)); }
    },
  };
}
