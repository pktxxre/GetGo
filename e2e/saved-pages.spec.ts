import { randomUUID } from 'node:crypto';
import { test as base, expect, localSql, quote } from './fixtures';
import { signInThroughSave } from './auth';

// A dependent fixture tears down before the shared scenario, even if the body times out.
// A body-level finally alone can race Playwright's timeout/parent-fixture teardown.
const test = base.extend<{ registerCleanup: (cleanup: () => void) => void }>({
  registerCleanup: async ({ scenario }, use) => {
    void scenario;
    const callbacks: (() => void)[] = [];
    try { await use((cleanup) => callbacks.push(cleanup)); }
    finally { for (const cleanup of callbacks.reverse()) cleanup(); }
  },
});

type Bookmark = {
  id: string; template: string; post: string; title: string; sourceTitle: string;
  kind: 'visible' | 'private' | 'deleted' | 'missing';
};
const make = (count: number, tag: string, kind: Bookmark['kind'] = 'visible'): Bookmark[] =>
  Array.from({ length: count }, (_, i) => ({
    id: randomUUID(), template: randomUUID(), post: randomUUID(), title: `saved ${tag} ${i}`,
    sourceTitle: `source ${tag} ${i}`, kind,
  })).sort((a, b) => b.id.localeCompare(a.id));

