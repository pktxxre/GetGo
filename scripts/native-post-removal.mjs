import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';

/** Mutations go through the native UI. SQL only seeds the owned bookmark and verifies state. */
export async function runNativePostRemoval({ runFlow, sql, viewer, output, fixtures, uploads, requests, removals, deletions,
  record, verifyPost, arm, assertHealthy }) {
  const source = fixtures.quests[0];
  await runFlow('removal-foreign', { SOURCE_POST: source.id });
  sql(`insert into public.saves(id,user_id,template_id) values ('${fixtures.bookmarks[0].id}','${viewer}','${source.template}');`);
  const history = (postId) => sql(`select jsonb_build_object(
    'posts',(select jsonb_agg(case when p.id='${postId}' then to_jsonb(p)-'deleted_at' else to_jsonb(p) end order by p.id) from public.posts p where user_id in ('${viewer}','${fixtures.author}')),
    'photos',(select jsonb_agg(to_jsonb(ph) order by ph.id) from public.post_photos ph join public.posts p on p.id=ph.post_id where p.user_id in ('${viewer}','${fixtures.author}')),
    'templates',(select jsonb_agg(to_jsonb(t) order by t.id) from public.quest_templates t where id='${source.template}'),
    'saves',(select jsonb_agg(to_jsonb(s) order by s.id) from public.saves s where user_id='${viewer}'),
    'ratings',(select jsonb_agg(to_jsonb(r) order by r.post_id,r.rater_id) from public.ratings r where post_id in (select id from public.posts where template_id='${source.template}')),
    'xp',(select jsonb_agg(to_jsonb(x) order by x.id) from public.xp_ledger x where user_id in ('${viewer}','${fixtures.author}')));`);
  let ordinal = 2;
  const tombstones = [];
  for (const [visibility, outcome] of [['public', 'after'], ['private', 'before']]) {
    const mode = `remove-${visibility}-${outcome}`;
    const current = arm(mode);
    const caption = `native removal ${fixtures.tag} ${visibility}`;
    const variables = { CASE: mode, CAPTION: caption, VISIBILITY: visibility.toUpperCase(),
      COMPOSE_URL: `/--/compose?templateId=${source.template}&questTitle=${encodeURIComponent(`native quest ${fixtures.tag} 0`)}` };
    await runFlow('removal-create', variables);
    assertHealthy();
    assert.equal(current.attempts, 1); assert.equal(current.removalAttempts, 0);
    const request = current.request;
    assert.equal(request.p_template_id, source.template);
    assert.equal(request.p_visibility, visibility); assert.equal(request.p_caption, caption);
    current.photo = await verifyPost({ sql, viewer, request, title: null, caption, visibility });
    if (visibility === 'public') sql(`insert into public.ratings(post_id,rater_id,value) values ('${request.p_post_id}','${fixtures.author}','awesome');`);
    assert.equal(sql(`select completion_ordinal from public.posts where id='${request.p_post_id}';`), String(ordinal));
    const original = history(request.p_post_id);
    const timestamp = () => sql(`select deleted_at from public.posts where id='${request.p_post_id}';`) || null;
    assert.equal(timestamp(), null); assert.equal(history(request.p_post_id), original);
    // Keep the live confirmation and retry in one native driver lifetime. Starting another
    // XCTest driver at an active dialog can swallow its first tap without invoking the app.
    await runFlow('removal-scenario', { ...variables, POST_ID: request.p_post_id });
    assertHealthy(); assert.equal(current.removalAttempts, 2, 'cancel sends no RPC; one explicit attempt and retry');
    if (outcome === 'after') assert.ok(current.timestampAtLostAck); else assert.equal(current.timestampAtLostAck, null);
    assert.ok(timestamp());
    if (outcome === 'after') assert.equal(timestamp(), current.timestampAtLostAck, 'retry preserves the first removal time');
    assert.equal(history(request.p_post_id), original, 'only this post’s deleted_at may change');
    assert.equal(uploads.filter((u) => u.case === mode).length, 1);
    assert.equal(deletions.length, 0, 'the app must never delete a removed post’s photo');
    await verifyPost({ sql, viewer, request, title: null, caption, visibility }); // Actual downloaded bytes still match.
    current.deletedAt = timestamp(); current.ordinal = ordinal++; current.verified = true; record();
    tombstones.push({ id: request.p_post_id, timestamp: current.deletedAt });
  }
  assert.equal(requests.length, 2); assert.equal(removals.length, 4); assert.equal(uploads.length, 2);
  assert.equal(sql(`select count(*) from public.posts where user_id='${viewer}' and deleted_at is not null;`), '2');
  assert.equal(sql(`select count(*) from public.posts where template_id='${source.template}';`), '3');
  assert.equal(sql(`select completion_ordinal from public.posts where id='${source.id}';`), '1');
  assert.equal(sql(`select sum(delta) from public.xp_ledger where user_id='${viewer}';`), '50');
  assert.equal(sql(`select count(*) from public.xp_ledger where user_id='${viewer}' and kind='post' and template_id='${source.template}';`), '1');
  for (const entry of tombstones) assert.equal(sql(`select deleted_at from public.posts where id='${entry.id}';`), entry.timestamp);
  writeFileSync(`${output}/removal-history-checks.log`, 'PASS: two retained tombstones; ordinals 1/2/3 and all three completions remain; one template-scoped 50-XP award (no delete/repost farming); exact bookmark/date, templates, rating, photos and all other post fields unchanged; zero app Storage DELETEs.\n');
}
