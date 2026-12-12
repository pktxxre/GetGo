import { randomUUID } from 'node:crypto';
import { test as base, expect, localSql, quote } from './fixtures';
import { signInThroughSave } from './auth';

const test = base.extend<{ registerCleanup: (cleanup: () => void) => void }>({
  registerCleanup: async ({ scenario }, use) => {
    void scenario;
    const callbacks: (() => void)[] = [];
    try { await use((cleanup) => callbacks.push(cleanup)); }
    finally { for (const cleanup of callbacks.reverse()) cleanup(); }
  },
});

test('returning to an author revalidates all loaded pages atomically and keeps them through an outage', async ({ page, request, scenario, registerCleanup }) => {
  await signInThroughSave(page, request, scenario);
  const author = localSql(`select user_id from public.posts where id=${quote(scenario.quests[0].id)};`);
  const visible = Array.from({ length: 83 }, (_, i) => ({
    id: randomUUID(), title: `author quest ${scenario.handle} ${i}`, caption: `author pages ${scenario.handle} ${i}`,
  })).sort((a, b) => b.id.localeCompare(a.id));
  const hidden = Array.from({ length: 2 }, (_, i) => ({ id: randomUUID(), title: `hidden author ${scenario.handle} ${i}`, caption: `hidden author ${scenario.handle} ${i}` }));
  const newer = { id: randomUUID(), title: `new author quest ${scenario.handle}`, caption: `author pages ${scenario.handle} new` };
  const all = [...visible, ...hidden, newer];
  const cleanup = () => localSql(`delete from public.posts where id in (${all.map((post) => quote(post.id)).join(',')});`);
  registerCleanup(cleanup);
  const insert = (post: typeof newer, stamp: string, visibility = 'public', deleted = false) => `
    insert into public.posts(id,user_id,title,caption,visibility,created_at,deleted_at) values
      (${quote(post.id)},${quote(author)},${quote(post.title)},${quote(post.caption)},${quote(visibility)},${quote(stamp)},${deleted ? 'now()' : 'null'});
    insert into public.post_photos(post_id,storage_path,idx,width,height) values (${quote(post.id)},'https://e2e.getgo.test/photo.png',0,1,1);`;
  const stamp = '2031-12-12T12:00:00.123456Z';
  try {
    localSql(`begin; ${visible.map((post) => insert(post, stamp)).join('\n')}
      ${insert(hidden[0], stamp, 'private')} ${insert(hidden[1], stamp, 'public', true)} commit;`);
    await page.goto(`/user/${author}`);
    const profile = page.getByRole('region', { name: 'author quests', exact: true });
    const tileName = new RegExp(`^author pages ${scenario.handle} `);
    await expect(profile.getByRole('button', { name: tileName })).toHaveCount(40);
    const more = profile.getByRole('button', { name: 'load more quests', exact: true });
    await more.click();
    await expect(profile.getByRole('button', { name: tileName })).toHaveCount(80);
    const target = visible[75];
    await profile.getByRole('button', { name: target.caption, exact: true }).click();
    await expect(page.getByText(target.title, { exact: true })).toBeVisible();
    localSql(`begin; update public.posts set deleted_at=now() where id in (${quote(visible[0].id)},${quote(visible[79].id)});
      ${insert(newer, '2031-12-12T12:00:01.123456Z')} commit;`);
    let failing = true;
    let attempts = 0;
    const authorQuery = (url: string) => {
      const parsed = new URL(url);
      return parsed.pathname === '/rest/v1/posts' && parsed.searchParams.get('user_id') === `eq.${author}` && parsed.searchParams.has('or');
    };
    await page.route('**/rest/v1/posts?**', async (route) => {
      if (authorQuery(route.request().url())) {
        attempts++;
        if (failing) { await route.abort('failed'); return; }
      }
      await route.continue();
    });
    const failed = page.waitForEvent('requestfailed', { predicate: (request) => authorQuery(request.url()) });
    await page.getByRole('button', { name: 'go back', exact: true }).first().click();
    await failed;
    await expect(more).toBeEnabled(); // includes exhausting the SDK's automatic GET retries
    expect(attempts).toBeGreaterThan(0);
    await expect(profile.getByRole('button', { name: tileName })).toHaveCount(80);
    await expect(profile.getByRole('button', { name: newer.caption, exact: true })).toHaveCount(0);
    await expect(profile.getByRole('button', { name: visible[0].caption, exact: true })).toHaveCount(1);
    await expect(profile.getByRole('button', { name: visible[79].caption, exact: true })).toHaveCount(1);
    await expect(profile.getByText('developing…', { exact: true })).toHaveCount(0);

    // A later genuine focus retries the entire window, not only its head or an old cursor.
    await profile.getByRole('button', { name: target.caption, exact: true }).click();
    await expect(page.getByText(target.title, { exact: true })).toBeVisible();
    failing = false;
    const olderReply = page.waitForResponse((response) => authorQuery(response.url()) && response.ok());
    await page.getByRole('button', { name: 'go back', exact: true }).first().click();
    await olderReply; await expect(more).toBeEnabled();
    await expect(profile.getByRole('button', { name: tileName })).toHaveCount(80);
    await expect(profile.getByRole('button', { name: newer.caption, exact: true })).toHaveCount(1);
    await expect(profile.getByRole('button', { name: visible[0].caption, exact: true })).toHaveCount(0);
    await expect(profile.getByRole('button', { name: visible[79].caption, exact: true })).toHaveCount(0);
    await more.click();
    await expect(profile.getByRole('button', { name: tileName })).toHaveCount(82);
    await expect(more).toHaveCount(0);
    for (const post of hidden) await expect(profile.getByRole('button', { name: post.caption, exact: true })).toHaveCount(0);
  } finally { cleanup(); }
});