test('saved pages skip newer hidden sources, choose one visible origin, retry, and refresh after unsaving', async ({ page, request, scenario, registerCleanup }, info) => {
  await signInThroughSave(page, request, scenario);
  const author = localSql(`select user_id from public.posts where id=${quote(scenario.quests[0].id)};`);
  const viewer = localSql(`select id from auth.users where email=${quote(scenario.email)};`);
  const visible = make(43, scenario.handle);
  const hidden = make(45, `${scenario.handle}_hidden`).map((row, i) => ({ ...row,
    kind: (i % 3 === 0 ? 'private' : i % 3 === 1 ? 'deleted' : 'missing') as Bookmark['kind'],
  }));
  const all = [...visible, ...hidden];
  const redos = Array.from({ length: 1005 }, () => randomUUID());
  const privateOrigin = randomUUID();
  const postIDs = [...all.filter((row) => row.kind !== 'missing').map((row) => row.post), ...redos, privateOrigin];
  const stamp = '2031-09-10T12:00:00.654321Z';
  const insertPost = (id: string, template: string, title: string, ordinal: number, owner = author, visibility = 'public', deleted = false) => `
    insert into public.posts(id,user_id,template_id,title,caption,visibility,completion_ordinal,created_at,deleted_at)
      values (${quote(id)},${quote(owner)},${quote(template)},${quote(title)},'a synthetic completed-post fixture',
        ${quote(visibility)},${ordinal},'2020-01-01T00:00:00Z',${deleted ? 'now()' : 'null'});
    insert into public.post_photos(post_id,storage_path,idx,width,height) values
      (${quote(id)},'https://e2e.getgo.test/photo.png',0,1,1);`;
  const savedCount = () => localSql(`select count(*) from public.saves where user_id=${quote(viewer)};`);
  const cleanup = () => localSql(`begin;
    delete from public.posts where id in (${postIDs.map(quote).join(',')});
    delete from public.saves where user_id=${quote(viewer)} and template_id in (${all.map((row) => quote(row.template)).join(',')});
    delete from public.quest_templates where id in (${all.map((row) => quote(row.template)).join(',')});
    commit;`);
  registerCleanup(cleanup);
  try {
    localSql(`begin;
      ${all.map((row) => `insert into public.quest_templates(id,slug,title,origin,created_by)
        values (${quote(row.template)},${quote(row.template)},${quote(row.title)},'user',${quote(author)});
        insert into public.saves(id,user_id,template_id,created_at)
          values (${quote(row.id)},${quote(viewer)},${quote(row.template)},${quote(row.kind === 'visible' ? stamp : '2031-09-11T12:00:00.654321Z')});
        ${row.kind === 'missing' ? '' : insertPost(row.post, row.template, row.sourceTitle, row.id === visible[0].id ? 2001 : 1,
          row.id === visible[42].id ? viewer : author, row.kind === 'private' || row.id === visible[42].id ? 'private' : 'public', row.kind === 'deleted')}
      `).join('\n')}
      ${insertPost(privateOrigin, visible[0].template, 'private origin is not a fallback', 1, author, 'private')}
      ${redos.map((id, i) => insertPost(id, visible[1].template, `synthetic redo ${i}`, i + 2)).join('\n')}
      commit;`);
    await page.goto('/you');
    const firstReply = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname === '/rest/v1/saves' && url.searchParams.get('select')?.includes('!inner') === true && !url.searchParams.has('or');
    });
    await page.getByRole('tab', { name: 'saved', exact: true }).click();
    const saved = page.getByRole('tabpanel', { name: 'saved quests', exact: true });
    const tileName = new RegExp(`^saved ${scenario.handle} `);
    await expect(saved.getByRole('button', { name: tileName })).toHaveCount(40);
    const wire = await (await firstReply).json();
    expect(wire).toHaveLength(41);
    expect(wire.slice(0, 40).map((row: { id: string }) => row.id)).toEqual(visible.slice(0, 40).map((row) => row.id));
    for (const row of wire) expect(row.template.posts).toHaveLength(1);
    expect(wire[0].template.posts[0].id).toBe(visible[0].post); // first visible fallback, not hidden ordinal 1
    expect(wire[1].template.posts[0].id).toBe(visible[1].post); // origin, not one of 1,005 redos

    let failing = true;
    const attempts: string[] = [];
    await page.route('**/rest/v1/saves?**', async (route) => {
      const url = new URL(route.request().url());
      if (route.request().method() === 'GET' && url.searchParams.has('or')) {
        attempts.push(url.toString());
        if (failing) { await route.abort('failed'); return; }
      }
      await route.continue();
    });
    const more = saved.getByRole('button', { name: 'load more quests', exact: true });
    await expect(saved).toBeInViewport({ ratio: 0.9 });
    await saved.evaluate((element) => { element.scrollTop = element.scrollHeight; });
    await expect(more).toBeInViewport();
    await more.click();
    await expect(saved.getByText('couldn’t load more quests — try again.', { exact: true })).toBeVisible();
    await expect(saved.getByRole('button', { name: tileName })).toHaveCount(40);
    if (info.project.name === 'mobile-web') {
      await saved.evaluate((element) => { element.scrollTop = element.scrollHeight; });
      await page.screenshot({ path: '.context/saved-pages-retry.png' });
    }
    // Resaving an earlier bookmark cannot shift an offset or consume a later page slot.
    localSql(`delete from public.saves where id=${quote(visible[0].id)};
      insert into public.saves(user_id,template_id,created_at) values
      (${quote(viewer)},${quote(visible[0].template)},'2031-09-10T12:00:01.654321Z');`);
    failing = false;
    await saved.evaluate((element) => { element.scrollTop = element.scrollHeight; });
    await expect(more).toBeInViewport();
    await more.click();
    await expect(saved.getByRole('button', { name: tileName })).toHaveCount(43);
    await expect(more).toHaveCount(0);
    expect(new Set(attempts).size).toBe(1);
    expect(new URL(attempts[0]).searchParams.get('or')).toContain('.654321');
    expect(new URL(attempts[0]).searchParams.get('or')).toContain(visible[39].id);
    for (const row of hidden) await expect(saved.getByRole('button', { name: row.title, exact: true })).toHaveCount(0);

    // Own private source is visible. Its stamp date is the save date, not the old post date.
    const target = visible[42];
    await saved.evaluate((element) => { element.scrollTop = element.scrollHeight; });
    await saved.getByRole('button', { name: target.title, exact: true }).click();
    // Detail uses the canonical template title too. Exclude the background saved tile by
    // requiring the detail-only action, which stays present after bookmark removal.
    const body = page.getByText(target.title, { exact: true }).locator('..')
      .filter({ has: page.getByRole('button', { name: 'i did this too', exact: true }) });
    await expect(body.getByText('SAVED · 10 SEP', { exact: true })).toBeVisible();
    await body.getByRole('button', { name: 'remove from saved', exact: true }).click();
    await body.getByRole('button', { name: 'remove from saved', exact: true }).click();
    await expect(body.getByText(/^SAVED · /)).toHaveCount(0);
    const refreshedOlder = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname === '/rest/v1/saves' && url.searchParams.has('or');
    });
    await page.getByRole('button', { name: 'go back', exact: true }).first().click();
    await refreshedOlder;
    await expect(saved.getByRole('button', { name: tileName })).toHaveCount(42);
    await expect(saved.getByRole('button', { name: target.title, exact: true })).toHaveCount(0);
    expect(localSql(`select count(*) from public.posts where id=${quote(target.post)} and deleted_at is null;`)).toBe('1');

    // Bookmarks still exist when every source is unavailable. Do not claim none were saved.
    localSql(`delete from public.saves where user_id=${quote(viewer)} and template_id=${quote(scenario.quests[0].templateId)};
      update public.posts set deleted_at=now() where id in (${postIDs.map(quote).join(',')});`);
    expect(Number(savedCount())).toBeGreaterThan(40);
    await page.goto('/you');
    await page.getByRole('tab', { name: 'saved', exact: true }).click();
    await expect(saved.getByText('NO SAVED QUESTS TO SHOW', { exact: true })).toBeVisible();
    await expect(saved.getByRole('button', { name: 'load more quests', exact: true })).toHaveCount(0);
    expect(Number(savedCount())).toBeGreaterThan(40);
  } finally { cleanup(); }
});
