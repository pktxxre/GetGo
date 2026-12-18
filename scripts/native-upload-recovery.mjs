import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';

/** Real native UI actions; privileged SQL is read-only verification, never the tested mutation. */
export async function runNativeUploadRecovery({ runFlow, sql, viewer, output, fixtures, uploads, requests, deletions, infos,
  record, verifyPost, arm, assertHealthy }) {
  const postCount = () => Number(sql(`select count(*) from public.posts where user_id='${viewer}';`));
  const objectCount = (path) => Number(sql(`select count(*) from storage.objects where bucket_id='photos' and name='${path}';`));
  const waitForRemoval = async (path) => {
    const deadline = Date.now() + 10_000;
    const acknowledged = () => deletions.some((d) => d.status === 200 && d.prefixes.length === 1 && d.prefixes[0] === path);
    while (Date.now() < deadline && (objectCount(path) || !acknowledged())) await new Promise((ok) => setTimeout(ok, 200));
    assert.equal(objectCount(path), 0, 'unused upload must disappear after the actual app DELETE');
    assert.ok(acknowledged(), 'app cleanup must target only the abandoned immutable key');
  };
  let completed = 0;
  for (const action of ['retry', 'edit', 'leave']) {
    const mode = `upload-${action}`;
    const current = arm(mode);
    const title = `native upload ${fixtures.tag} ${action}`;
    const caption = `private upload ${fixtures.tag} ${action}`;
    const variables = { CASE: mode, TITLE: title, CAPTION: caption, ERROR_COPY: 'couldn’t post that.*' };
    const submittedTitle = action === 'edit' ? `native upload ${fixtures.tag} edited` : title;
    await runFlow(`post-upload-${action}-scenario`, { ...variables, EDITED_TITLE: submittedTitle });
    assertHealthy();
    const original = uploads.filter((u) => u.case === mode);
    assert.equal(original.length, action === 'edit' ? 2 : 1, 'a confirmed existing upload must be reused without resending');
    const first = original[0];
    assert.match(first.path, new RegExp(`^${viewer}/[0-9a-f-]{36}/0[.]jpg$`));
    assert.equal(first.status, 200, 'the real Storage write succeeded before its reply was withheld');
    assert.equal(first.type, 'image/jpeg'); assert.ok(first.bytes > 0 && first.bytes < 500_000);
    assert.equal(current.objectsAtLostAck, 1);
    assert.equal(current.attemptsAtLostAck, 0, 'no post RPC before an acknowledged upload');
    assert.equal(current.postsAtLostAck, completed);
    current.initialUpload = { ...first }; record();
    if (action === 'leave') {
      await waitForRemoval(first.path);
      assertHealthy();
      assert.equal(current.attempts, 0);
      assert.equal(uploads.filter((u) => u.case === mode).length, 1);
      assert.equal(postCount(), completed);
      current.verified = true; record();
      continue;
    }
    if (action === 'edit') {
      await waitForRemoval(first.path);
      assertHealthy();
    }
    assertHealthy();
    const attempts = uploads.filter((u) => u.case === mode);
    const finalUpload = action === 'retry' ? first : attempts[1];
    if (action === 'retry') {
      assert.equal(attempts.length, 1, 'do not resend bytes after confirming the first upload');
      assert.ok(infos.some((i) => i.case === mode && i.path === first.path && i.status === 200), 'retry must confirm size/type through real Storage info');
      assert.ok(!deletions.some((d) => d.prefixes.includes(first.path)), 'retry must preserve the still-used original object');
    } else {
      assert.equal(attempts.length, 2);
      assert.notEqual(finalUpload.path, first.path, 'editing an upload-only failure starts another intent');
      assert.equal(finalUpload.status, 200); assert.equal(objectCount(first.path), 0);
    }
    assert.equal(current.attempts, 1, 'exactly one post RPC for the acknowledged intent');
    assert.equal(current.request.p_title, submittedTitle);
    assert.equal(current.request.p_caption, caption);
    assert.equal(current.request.p_visibility, 'private');
    assert.deepEqual(current.request.p_photo_paths, [finalUpload.path]);
    current.photo = await verifyPost({ sql, viewer, request: current.request, title: submittedTitle, caption });
    current.verified = true; record();
    completed++;
    assert.equal(postCount(), completed);
  }
  assert.equal(completed, 2); assert.equal(requests.length, 2);
  assert.equal(sql(`select sum(delta) from public.xp_ledger where user_id='${viewer}';`), '100');
  assert.equal(sql(`select count(*) from storage.objects where bucket_id='photos' and (storage.foldername(name))[1]='${viewer}';`), '2');
  writeFileSync(`${output}/state-checks.log`, 'PASS: real native picker/encoder; withheld upload acknowledgements; exact-key metadata reconciliation without resending bytes; edit/new-intent and leave cleanup via exact Storage DELETE; no abandoned post/XP/reminder; two private posts/photos and 100 XP total.\n');
}
