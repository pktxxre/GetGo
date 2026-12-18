import { randomUUID } from 'node:crypto';
import { test, expect, localSql, quote } from './fixtures';
import { signInThroughSave } from './auth';

type Post = { id: string; title: string; caption: string; visibility: 'public' | 'private'; deleted?: boolean; createdAt?: string };
const timestamp = '2031-08-12T12:00:00.123456Z';
function posts(count: number, tag: string): Post[] {
  return Array.from({ length: count }, (_, i) => ({
    id: randomUUID(), title: `quest page ${tag} ${i}`, caption: `pages ${tag} ${i}`, visibility: 'public' as const,
  })).sort((a, b) => b.id.localeCompare(a.id));
}
function insert(owner: string, rows: Post[]) {
  // Only synthetic test-owned rows, never catalog input. All have exactly tied microseconds.
  localSql(`begin; ${rows.map((post) => `
    insert into public.posts(id,user_id,title,caption,visibility,created_at,deleted_at) values
      (${quote(post.id)},${quote(owner)},${quote(post.title)},${quote(post.caption)},${quote(post.visibility)},
       ${quote(post.createdAt ?? timestamp)},${post.deleted ? 'now()' : 'null'});
    insert into public.post_photos(post_id,storage_path,idx,width,height) values
      (${quote(post.id)},'https://e2e.getgo.test/photo.png',0,1,1);`).join('\n')} commit;`);
}
const remove = (rows: Post[]) => localSql(`delete from public.posts where id in (${rows.map((post) => quote(post.id)).join(',')});`);

test('time feed and author profile continue through timestamp ties, retry offline, and refresh their loaded window', async ({ page, request, scenario }, info) => {
  await signInThroughSave(page, request, scenario);
  const owner = localSql(`select user_id from public.posts where id=${quote(scenario.quests[0].id)};`);
  const visible = posts(83, scenario.handle);
  const hidden = posts(2, `${scenario.handle}_hidden`);
  hidden[0].visibility = 'private'; hidden[1].deleted = true;
  const newer = posts(1, scenario.handle)[0];
  newer.title += ' new'; newer.caption += ' new'; newer.createdAt = '2031-08-12T12:00:01.123456Z';
  const all = [...visible, ...hidden, newer];
  try {
    insert(owner, [...visible, ...hidden]);
    await page.goto('/');
    const feed = page.getByRole('tabpanel', { name: 'what’s new', exact: true });
    const tileName = new RegExp(`^pages ${scenario.handle} `);
    await expect(feed.getByRole('button', { name: tileName })).toHaveCount(40);
    await expect(page.getByText('LONDON · 40+ SIDEQUESTS', { exact: true })).toBeVisible();
    let failing = true;
    const attempts: string[] = [];
    await page.route('**/rest/v1/posts?**', async (route) => {
      const url = new URL(route.request().url());
      if (route.request().method() === 'GET' && url.searchParams.has('or') && !url.searchParams.has('user_id')) {
        attempts.push(url.toString());
        if (failing) { await route.abort('failed'); return; }
      }
      await route.continue();
    });
    const more = feed.getByRole('button', { name: 'load more quests', exact: true });
    await more.click();
    await expect(feed.getByText('couldn’t load more quests — try again.', { exact: true })).toBeVisible();
    await expect(feed.getByRole('button', { name: tileName })).toHaveCount(40);
    if (info.project.name === 'mobile-web') {
      await more.scrollIntoViewIfNeeded();
      await feed.evaluate((element) => { element.scrollTop = element.scrollHeight; });
      await page.screenshot({ path: '.context/post-pages-retry.png' });
    }
    // An offset would skip/duplicate after these changes. The tuple boundary stays valid,
    // even though the previous page's first row disappears and a newer row arrives.
    localSql(`update public.posts set deleted_at=now() where id=${quote(visible[0].id)};`);
    insert(owner, [newer]);
    failing = false;
    const nextReply = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname === '/rest/v1/posts' && url.searchParams.has('or') && !url.searchParams.has('user_id');
    });
    await more.click();
    const nextRows = await (await nextReply).json();
    expect(nextRows.slice(0, 40).map((post: { id: string }) => post.id)).toEqual(visible.slice(40, 80).map((post) => post.id));
    await expect(feed.getByRole('button', { name: tileName })).toHaveCount(80);
    expect(new Set(attempts).size).toBe(1); // transport retries and explicit retry use the same cursor
    expect(new URL(attempts[0]).searchParams.get('or')).toContain('.123456');

    const target = visible[75];
    await feed.getByRole('button', { name: target.caption, exact: true }).click();
    await expect(page.getByText(target.title, { exact: true })).toBeVisible();
    const refreshedOlder = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname === '/rest/v1/posts' && url.searchParams.has('or') && !url.searchParams.has('user_id');
    });
    await page.getByRole('button', { name: 'go back', exact: true }).first().click();
    await refreshedOlder;
    await expect(feed.getByRole('button', { name: tileName })).toHaveCount(80);
    await expect(more).toBeEnabled();
    await expect(feed.getByRole('button', { name: visible[0].caption, exact: true })).toHaveCount(0);
    await expect(feed.getByRole('button', { name: newer.caption, exact: true })).toHaveCount(1);

    // The standalone profile shares the cursor, including RLS before lookahead and limit.
    await page.goto(`/user/${owner}`);
    const profile = page.getByRole('region', { name: 'author quests', exact: true });
    await expect(profile.getByRole('button', { name: tileName })).toHaveCount(40);
    await profile.getByRole('button', { name: 'load more quests', exact: true }).click();
    await expect(profile.getByRole('button', { name: tileName })).toHaveCount(80);
    await profile.getByRole('button', { name: 'load more quests', exact: true }).click();
    await expect(profile.getByRole('button', { name: tileName })).toHaveCount(83);
    await expect(profile.getByRole('button', { name: 'load more quests', exact: true })).toHaveCount(0);
    for (const post of hidden) await expect(profile.getByRole('button', { name: post.caption, exact: true })).toHaveCount(0);
  } finally { remove(all); }
});

test('your posted log reaches an older private post and keeps the loaded window on return', async ({ page, request, scenario }) => {
  await signInThroughSave(page, request, scenario);
  const owner = localSql(`select id from auth.users where email=${quote(scenario.email)};`);
  const own = posts(41, scenario.handle);
  own[40].visibility = 'private';
  try {
    insert(owner, own);
    await page.goto('/you');
    const log = page.getByRole('tabpanel', { name: 'posted quests', exact: true });
    const tileName = new RegExp(`^pages ${scenario.handle} `);
    await expect(log.getByRole('button', { name: tileName })).toHaveCount(40);
    await log.getByRole('button', { name: 'load more quests', exact: true }).click();
    await expect(log.getByRole('button', { name: tileName })).toHaveCount(41);
    await expect(log.getByRole('button', { name: 'load more quests', exact: true })).toHaveCount(0);
    await log.getByRole('button', { name: own[40].caption, exact: true }).click();
    await expect(page.getByText(own[40].title, { exact: true })).toBeVisible();
    const refreshedOlder = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname === '/rest/v1/posts' && url.searchParams.has('or') && url.searchParams.get('user_id') === `eq.${owner}`;
    });
    await page.getByRole('button', { name: 'go back', exact: true }).first().click();
    await refreshedOlder;
    await expect(log.getByRole('button', { name: tileName })).toHaveCount(41);
    await expect(log.getByRole('button', { name: 'load more quests', exact: true })).toHaveCount(0);
  } finally { remove(own); }
});
