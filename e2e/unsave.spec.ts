import { test, expect, localSql, quote } from './fixtures';
import { signInThroughSave } from './auth';

for (const dropped of ['before', 'after'] as const) {
  test(`remove a saved quest with the DELETE response dropped ${dropped} commit, then save it again`, async ({ page, request, scenario }, info) => {
    await signInThroughSave(page, request, scenario);
    const quest = scenario.quests[0];
    const count = () => localSql(`select count(*) from public.saves s join auth.users u on u.id=s.user_id where u.email=${quote(scenario.email)} and s.template_id=${quote(quest.templateId)};`);
    await page.goto('/you');
    await page.getByRole('tab', { name: 'saved', exact: true }).click();
    await page.getByRole('button', { name: quest.title, exact: true }).click();
    const body = page.getByText(quest.title, { exact: true }).locator('..');
    await body.getByRole('button', { name: 'remove from saved', exact: true }).click();
    await expect(body.getByText('remove from saved?', { exact: true })).toBeVisible();
    expect(count()).toBe('1');
    await body.getByRole('button', { name: 'keep it', exact: true }).click();
    expect(count()).toBe('1');
    const attempts: string[] = [];
    await page.route('**/rest/v1/saves?**', async (route) => {
      if (route.request().method() !== 'DELETE') { await route.continue(); return; }
      attempts.push(route.request().url());
      if (attempts.length === 1) {
        if (dropped === 'after') expect((await route.fetch()).ok()).toBe(true);
        await route.abort('failed');
      } else await route.continue();
    });
    await body.getByRole('button', { name: 'remove from saved', exact: true }).click();
    await body.getByRole('button', { name: 'remove from saved', exact: true }).click();
    await expect(body.getByText('couldn’t confirm removal — try again to check.', { exact: true })).toBeVisible();
    expect(count()).toBe(dropped === 'after' ? '0' : '1');
    await expect(body.getByText(/^SAVED · /)).toBeVisible();
    await expect(body.getByRole('button', { name: 'keep it', exact: true })).toHaveCount(0);
    if (info.project.name === 'mobile-web' && dropped === 'after') {
      await body.getByRole('button', { name: 'remove from saved', exact: true }).scrollIntoViewIfNeeded();
      await page.screenshot({ path: '.context/unsave-retry.png', fullPage: true });
    }
    await body.getByRole('button', { name: 'remove from saved', exact: true }).click();
    await expect(body.getByText(/^SAVED · /)).toHaveCount(0);
    await expect(body.getByRole('button', { name: 'save it', exact: true })).toBeEnabled();
    await expect(page).toHaveURL((url) => url.pathname === `/quest/${quest.id}`);
    expect(count()).toBe('0');
    expect(attempts).toEqual([attempts[0], attempts[0]]);
    const filters = new URL(attempts[0]).searchParams;
    expect(filters.get('template_id')).toBe(`eq.${quest.templateId}`);
    expect(filters.get('user_id')).toMatch(/^eq\.[0-9a-f-]{36}$/);
    await page.getByRole('button', { name: 'go back', exact: true }).first().click();
    await expect(page.getByText('NO SAVED QUESTS TO SHOW', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: quest.title, exact: true })).toHaveCount(0);
    // Resave is a new, explicit action, not the result of retrying an uncertain DELETE.
    await page.goto(`/quest/${quest.id}`);
    const again = page.getByText(quest.title, { exact: true }).locator('..');
    await again.getByRole('button', { name: 'save it', exact: true }).click();
    await expect(again.getByRole('button', { name: 'save it', exact: true })).toHaveText('saved');
    await expect(again.getByText('remove from saved?', { exact: true })).toHaveCount(0);
    expect(count()).toBe('1');
    await page.goto('/you');
    await page.reload();
    await page.getByRole('tab', { name: 'saved', exact: true }).click();
    await expect(page.getByRole('button', { name: quest.title, exact: true })).toBeVisible();
    const history = JSON.parse(localSql(`select jsonb_build_object('posts',count(*),'ordinal',max(completion_ordinal),
      'deleted',count(*) filter (where deleted_at is not null)) from public.posts where id=${quote(quest.id)};`));
    expect(history).toEqual({ posts: 1, ordinal: 1, deleted: 0 });
  });
}
