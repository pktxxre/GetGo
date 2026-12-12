import { randomUUID } from 'node:crypto';
import { test, expect, localSql, quote, photo } from './fixtures';
import { signInThroughSave } from './auth';

for (const surface of ['feed', 'nearby', 'profile', 'detail'] as const) {
  test(`sign-out clears loaded private ${surface} content before anonymous queries return`, async ({ page, request, scenario }, info) => {
    await signInThroughSave(page, request, scenario);
    const uid = localSql(`select id from auth.users where email=${quote(scenario.email)};`);
    const postId = randomUUID();
    const title = `private title ${scenario.handle}`;
    const caption = `private cached caption ${scenario.handle}`;
    const imageURL = `https://e2e.getgo.test/private-${postId}.png`;
    await page.context().route('https://e2e.getgo.test/**', (route) => route.fulfill({ contentType: 'image/png', body: photo }));
    // Test-owned data only. Main-page reads still go through the real authenticated/RLS APIs.
    localSql(`begin;
      insert into public.posts(id,user_id,title,caption,visibility,geog)
      values (${quote(postId)},${quote(uid)},${quote(title)},${quote(caption)},'private',
        extensions.st_setsrid(extensions.st_makepoint(-0.1,51.5),4326)::extensions.geography);
      insert into public.post_photos(post_id,storage_path,idx,width,height)
      values (${quote(postId)},${quote(imageURL)},0,1,1);
      commit;`);
    if (surface === 'profile') await page.goto(`/user/${uid}?handle=${scenario.handle}`);
    else {
      await page.goto('/');
      if (surface === 'nearby') {
        await page.context().grantPermissions(['geolocation']);
        await page.context().setGeolocation({ latitude: 51.5, longitude: -0.1 });
        await page.getByRole('tab', { name: 'nearby', exact: true }).click();
      }
    }
    await expect(page.getByRole('button', { name: caption, exact: true }).first()).toBeVisible();
    if (surface === 'detail') {
      await page.getByRole('button', { name: caption, exact: true }).first().click();
      await expect(page.getByText(title, { exact: true })).toBeVisible();
    }
    // The underlying navigation stack may also hold a hidden copy; establish that the
    // foreground image was visible, then require *all* copies gone after viewer change.
    await expect(page.locator(`img[src*="${postId}"]:visible`).first()).toBeVisible();

    let release!: () => void;
    const blocked = new Promise<void>((resolve) => { release = resolve; });
    let heldReads = 0;
    let hold = true;
    await page.route('**/rest/v1/**', async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (hold && (path.endsWith('/posts') || path.endsWith('/rpc/feed_nearby_page'))) {
        heldReads++;
        await blocked;
      }
      await route.continue();
    });
    // Supabase's real cross-tab auth broadcast changes the reader's session in place.
    const accountTab = await page.context().newPage();
    try {
      await accountTab.goto('http://127.0.0.1:8082/settings');
      await accountTab.getByRole('button', { name: 'sign out', exact: true }).click();
      await expect.poll(() => heldReads, { message: 'new-viewer reads started but remain deliberately held' }).toBeGreaterThan(0);
      await expect(page.getByText(caption, { exact: true })).toHaveCount(0);
      await expect(page.getByText(title, { exact: true })).toHaveCount(0);
      // Check raw DOM, including offscreen feed pages, frozen carousel neighbours and zoom copy.
      await expect(page.locator(`img[src*="${postId}"]`)).toHaveCount(0);
      if (surface === 'detail' && info.project.name === 'mobile-web') {
        await page.screenshot({ path: '.context/viewer-private-cleared.png', fullPage: true });
      }
      const nearbyReply = surface === 'nearby' ? page.waitForResponse((response) => new URL(response.url()).pathname.endsWith('/rpc/feed_nearby_page')) : null;
      hold = false; release();
      if (surface === 'detail') await expect(page.getByText('this one isn’t in the archive', { exact: true })).toBeVisible();
      if (surface === 'profile') await expect(page.getByText('NO QUESTS YET', { exact: true })).toBeVisible();
      if (nearbyReply) {
        const response = await nearbyReply;
        expect(response.ok()).toBe(true);
        expect((await response.json()).some((post: { id: string }) => post.id === postId)).toBe(false);
        await expect(page.getByRole('tab', { name: 'nearby', exact: true })).toHaveAttribute('aria-selected', 'true');
      }
      await expect(page.locator(`img[src*="${postId}"]`)).toHaveCount(0);
      expect(localSql(`select count(*) from public.posts where id=${quote(postId)} and visibility='private' and deleted_at is null;`)).toBe('1');
    } finally { hold = false; release(); await accountTab.close(); }
  });
}
