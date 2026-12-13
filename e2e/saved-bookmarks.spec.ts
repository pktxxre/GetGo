import { randomUUID } from 'node:crypto';
import { test as base, expect, localSql, quote } from './fixtures';
import { signInThroughSave } from './auth';
const test = base.extend<{ registerCleanup: (cleanup: () => void) => void }>({
  registerCleanup: async ({ scenario }, use) => {
    void scenario; const callbacks: (() => void)[] = [];
    try { await use((cleanup) => callbacks.push(cleanup)); }
    finally { for (const cleanup of callbacks.reverse()) cleanup(); }
  },
});

for (const dropped of ['before', 'after'] as const) {
  test(`manage unavailable bookmarks, retry removal lost ${dropped} commit, and continue after removing an earlier row`, async ({ page, request, scenario, registerCleanup }, info) => {
    await signInThroughSave(page, request, scenario);
    const author = localSql(`select user_id from public.posts where id=${quote(scenario.quests[0].id)};`);
    const owner = localSql(`select id from auth.users where email=${quote(scenario.email)};`);
    const blocked = randomUUID();
    const bookmarks = Array.from({ length: 35 }, (_, i) => ({
      id: randomUUID(), template: randomUUID(), post: randomUUID(), title: `bookmark ${scenario.handle} ${i}`,
      source: `unavailable source ${scenario.handle} ${i}`, kind: '',
    })).sort((a, b) => b.id.localeCompare(a.id)).map((row, i) => ({ ...row, kind: ['private', 'deleted', 'blocked', 'missing'][i % 4] }));
    const templates = bookmarks.map((row) => quote(row.template)).join(',');
    const postIDs = bookmarks.map((row) => quote(row.post)).join(',');
    const cleanup = () => localSql(`begin;
      delete from public.posts where id in (${postIDs});
      delete from public.saves where template_id in (${templates});
      delete from public.quest_templates where id in (${templates});
      delete from auth.users where id=${quote(blocked)};
      delete from public.saves where user_id=${quote(author)} and template_id=${quote(scenario.quests[1].templateId)};
      commit;`);
    registerCleanup(cleanup);
    const target = bookmarks[0];
    const exists = () => localSql(`select count(*) from public.saves where user_id=${quote(owner)} and id=${quote(target.id)};`);
    try {
      localSql(`begin;
        insert into auth.users(id,instance_id,email) values (${quote(blocked)},'00000000-0000-0000-0000-000000000000',${quote(`bookmark-block-${blocked}@getgo.test`)});
        insert into public.blocks(blocker_id,blocked_id) values (${quote(owner)},${quote(blocked)});
        ${bookmarks.map((row) => `
          insert into public.quest_templates(id,slug,title,origin,created_by) values
            (${quote(row.template)},${quote(row.template)},${quote(row.title)},'user',${quote(author)});
          insert into public.saves(id,user_id,template_id,created_at) values
            (${quote(row.id)},${quote(owner)},${quote(row.template)},'2031-09-10T12:00:00.654321Z');
          ${row.kind === 'missing' ? '' : `insert into public.posts(id,user_id,template_id,title,caption,visibility,completion_ordinal,deleted_at) values
            (${quote(row.post)},${quote(row.kind === 'blocked' ? blocked : author)},${quote(row.template)},${quote(row.source)},${quote(row.source)},
              ${quote(row.kind === 'private' ? 'private' : 'public')},1,${row.kind === 'deleted' ? 'now()' : 'null'});
            insert into public.post_photos(post_id,storage_path,idx,width,height) values (${quote(row.post)},${quote(`https://e2e.getgo.test/hidden-${row.post}.png`)},0,1,1);`}
        `).join('\n')}
        insert into public.saves(user_id,template_id) values (${quote(author)},${quote(target.template)}),(${quote(author)},${quote(scenario.quests[1].templateId)});
        commit;`);
      const history = localSql(`select jsonb_build_object('posts',count(*),'ordinals',sum(completion_ordinal)) from public.posts where id in (${postIDs});`);
      await page.goto('/you'); await page.getByRole('tab', { name: 'saved', exact: true }).click();
      const saved = page.getByRole('tabpanel', { name: 'saved quests', exact: true });
      await expect(saved).toBeInViewport({ ratio: 0.9 });
      await expect(saved.getByRole('button', { name: scenario.quests[0].title, exact: true })).toBeVisible();
      const managerReply = page.waitForResponse((response) => {
        const url = new URL(response.url()); return url.pathname === '/rest/v1/saves' && url.searchParams.get('select') === 'id,template_id,created_at,template:quest_templates(title)';
      });
      await saved.getByRole('button', { name: 'manage saved quests', exact: true }).click();
      const rows = await (await managerReply).json();
      expect(rows.map((row: { id: string }) => row.id)).toEqual(bookmarks.slice(0, 31).map((row) => row.id));
      expect(rows.every((row: any) => Object.keys(row).sort().join(',') === 'created_at,id,template,template_id')).toBe(true);
      const manager = page.getByRole('region', { name: 'saved bookmark manager', exact: true });
      await expect(manager.getByRole('group')).toHaveCount(30);
      for (const row of bookmarks) {
        await expect(page.getByText(row.source, { exact: true })).toHaveCount(0);
        await expect(page.locator(`img[src*="hidden-${row.post}"]`)).toHaveCount(0);
      }
      await expect(manager.getByText(scenario.quests[1].title, { exact: true })).toHaveCount(0);
      const group = manager.getByRole('group', { name: `saved bookmark: ${target.title}`, exact: true });
      await expect(group.getByText('SAVED · 10 SEPT 2031', { exact: true })).toBeVisible();
      const remove = group.getByRole('button', { name: `remove ${target.title} from saved`, exact: true });
      await remove.click(); await group.getByRole('button', { name: 'keep it', exact: true }).click(); expect(exists()).toBe('1');
      const deletes: string[] = [];
      await page.route('**/rest/v1/saves?**', async (route) => {
        if (route.request().method() !== 'DELETE') { await route.continue(); return; }
        deletes.push(route.request().url());
        if (deletes.length === 1) {
          if (dropped === 'after') expect((await route.fetch()).ok()).toBe(true);
          await route.abort('failed');
        } else await route.continue();
      });
      await remove.click(); await remove.click();
      await expect(group.getByText('couldn’t confirm removal — try again.', { exact: true })).toBeVisible();
      await expect(group.getByRole('button', { name: 'keep it', exact: true })).toHaveCount(0);
      expect(exists()).toBe(dropped === 'after' ? '0' : '1');
      if (info.project.name === 'mobile-web' && dropped === 'after') {
        await manager.evaluate((element) => { element.scrollTop = 0; });
        await page.screenshot({ path: '.context/bookmark-manager-removal-retry.png' });
      }
      await remove.click(); await expect(group).toHaveCount(0); await expect(manager.getByRole('group')).toHaveCount(29);
      expect(deletes).toEqual([deletes[0], deletes[0]]);
      const filters = new URL(deletes[0]).searchParams;
      expect(filters.get('user_id')).toBe(`eq.${owner}`); expect(filters.get('id')).toBe(`eq.${target.id}`); expect(filters.get('template_id')).toBe(`eq.${target.template}`);
      let failing = true; const pages: string[] = [];
      await page.route('**/rest/v1/saves?**', async (route) => {
        const url = new URL(route.request().url());
        if (route.request().method() === 'GET' && url.searchParams.has('or') && url.searchParams.get('select') === 'id,template_id,created_at,template:quest_templates(title)') {
          pages.push(url.toString()); if (failing) { await route.abort('failed'); return; }
        }
        await route.fallback();
      });
      const more = manager.getByRole('button', { name: 'load more saved bookmarks', exact: true });
      await more.click(); await expect(manager.getByText('couldn’t load more saved quests — try again.', { exact: true })).toBeVisible();
      await expect(manager.getByRole('group')).toHaveCount(29);
      failing = false; await more.click();
      await expect(manager.getByRole('group')).toHaveCount(35); await expect(more).toHaveCount(0);
      await expect(manager.getByText(bookmarks[34].title, { exact: true })).toBeVisible();
      expect(new Set(pages).size).toBe(1); expect(new URL(pages[0]).searchParams.get('or')).toContain('.654321');
      expect(history).toBe(localSql(`select jsonb_build_object('posts',count(*),'ordinals',sum(completion_ordinal)) from public.posts where id in (${postIDs});`));
      expect(localSql(`select count(*) from public.saves where user_id=${quote(author)} and template_id=${quote(target.template)};`)).toBe('1');
      await manager.getByRole('button', { name: 'go back', exact: true }).click();
      await expect(page.getByRole('tab', { name: 'saved', exact: true })).toHaveAttribute('aria-selected', 'true');
      await expect(saved.getByRole('button', { name: scenario.quests[0].title, exact: true })).toBeVisible();
    } finally { cleanup(); }
  });
}

test('lost confirmation retries only the old bookmark after another tab explicitly resaves the quest', async ({ page, request, scenario }) => {
  await signInThroughSave(page, request, scenario);
  const owner = localSql(`select id from auth.users where email=${quote(scenario.email)};`);
  const quest = scenario.quests[0];
  const old = localSql(`update public.saves set created_at='2025-09-10T12:00:00Z' where user_id=${quote(owner)} and template_id=${quote(quest.templateId)} returning id;`);
  await page.goto('/you'); await page.getByRole('tab', { name: 'saved', exact: true }).click();
  await expect(page.getByRole('tabpanel', { name: 'saved quests', exact: true })).toBeInViewport({ ratio: 0.9 });
  await page.getByRole('button', { name: 'manage saved quests', exact: true }).click();
  const manager = page.getByRole('region', { name: 'saved bookmark manager', exact: true });
  await expect(manager.getByText('SAVED · 10 SEPT 2025', { exact: true })).toBeVisible();
  const deletes: string[] = []; let failReadback = true;
  await page.route('**/rest/v1/saves?**', async (route) => {
    const url = new URL(route.request().url());
    if (route.request().method() === 'DELETE') deletes.push(url.toString());
    if (route.request().method() === 'GET' && url.searchParams.get('select') === 'created_at' && failReadback) { await route.abort('failed'); return; }
    await route.continue();
  });
  const remove = manager.getByRole('button', { name: `remove ${quest.title} from saved`, exact: true });
  await remove.click(); await remove.click();
  await expect(manager.getByText('couldn’t confirm removal — try again.', { exact: true })).toBeVisible();
  expect(localSql(`select count(*) from public.saves where id=${quote(old)};`)).toBe('0');
  const other = await page.context().newPage();
  try {
    await other.goto(`http://127.0.0.1:8082/quest/${quest.id}`);
    const body = other.getByText(quest.title, { exact: true }).locator('..');
    await expect(body.getByRole('button', { name: 'save it', exact: true })).toHaveText('save it');
    await body.getByRole('button', { name: 'save it', exact: true }).click();
    await expect(body.getByRole('button', { name: 'save it', exact: true })).toHaveText('saved');
    const newer = JSON.parse(localSql(`select json_build_object('id',id,'createdAt',created_at) from public.saves where user_id=${quote(owner)} and template_id=${quote(quest.templateId)};`));
    expect(newer.id).not.toBe(old);
    failReadback = false; await remove.click();
    await expect(manager.getByText('couldn’t confirm removal — try again.', { exact: true })).toHaveCount(0);
    await expect(manager.getByRole('group')).toHaveCount(1);
    await expect(manager.getByText(quest.title, { exact: true })).toBeVisible();
    await expect(manager.getByText('SAVED · 10 SEPT 2025', { exact: true })).toHaveCount(0);
    await expect(manager.getByText('NOTHING SAVED', { exact: true })).toHaveCount(0);
    expect(deletes).toEqual([deletes[0], deletes[0]]); expect(new URL(deletes[0]).searchParams.get('id')).toBe(`eq.${old}`);
    expect(JSON.parse(localSql(`select json_build_object('id',id,'createdAt',created_at) from public.saves where user_id=${quote(owner)} and template_id=${quote(quest.templateId)};`))).toEqual(newer);
  } finally { await other.close(); }
});
