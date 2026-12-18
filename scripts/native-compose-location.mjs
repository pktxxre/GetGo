// Native UI supplies the optional location; SQL only verifies exact owned fixtures/history.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

export async function runNativeComposeLocation({ runFlow, sql, viewer, udid, output, fixtures,
  uploads, requests, deletions, record, verifyPost, arm, assertHealthy }) {
  const sim = (...args) => execFileSync('xcrun', ['simctl', ...args], { stdio: 'pipe', timeout: 20_000 });
  const sourceHistory = () => sql(`select jsonb_build_object(
    'posts',(select jsonb_agg(to_jsonb(p) order by p.id) from public.posts p where user_id='${fixtures.author}'),
    'photos',(select jsonb_agg(to_jsonb(ph) order by ph.id) from public.post_photos ph join public.posts p on p.id=ph.post_id where p.user_id='${fixtures.author}'),
    'templates',(select jsonb_agg(to_jsonb(t) order by t.id) from public.quest_templates t where id in (${fixtures.quests.map((q) => `'${q.template}'`).join(',')})),
    'xp',(select jsonb_agg(to_jsonb(x) order by x.id) from public.xp_ledger x where user_id='${fixtures.author}'),
    'saves',(select jsonb_agg(to_jsonb(s) order by s.id) from public.saves s where user_id='${viewer}'));`);
  const originalHistory = sourceHistory();
  const retained = [];
  for (const mode of ['denied', 'granted', 'cleared']) {
    const current = arm(`location-${mode}`);
    const title = `native location ${fixtures.tag} ${mode}`;
    const caption = `optional coordinates ${fixtures.tag} ${mode}`;
    if (mode !== 'cleared') {
      sim('terminate', udid, 'host.exp.Exponent');
      // Permission only, on the explicitly selected test host. Never reset app/keychain data.
      sim('privacy', udid, 'reset', 'location', 'host.exp.Exponent');
    }
    sim('location', udid, 'set', '51.5,-0.07');
    await runFlow(`compose-location-${mode}`, { CASE: mode, TITLE: title, CAPTION: caption });
    assertHealthy();
    assert.equal(current.attempts, 1, 'one explicit post per case');
    const request = current.request;
    assert.ok(request); assert.equal(request.p_template_id, null);
    assert.equal(request.p_title, title); assert.equal(request.p_caption, caption);
    assert.equal(request.p_visibility, 'private');
    if (mode === 'granted') {
      assert.ok(Math.abs(request.p_lat - 51.5) < 0.00001);
      assert.ok(Math.abs(request.p_lon + 0.07) < 0.00001);
      assert.ok(request.p_neighbourhood === null || (typeof request.p_neighbourhood === 'string' &&
        request.p_neighbourhood.trim().length > 0 && request.p_neighbourhood.length <= 60));
    } else assert.deepEqual([request.p_lat, request.p_lon, request.p_neighbourhood], [null, null, null]);
    const location = JSON.parse(sql(`select jsonb_build_object(
      'lat',extensions.st_y(geog::extensions.geometry),'lon',extensions.st_x(geog::extensions.geometry),
      'neighbourhood',neighbourhood) from public.posts where id='${request.p_post_id}' and user_id='${viewer}';`));
    assert.deepEqual(location, { lat: request.p_lat, lon: request.p_lon, neighbourhood: request.p_neighbourhood });
    current.location = location;
    current.photo = await verifyPost({ sql, viewer, request, title, caption });
    assert.equal(uploads.filter((upload) => upload.case === current.mode).length, 1);
    assert.equal(deletions.length, 0, 'posting must not remove any photo');
    assert.equal(sourceHistory(), originalHistory, 'source posts/photos/templates/ordinals/XP and bookmarks stay identical');
    retained.push(request.p_post_id);
    assert.equal(sql(`select count(*) from public.posts where user_id='${viewer}';`), String(retained.length));
    assert.equal(sql(`select sum(delta) from public.xp_ledger where user_id='${viewer}';`), String(50 * retained.length));
    current.verified = true; record();
  }
  assert.equal(requests.length, 3); assert.equal(uploads.length, 3);
  assert.equal(sql(`select count(*) from public.post_photos where post_id in (${retained.map((id) => `'${id}'`).join(',')});`), '3');
  writeFileSync(`${output}/location-checks.log`, 'PASS: real system denial permits posting without location; real grant stores exact simulated coordinates with actual optional geocoder label; clearing capture stores no location/label; three private posts/photos and 150 XP, one real upload/RPC each; downloaded JPEG hashes match; no app Storage DELETE; source history unchanged.\n');
}
