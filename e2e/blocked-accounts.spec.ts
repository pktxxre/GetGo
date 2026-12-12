import { randomUUID } from 'node:crypto';
import { test, expect, localSql, quote } from './fixtures';
import { signInThroughSave } from './auth';

for (const dropped of ['before', 'after'] as const) {
  test(`manage a blocked author from settings and retry unblocking lost ${dropped} commit`, async ({ page, request, scenario }, info) => {
    await signInThroughSave(page, request, scenario);
    const quest = scenario.quests[0];
    const author = JSON.parse(localSql(`select json_build_object('id',u.id,'handle',u.handle)
      from public.users u join public.posts p on p.user_id=u.id where p.id=${quote(quest.id)};`));
    const count = () => localSql(`select count(*) from public.blocks where
      blocker_id=(select id from auth.users where email=${quote(scenario.email)}) and blocked_id=${quote(author.id)};`);
    const body = page.getByText(quest.title, { exact: true }).locator('..');
    await body.getByRole('button', { name: `see @${author.handle}'s quests`, exact: true }).click();
    await page.getByRole('button', { name: `block @${author.handle}`, exact: true }).click();
    await page.getByRole('button', { name: `block @${author.handle}`, exact: true }).click();
    await expect(page.getByText(`you blocked @${author.handle} — their quests are hidden from you.`, { exact: true })).toBeVisible();
    expect(count()).toBe('1');
    const refreshedFeed = page.waitForResponse((response) => response.request().method() === 'GET'
      && new URL(response.url()).pathname === '/rest/v1/posts');
    await page.goto('/');
    const feedResponse = await refreshedFeed;
    expect(feedResponse.ok()).toBe(true);
    expect((await feedResponse.json()).some((post: { id: string }) => post.id === quest.id)).toBe(false);
    await expect(page.getByRole('button', { name: quest.caption, exact: true })).toHaveCount(0);
    await page.goto('/you');
    await page.getByRole('button', { name: 'settings', exact: true }).click();
    await page.getByRole('button', { name: 'blocked accounts', exact: true }).click();
    await expect(page).toHaveURL(/\/blocked$/);
    await expect(page.getByText(`@${author.handle}`, { exact: true })).toBeVisible();
    const unblock = page.getByRole('button', { name: `unblock @${author.handle}`, exact: true });
    await unblock.click();
    await page.getByRole('button', { name: 'keep blocked', exact: true }).click();
    expect(count()).toBe('1');
    const attempts: string[] = [];
    await page.route('**/rest/v1/blocks?**', async (route) => {
      if (route.request().method() !== 'DELETE') { await route.continue(); return; }
      attempts.push(route.request().url());
      if (attempts.length === 1) {
        if (dropped === 'after') expect((await route.fetch()).ok()).toBe(true);
        await route.abort('failed');
      } else await route.continue();
    });
    await unblock.click();
    await unblock.click();
    await expect(page.getByText('couldn’t confirm unblocking — try again.', { exact: true })).toBeVisible();
    await expect(page.getByText(`@${author.handle}`, { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'keep blocked', exact: true })).toHaveCount(0);
    expect(count()).toBe(dropped === 'after' ? '0' : '1');
    if (info.project.name === 'mobile-web' && dropped === 'after') {
      await page.screenshot({ path: '.context/blocked-unblock-retry.png', fullPage: true });
    }
    await unblock.click();
    await expect(page.getByText('NO BLOCKED ACCOUNTS', { exact: true })).toBeVisible();
    expect(count()).toBe('0');
    expect(attempts).toEqual([attempts[0], attempts[0]]);
    const filters = new URL(attempts[0]).searchParams;
    expect(filters.get('blocked_id')).toBe(`eq.${author.id}`);
    expect(filters.get('blocker_id')).toMatch(/^eq\.[0-9a-f-]{36}$/);
    await page.reload();
    await expect(page.getByText('NO BLOCKED ACCOUNTS', { exact: true })).toBeVisible();
    await page.goto('/');
    await expect(page.getByRole('button', { name: quest.caption, exact: true }).first()).toBeVisible();
  });
}

test('blocked accounts paginate without skipping after an earlier row is removed', async ({ page, request, scenario }) => {
  await signInThroughSave(page, request, scenario);
  const accounts = Array.from({ length: 31 }, (_, i) => ({
    id: randomUUID(), handle: `blocked_${scenario.handle.slice(3, 9)}_${i}`,
  })).sort((a, b) => a.id.localeCompare(b.id));
  const ids = accounts.map((account) => quote(account.id)).join(',');
  try {
    // Synthetic, test-owned blocked identities only. Browser reads/deletion use actual RLS.
    localSql(`begin;
      ${accounts.map((account) => `insert into auth.users(id,instance_id,email) values
        (${quote(account.id)},'00000000-0000-0000-0000-000000000000',${quote(`${account.id}@getgo.test`)});
        update public.users set handle=${quote(account.handle)} where id=${quote(account.id)};`).join('\n')}
      insert into public.blocks(blocker_id,blocked_id)
        select (select id from auth.users where email=${quote(scenario.email)}),id from public.users where id in (${ids});
      commit;`);
    await page.goto('/blocked');
    await expect(page.getByText(/^@blocked_/)).toHaveCount(30);
    await expect(page.getByText(`@${accounts[30].handle}`, { exact: true })).toHaveCount(0);
    const first = page.getByRole('button', { name: `unblock @${accounts[0].handle}`, exact: true });
    await first.click();
    await first.click();
    await expect(page.getByText(`@${accounts[0].handle}`, { exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'load more blocked accounts', exact: true }).click();
    await expect(page.getByText(`@${accounts[30].handle}`, { exact: true })).toBeVisible();
    await expect(page.getByText(/^@blocked_/)).toHaveCount(30);
    await expect(page.getByRole('button', { name: 'load more blocked accounts', exact: true })).toHaveCount(0);
  } finally {
    localSql(`delete from auth.users where id in (${ids});`);
  }
});