test('a cached profile picks up an external block, then returns from the manager with a retryable preference read', async ({ page, request, scenario }, info) => {
  await signInThroughSave(page, request, scenario);
  const quest = scenario.quests[0];
  const author = JSON.parse(localSql(`select json_build_object('id',u.id,'handle',u.handle)
    from public.users u join public.posts p on p.user_id=u.id where p.id=${quote(quest.id)};`));
  const viewer = localSql(`select id from auth.users where email=${quote(scenario.email)};`);
  const pairCount = () => localSql(`select count(*) from public.blocks where blocker_id=${quote(viewer)} and blocked_id=${quote(author.id)};`);
  const body = page.getByText(quest.title, { exact: true }).locator('..');
  await body.getByRole('button', { name: `see @${author.handle}'s quests`, exact: true }).click();
  const profile = page.getByRole('region', { name: 'author quests', exact: true });
  await expect(profile.getByRole('button', { name: quest.caption, exact: true })).toBeVisible();
  await profile.getByRole('button', { name: quest.caption, exact: true }).click();
  await expect(page.getByText(quest.title, { exact: true }).last()).toBeVisible();
  const other = await page.context().newPage();
  try {
    // Real same-account UI in a second tab changes the preference while the first profile
    // remains mounted underneath its quest. No SQL/API shortcuts for block/unblock actions.
    await other.goto(`http://127.0.0.1:8082/user/${author.id}?handle=${author.handle}`);
    const block = other.getByRole('button', { name: `block @${author.handle}`, exact: true });
    await block.click(); await block.click();
    await expect(other.getByText(`you blocked @${author.handle} — their quests are hidden from you.`, { exact: true })).toBeVisible();
    expect(pairCount()).toBe('1');
    await page.getByRole('button', { name: 'go back', exact: true }).first().click();
    await expect(profile.getByText(`you blocked @${author.handle} — their quests are hidden from you.`, { exact: true })).toBeVisible();
    await expect(profile.getByRole('button', { name: quest.caption, exact: true })).toHaveCount(0);
    await expect(profile.getByText('NO QUESTS YET', { exact: true })).toHaveCount(0);
    await profile.getByRole('button', { name: 'manage blocked accounts', exact: true }).click();
    await expect(page).toHaveURL(/\/blocked$/);
    const unblock = page.getByRole('button', { name: `unblock @${author.handle}`, exact: true });
    await unblock.click(); await unblock.click();
    await expect(page.getByText('NO BLOCKED ACCOUNTS', { exact: true })).toBeVisible(); expect(pairCount()).toBe('0');
    let failing = true;
    const attempts: string[] = [];
    await page.route('**/rest/v1/blocks?**', async (route) => {
      const url = new URL(route.request().url());
      if (route.request().method() === 'GET' && url.searchParams.get('blocked_id') === `eq.${author.id}`) {
        attempts.push(route.request().url());
        if (failing) { await route.abort('failed'); return; }
      }
      await route.continue();
    });
    // The existing blocked state must survive the uncertain read, even when the posts
    // query now returns real public rows. A remount/assumed-false state would reveal its grid.
    await page.getByRole('button', { name: 'go back', exact: true }).click();
    await expect(profile.getByText('couldn’t check your block preference — try again.', { exact: true })).toBeVisible();
    await expect(profile.getByText(/you blocked @/)).toBeVisible();
    await expect(profile.getByRole('button', { name: quest.caption, exact: true })).toHaveCount(0);
    await expect(profile.getByText('NO QUESTS YET', { exact: true })).toHaveCount(0);
    if (info.project.name === 'mobile-web') await page.screenshot({ path: '.context/author-profile-preference-retry.png', fullPage: true });
    failing = false;
    await profile.getByRole('button', { name: 'retry block preference', exact: true }).click();
    await expect(profile.getByRole('button', { name: `block @${author.handle}`, exact: true })).toBeVisible();
    await expect(profile.getByRole('button', { name: quest.caption, exact: true })).toBeVisible();
    await expect(profile.getByText('couldn’t check your block preference — try again.', { exact: true })).toHaveCount(0);
    expect(new Set(attempts).size).toBe(1);
    expect(new URL(attempts[0]).searchParams.get('blocker_id')).toBe(`eq.${viewer}`);
    expect(localSql(`select count(*) from public.posts where id=${quote(quest.id)} and deleted_at is null;`)).toBe('1');
  } finally { await other.close(); }
});
