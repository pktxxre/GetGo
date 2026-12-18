import { test, expect, localSql, quote, photo } from './fixtures';
import { signInThroughSave } from './auth';

for (const visibility of ['public', 'private'] as const) {
  test(`an author removes their ${visibility} completion, including a lost removal response`, async ({ page, request, scenario, browser }, info) => {
    await signInThroughSave(page, request, scenario);
    // Another author's content exposes no management action.
    await expect(page.getByRole('button', { name: 'remove this post', exact: true })).toHaveCount(0);
    const template = scenario.quests[0];
    const caption = `a completion to remove ${scenario.handle}`;
    await page.goto(`/compose?templateId=${template.templateId}&questTitle=${encodeURIComponent(template.title)}`);
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'choose a photo', exact: true }).click();
    await (await chooser).setFiles({ name: 'completed.png', mimeType: 'image/png', buffer: photo });
    await page.getByRole('textbox', { name: 'caption', exact: true }).fill(caption);
    await page.getByRole('button', { name: visibility.toUpperCase(), exact: true }).click();
    await page.getByRole('button', { name: 'post it', exact: true }).click();
    await expect(page).toHaveURL(/\/quest\/[0-9a-f-]{36}$/);
    const postId = new URL(page.url()).pathname.split('/').pop()!;
    const before = localSql(`select jsonb_build_object('ordinal',completion_ordinal,'deleted',deleted_at,
      'xp',(select sum(delta) from public.xp_ledger where user_id=p.user_id)) from public.posts p where id=${quote(postId)};`);
    expect(JSON.parse(before)).toEqual({ ordinal: 2, deleted: null, xp: 50 });
    // Visit the log first so later returning exercises an already-mounted profile too.
    await page.goto('/you');
    await page.getByRole('button', { name: caption, exact: true }).click();
    const remove = page.getByRole('button', { name: 'remove this post', exact: true });
    await remove.click();
    await expect(page.getByText('remove this post?', { exact: true })).toBeVisible();
    expect(localSql(`select deleted_at is null from public.posts where id=${quote(postId)};`)).toBe('t');
    await page.getByRole('button', { name: 'keep it', exact: true }).click();
    expect(localSql(`select deleted_at is null from public.posts where id=${quote(postId)};`)).toBe('t');

    const attempts: string[] = [];
    await page.route('**/rest/v1/rpc/delete_post', async (route) => {
      attempts.push(route.request().postDataJSON().p_post_id);
      if (attempts.length === 1) {
        expect((await route.fetch()).ok()).toBe(true);
        await route.abort('failed');
      } else await route.continue();
    });
    await remove.click();
    if (info.project.name === 'mobile-web' && visibility === 'public') {
      await page.getByRole('button', { name: 'remove post for good', exact: true }).scrollIntoViewIfNeeded();
      await page.screenshot({ path: '.context/post-removal-confirm.png', fullPage: true });
    }
    await page.getByRole('button', { name: 'remove post for good', exact: true }).click();
    await expect(page.getByText('couldn’t confirm removal — try again to check.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'keep it', exact: true })).toHaveCount(0);
    expect(localSql(`select deleted_at is not null from public.posts where id=${quote(postId)};`)).toBe('t');
    await page.getByRole('button', { name: 'remove post for good', exact: true }).click();
    await expect(page).toHaveURL(/\/you$/);
    await expect(page.getByText('YOUR LOG IS EMPTY', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: caption, exact: true })).toHaveCount(0);
    expect(attempts).toEqual([postId, postId]);
    const retained = JSON.parse(localSql(`select jsonb_build_object('ordinal',completion_ordinal,
      'completions',(select count(*) from public.posts where template_id=p.template_id),
      'xp',(select sum(delta) from public.xp_ledger where user_id=p.user_id),
      'bystander_ordinal',(select completion_ordinal from public.posts where id=${quote(template.id)}))
      from public.posts p where id=${quote(postId)};`));
    expect(retained).toEqual({ ordinal: 2, completions: 2, xp: 50, bystander_ordinal: 1 });
    // Direct links now fail for the owner and a genuinely anonymous browser context.
    await page.goto(`/quest/${postId}`);
    await expect(page.getByText('this one isn’t in the archive', { exact: true })).toBeVisible();
    const guest = await browser.newContext();
    try {
      const guestPage = await guest.newPage();
      await guestPage.route('https://e2e.getgo.test/photo.png', (route) => route.fulfill({ contentType: 'image/png', body: photo }));
      await guestPage.goto(`http://127.0.0.1:8082/quest/${postId}`);
      await expect(guestPage.getByText('this one isn’t in the archive', { exact: true })).toBeVisible();
    } finally { await guest.close(); }
  });
}
