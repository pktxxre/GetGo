import type { Page } from '@playwright/test';
import { test, expect, localSql, quote, photo } from './fixtures';
import { signInThroughSave } from './auth';
import { largePhoto } from './large-photo';
import { writeFileSync } from 'node:fs';

async function compose(page: Page, bytes: Buffer = photo) {
  await page.goto('/compose');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'choose a photo', exact: true }).click();
  await (await chooser).setFiles({ name: 'original.png', mimeType: 'image/png', buffer: bytes });
  await page.getByRole('textbox', { name: 'quest name' }).fill('a post worth keeping');
  await page.getByRole('textbox', { name: 'caption', exact: true }).fill('one photo, one post, even when the response gets lost.');
}
const countPosts = (email: string) => localSql(`select count(*) from public.posts p join auth.users u on u.id=p.user_id where u.email=${quote(email)};`);

test('a >12MB image becomes a bounded JPEG and a lost commit response retries once without duplication', async ({ page, request, scenario }, info) => {
  await signInThroughSave(page, request, scenario);
  const original = largePhoto();
  expect(original.length).toBeGreaterThan(12_000_000);
  const uploads: { key: string; bytes: number; type: string }[] = [];
  page.on('request', (req) => {
    if (req.method() === 'POST' && req.url().includes('/storage/v1/object/photos/')) {
      uploads.push({ key: req.url(), bytes: req.postDataBuffer()?.length ?? 0, type: req.headers()['content-type'] });
    }
  });
  const ids: string[] = [];
  await page.route('**/rest/v1/rpc/create_post', async (route) => {
    ids.push(route.request().postDataJSON().p_post_id);
    if (ids.length === 1) {
      const committed = await route.fetch();
      expect(committed.ok()).toBe(true);
      await route.abort('failed'); // The DB committed, but the client never received the reply.
    } else await route.continue();
  });
  await compose(page, original);
  await page.getByRole('button', { name: 'post it', exact: true }).click();
  await expect(page.getByText('your post may have gone through. try again to check — your draft is kept.')).toBeVisible();
  expect(countPosts(scenario.email)).toBe('1');
  await expect(page.getByRole('textbox', { name: 'quest name' })).not.toBeEditable();
  await expect(page.getByRole('textbox', { name: 'caption', exact: true })).toHaveValue('one photo, one post, even when the response gets lost.');
  await page.screenshot({ path: info.outputPath('kept-draft.png') });
  await page.getByRole('button', { name: 'post it', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/quest/${ids[0]}$`));
  expect(ids).toEqual([ids[0], ids[0]]);
  expect(uploads).toHaveLength(1);
  expect(uploads[0].bytes).toBeGreaterThan(0);
  expect(uploads[0].bytes).toBeLessThan(500_000);
  expect(uploads[0].type).toBe('image/jpeg');
  expect(uploads[0].key).toMatch(/\/0\.jpg$/);
  const persisted = JSON.parse(localSql(`select jsonb_build_object('posts',count(distinct p.id),
    'edge',max(greatest(ph.width,ph.height)), 'xp',(select sum(delta) from public.xp_ledger where user_id=u.id))
    from auth.users u join public.posts p on p.user_id=u.id join public.post_photos ph on ph.post_id=p.id
    where u.email=${quote(scenario.email)} group by u.id;`));
  expect(persisted.posts).toBe(1); expect(persisted.edge).toBeLessThanOrEqual(1600); expect(persisted.xp).toBe(50);
  writeFileSync(info.outputPath('photo-measurements.json'), JSON.stringify({
    inputBytes: original.length, uploadedBytes: uploads[0].bytes,
    storedLongEdge: persisted.edge, posts: persisted.posts, xp: persisted.xp,
    rpcAttempts: ids.length, uploadAttempts: uploads.length,
  }, null, 2));
  await expect(page.locator(`img[src*="${ids[0]}"]`).first()).toBeVisible();
});

test('a lost upload acknowledgement retries the same immutable object and preserves the draft', async ({ page, request, scenario }) => {
  await signInThroughSave(page, request, scenario);
  const keys: string[] = [];
  await page.route('**/storage/v1/object/photos/**', async (route) => {
    if (route.request().method() !== 'POST') { await route.continue(); return; }
    keys.push(new URL(route.request().url()).pathname);
    if (keys.length === 1) {
      expect((await route.fetch()).ok()).toBe(true);
      await route.abort('failed');
    } else await route.continue();
  });
  await compose(page);
  await page.getByRole('button', { name: 'post it', exact: true }).click();
  await expect(page.getByText('couldn’t post that — give it another go.')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'quest name' })).toBeEditable();
  expect(countPosts(scenario.email)).toBe('0');
  await page.getByRole('button', { name: 'post it', exact: true }).click();
  await expect(page).toHaveURL(/\/quest\/[0-9a-f-]{36}$/);
  expect(keys).toHaveLength(1); // The retry confirms the existing immutable object without resending it.
  expect(countPosts(scenario.email)).toBe('1');
});

test('a failed upload that never landed retries the same key after a real missing-object read', async ({ page, request, scenario }) => {
  await signInThroughSave(page, request, scenario);
  const keys: string[] = [];
  const metadataErrors: Promise<{ statusCode: string }>[] = [];
  page.on('response', (res) => {
    if (res.url().includes('/storage/v1/object/info/photos/')) metadataErrors.push(res.json());
  });
  await page.route('**/storage/v1/object/photos/**', async (route) => {
    if (route.request().method() !== 'POST') { await route.continue(); return; }
    keys.push(new URL(route.request().url()).pathname);
    if (keys.length === 1) await route.abort('failed');
    else await route.continue();
  });
  await compose(page);
  await page.getByRole('button', { name: 'post it', exact: true }).click();
  await expect(page.getByText('couldn’t post that — give it another go.')).toBeVisible();
  expect(countPosts(scenario.email)).toBe('0');
  await page.getByRole('button', { name: 'post it', exact: true }).click();
  await expect(page).toHaveURL(/\/quest\/[0-9a-f-]{36}$/);
  expect(keys).toEqual([keys[0], keys[0]]);
  // Storage transports its missing-object statusCode 404 inside an HTTP 400 response.
  expect((await Promise.all(metadataErrors)).map((error) => String(error.statusCode))).toEqual(['404']);
  expect(countPosts(scenario.email)).toBe('1');
});

test('an unreadable upload acknowledgement check retains the draft without resending or posting', async ({ page, request, scenario }) => {
  await signInThroughSave(page, request, scenario);
  let uploads = 0;
  let checks = 0;
  await page.route('**/storage/v1/object/photos/**', async (route) => {
    if (route.request().method() !== 'POST') { await route.continue(); return; }
    uploads++;
    expect((await route.fetch()).ok()).toBe(true);
    await route.abort('failed');
  });
  await page.route('**/storage/v1/object/info/photos/**', async (route) => {
    checks++;
    if (checks === 1) await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ statusCode: '503', message: 'local QA metadata unavailable' }) });
    else await route.continue();
  });
  await compose(page);
  const post = page.getByRole('button', { name: 'post it', exact: true });
  await post.click();
  const error = page.getByText('couldn’t post that — give it another go.');
  await expect(error).toBeVisible();
  await post.click();
  await expect.poll(() => checks).toBe(1);
  await expect(error).toBeVisible();
  await expect(post).toBeEnabled();
  expect(uploads).toBe(1);
  expect(countPosts(scenario.email)).toBe('0');
  await expect(page.getByRole('textbox', { name: 'quest name' })).toHaveValue('a post worth keeping');
  await post.click();
  await expect(page).toHaveURL(/\/quest\/[0-9a-f-]{36}$/);
  expect(checks).toBe(2);
  expect(uploads).toBe(1);
  expect(countPosts(scenario.email)).toBe('1');
});

test('editing an upload-only failure starts a new intent and removes the abandoned, unused photo', async ({ page, request, scenario }) => {
  await signInThroughSave(page, request, scenario);
  const keys: string[] = [];
  await page.route('**/storage/v1/object/photos/**', async (route) => {
    if (route.request().method() !== 'POST') { await route.continue(); return; }
    keys.push(new URL(route.request().url()).pathname.split('/photos/')[1]);
    if (keys.length === 1) { await route.fetch(); await route.abort('failed'); }
    else await route.continue();
  });
  await compose(page);
  await page.getByRole('button', { name: 'post it', exact: true }).click();
  await expect(page.getByText('couldn’t post that — give it another go.')).toBeVisible();
  await page.getByRole('textbox', { name: 'quest name' }).fill('the edited draft');
  await expect.poll(() => localSql(`select count(*) from storage.objects where bucket_id='photos' and name=${quote(keys[0])};`)).toBe('0');
  await page.getByRole('button', { name: 'post it', exact: true }).click();
  await expect(page).toHaveURL(/\/quest\/[0-9a-f-]{36}$/);
  await expect(page.getByText('the edited draft', { exact: true })).toBeVisible();
  expect(keys).toHaveLength(2); expect(keys[1]).not.toBe(keys[0]); expect(countPosts(scenario.email)).toBe('1');
});

test('leaving after a lost commit response never deletes the committed post photo', async ({ page, request, scenario }) => {
  await signInThroughSave(page, request, scenario);
  let postId = '';
  await page.route('**/rest/v1/rpc/create_post', async (route) => {
    postId = route.request().postDataJSON().p_post_id;
    expect((await route.fetch()).ok()).toBe(true);
    await route.abort('failed');
  });
  await compose(page);
  await page.getByRole('button', { name: 'post it', exact: true }).click();
  await expect(page.getByText('your post may have gone through. try again to check — your draft is kept.')).toBeVisible();
  await page.getByRole('button', { name: 'go back', exact: true }).click();
  await page.goto(`/quest/${postId}`);
  await expect(page.getByText('a post worth keeping', { exact: true })).toBeVisible();
  const image = page.locator(`img[src*="${postId}"]`).first();
  await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
  expect(localSql(`select count(*) from storage.objects where bucket_id='photos' and name like '%/${postId}/%';`)).toBe('1');
});

for (const committed of [true, false]) {
  test(`reopening compose recovers the same ${committed ? 'committed' : 'not-yet-committed'} request without the local photo`, async ({ page, request, scenario }, info) => {
    await signInThroughSave(page, request, scenario);
    const ids: string[] = [];
    let uploads = 0;
    page.on('request', (req) => {
      if (req.method() === 'POST' && req.url().includes('/storage/v1/object/photos/')) uploads++;
    });
    await page.route('**/rest/v1/rpc/create_post', async (route) => {
      ids.push(route.request().postDataJSON().p_post_id);
      if (ids.length === 1) {
        if (committed) expect((await route.fetch()).ok()).toBe(true);
        await route.abort('failed');
      } else await route.continue();
    });
    await compose(page);
    await page.getByRole('button', { name: 'PRIVATE', exact: true }).click();
    await page.getByRole('button', { name: 'post it', exact: true }).click();
    await expect(page.getByText('your post may have gone through. try again to check — your draft is kept.')).toBeVisible();
    expect(countPosts(scenario.email)).toBe(committed ? '1' : '0');
    // A real document reload destroys the draft, prepared bytes and picker blob URL.
    await page.reload();
    const recovery = page.getByRole('region', { name: 'kept post recovery' });
    await expect(recovery.getByText('pick up where you left off')).toBeVisible();
    await expect(recovery.getByText('KEPT POST · PRIVATE', { exact: true })).toBeVisible();
    await expect(recovery.getByText('one photo, one post, even when the response gets lost.', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'choose a photo', exact: true })).toHaveCount(0);
    if (committed && info.project.name === 'mobile-web') {
      await page.screenshot({ path: '.context/post-recovery-mobile.png', fullPage: true });
    }
    await page.getByRole('button', { name: 'check post', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/quest/${ids[0]}$`));
    expect(ids).toEqual([ids[0], ids[0]]);
    expect(uploads).toBe(1);
    expect(countPosts(scenario.email)).toBe('1');
    const persisted = JSON.parse(localSql(`select jsonb_build_object('xp',
      (select sum(delta) from public.xp_ledger where user_id=p.user_id),
      'photos',(select count(*) from public.post_photos where post_id=p.id),
      'visibility',p.visibility,'caption',p.caption) from public.posts p where id=${quote(ids[0])};`));
    expect(persisted).toEqual({ xp: 50, photos: 1, visibility: 'private', caption: 'one photo, one post, even when the response gets lost.' });
    const image = page.locator(`img[src*="${ids[0]}"]`).first();
    await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
    await page.goto('/compose');
    await expect(page.getByRole('button', { name: 'choose a photo', exact: true })).toBeVisible();
    await expect(page.getByText('pick up where you left off')).toHaveCount(0);
  });
}
