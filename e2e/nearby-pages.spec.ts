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
type Post = { id: string; title: string; caption: string; lon: number; lat: number; owner: string; visibility: string; deleted?: boolean; unlocated?: boolean; empty?: boolean };

test('a failed first Nearby read retries its chosen origin until update location is explicit', async ({ page, scenario }) => {
  localSql(`update public.posts set geog=extensions.st_setsrid(extensions.st_makepoint(-0.1,51.5),4326)::extensions.geography
    where id in (${scenario.quests.map((quest) => quote(quest.id)).join(',')});`);
  await page.context().grantPermissions(['geolocation']);
  await page.context().setGeolocation({ longitude: -0.1, latitude: 51.5 });
  await page.addInitScript(() => {
    (window as any).__nearbyGPSCalls = 0;
    const original = navigator.geolocation.getCurrentPosition.bind(navigator.geolocation);
    navigator.geolocation.getCurrentPosition = (...args) => { (window as any).__nearbyGPSCalls++; return original(...args); };
  });
  let failing = true;
  const attempts: any[] = [];
  await page.route('**/rest/v1/rpc/feed_nearby_page?**', async (route) => {
    attempts.push(route.request().postDataJSON());
    if (failing) await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ message: 'test Nearby unavailable' }) });
    else await route.continue();
  });
  await page.goto('/');
  expect(await page.evaluate(() => (window as any).__nearbyGPSCalls)).toBe(0);
  await page.getByRole('tab', { name: 'nearby', exact: true }).click();
  const panel = page.getByRole('tabpanel', { name: 'nearby', exact: true });
  await expect(panel.getByText('COULDN’T LOAD NEARBY', { exact: true })).toBeVisible();
  await expect.poll(() => panel.evaluate((element) => Math.abs(element.getBoundingClientRect().left))).toBeLessThan(1);
  await page.context().setGeolocation({ longitude: -0.2, latitude: 51.5 });
  failing = false;
  await panel.getByRole('button', { name: 'try again', exact: true }).click();
  await expect(panel.getByRole('button', { name: scenario.quests[0].caption, exact: true })).toBeVisible();
  expect(attempts.length).toBeGreaterThanOrEqual(2);
  expect(attempts.every((body) => body.p_lon === -0.1 && body.p_lat === 51.5 && body.p_after_id === null)).toBe(true);
  expect(await page.evaluate(() => (window as any).__nearbyGPSCalls)).toBe(1);
  const movedReply = page.waitForResponse((response) => response.url().includes('/rpc/feed_nearby_page?') && response.request().postDataJSON().p_lon === -0.2);
  await panel.getByRole('button', { name: 'update nearby location', exact: true }).click();
  expect((await movedReply).ok()).toBe(true);
  await expect(panel.getByRole('button', { name: scenario.quests[0].caption, exact: true })).toBeVisible();
  expect(await page.evaluate(() => (window as any).__nearbyGPSCalls)).toBe(2);
});

test('nearby continues distance ties after a deleted anchor, reuses location on retry, and refreshes the loaded window', async ({ page, request, scenario, registerCleanup }, info) => {
  await signInThroughSave(page, request, scenario);
  const author = localSql(`select user_id from public.posts where id=${quote(scenario.quests[0].id)};`);
  const viewer = localSql(`select id from auth.users where email=${quote(scenario.email)};`);
  const blockedAuthor = randomUUID();
  const make = (count: number, tag: string) => Array.from({ length: count }, (_, i): Post => ({
    id: randomUUID(), title: `nearby quest ${tag} ${i}`, caption: `nearby pages ${tag} ${i}`,
    lon: -0.1, lat: 51.5, owner: author, visibility: 'public',
  })).sort((a, b) => a.id.localeCompare(b.id));
  const visible = make(83, scenario.handle);
  // Forty-five at exactly the origin straddle the boundary. The remainder are farther away.
  for (const row of visible.slice(45)) row.lon = -0.11;
  visible[82].owner = viewer; visible[82].visibility = 'private';
  const hidden = make(5, `${scenario.handle}_hidden`);
  hidden[0].visibility = 'private'; hidden[1].deleted = true;
  hidden[2].owner = blockedAuthor; hidden[3].unlocated = true; hidden[4].empty = true;
  const newer = make(1, scenario.handle)[0]; newer.title += ' new'; newer.caption += ' new';
  // First group is exactly zero distance, so use a lower UUID to put it before the cursor.
  newer.id = '00000000-0000-0000-0000-' + randomUUID().replace(/-/g, '').slice(0, 12);
  const all = [...visible, ...hidden, newer];
  const insert = (rows: Post[]) => rows.map((row) => `
    insert into public.posts(id,user_id,title,caption,visibility,geog,deleted_at) values
      (${quote(row.id)},${quote(row.owner)},${quote(row.title)},${quote(row.caption)},${quote(row.visibility)},
       ${row.unlocated ? 'null' : row.empty ? "extensions.st_geogfromtext('POINT EMPTY')" : `extensions.st_setsrid(extensions.st_makepoint(${row.lon},${row.lat}),4326)::extensions.geography`},${row.deleted ? 'now()' : 'null'});
    insert into public.post_photos(post_id,storage_path,idx,width,height) values
      (${quote(row.id)},'https://e2e.getgo.test/photo.png',0,1,1);`).join('\n');
  const cleanup = () => localSql(`begin;
    delete from public.posts where id in (${all.map((row) => quote(row.id)).join(',')});
    delete from auth.users where id=${quote(blockedAuthor)};
    commit;`);
  registerCleanup(cleanup);
  try {
    localSql(`begin;
      insert into auth.users(id,instance_id,email) values (${quote(blockedAuthor)},'00000000-0000-0000-0000-000000000000',${quote(`nearby-block-${blockedAuthor}@getgo.test`)});
      insert into public.blocks(blocker_id,blocked_id) values (${quote(viewer)},${quote(blockedAuthor)});
      ${insert([...visible, ...hidden])} commit;`);
    await page.context().grantPermissions(['geolocation']);
    await page.context().setGeolocation({ longitude: -0.1, latitude: 51.5 });
    // Count actual browser location calls, not merely permission dialogs (grants can be cached).
    await page.addInitScript(() => {
      (window as any).__nearbyGPSCalls = 0;
      const original = navigator.geolocation.getCurrentPosition.bind(navigator.geolocation);
      navigator.geolocation.getCurrentPosition = (...args) => { (window as any).__nearbyGPSCalls++; return original(...args); };
    });
    await page.goto('/');
    expect(await page.evaluate(() => (window as any).__nearbyGPSCalls)).toBe(0);
    const rpc = (url: string) => new URL(url).pathname === '/rest/v1/rpc/feed_nearby_page';
    const replies: Promise<any>[] = [];
    page.on('response', (response) => { if (rpc(response.url()) && response.ok()) replies.push(response.json()); });
    await page.getByRole('tab', { name: 'nearby', exact: true }).click();
    const panel = page.getByRole('tabpanel', { name: 'nearby', exact: true });
    const tileName = new RegExp(`^nearby pages ${scenario.handle} `);
    await expect(panel.getByRole('button', { name: tileName })).toHaveCount(40);
    const firstRows = await replies[0];
    expect(firstRows.map((row: { id: string }) => row.id)).toEqual(visible.slice(0, 41).map((row) => row.id));
    expect(firstRows[39].geog).toMatch(/^[0-9a-f]{50}$/i);
    // The RPC can return while the four-tab jump is still crossing intermediate pages.
    // Wait for the actual panel to land before scrolling/clicking its distant footer.
    await expect(panel).toBeInViewport({ ratio: 0.9 });
    await expect.poll(() => panel.evaluate((element) => Math.abs(element.getBoundingClientRect().left))).toBeLessThan(1);
    expect(await page.evaluate(() => (window as any).__nearbyGPSCalls)).toBe(1);

    let failing = true;
    const attempts: any[] = [];
    await page.route('**/rest/v1/rpc/feed_nearby_page?**', async (route) => {
      const body = route.request().postDataJSON();
      if (body.p_after_id) {
        attempts.push(body);
        if (failing) { await route.abort('failed'); return; }
      }
      await route.continue();
    });
    // Device movement must not silently change the origin of page two.
    await page.context().setGeolocation({ longitude: -0.11, latitude: 51.5 });
    const more = panel.getByRole('button', { name: 'load more quests', exact: true });
    await panel.evaluate((element) => { element.scrollTop = element.scrollHeight; });
    await expect(more).toBeInViewport(); await more.click();
    await expect(panel.getByText('couldn’t load more quests — try again.', { exact: true })).toBeVisible();
    await expect(panel.getByRole('button', { name: tileName })).toHaveCount(40);
    if (info.project.name === 'mobile-web') {
      await panel.evaluate((element) => { element.scrollTop = element.scrollHeight; });
      await page.screenshot({ path: '.context/nearby-pages-retry.png' });
    }
    // Remove BOTH an early row and the exact boundary. Anchor lookup/offset approaches fail.
    localSql(`begin;
      update public.posts set deleted_at=now() where id in (${quote(visible[0].id)},${quote(visible[39].id)});
      ${insert([newer])} commit;`);
    failing = false;
    const secondReply = page.waitForResponse((response) => rpc(response.url()) && response.request().postDataJSON().p_after_id === visible[39].id);
    await panel.evaluate((element) => { element.scrollTop = element.scrollHeight; });
    await expect(more).toBeInViewport(); await more.click();
    expect((await (await secondReply).json()).map((row: { id: string }) => row.id)).toEqual(visible.slice(40, 81).map((row) => row.id));
    await expect(panel.getByRole('button', { name: tileName })).toHaveCount(80);
    expect(new Set(attempts.map((body) => JSON.stringify(body))).size).toBe(1);
    expect(attempts[0]).toMatchObject({ p_lon: -0.1, p_lat: 51.5, p_after_id: visible[39].id, p_after_point: firstRows[39].geog });
    expect(await page.evaluate(() => (window as any).__nearbyGPSCalls)).toBe(1);

    const target = visible[75];
    await panel.getByRole('button', { name: target.caption, exact: true }).click();
    await expect(page.getByText(target.title, { exact: true })).toBeVisible();
    const refreshOlder = page.waitForResponse((response) => rpc(response.url()) && !!response.request().postDataJSON().p_after_id);
    await page.getByRole('button', { name: 'go back', exact: true }).first().click();
    await refreshOlder;
    await expect(panel.getByRole('button', { name: tileName })).toHaveCount(80);
    await expect(panel.getByRole('button', { name: newer.caption, exact: true })).toHaveCount(1);
    await expect(panel.getByRole('button', { name: visible[39].caption, exact: true })).toHaveCount(0);
    await expect(more).toBeEnabled();
    await panel.evaluate((element) => { element.scrollTop = element.scrollHeight; });
    await expect(more).toBeInViewport(); await more.click();
    await expect(panel.getByRole('button', { name: tileName })).toHaveCount(82);
    await expect(more).toHaveCount(0);
    for (const row of hidden) await expect(panel.getByRole('button', { name: row.caption, exact: true })).toHaveCount(0);
    expect(await page.evaluate(() => (window as any).__nearbyGPSCalls)).toBe(1);
    // The older own-private completion is reachable through the actual RPC's RLS.
    await panel.getByRole('button', { name: visible[82].caption, exact: true }).click();
    await expect(page.getByText(visible[82].title, { exact: true })).toBeVisible();
    const backRefresh = page.waitForResponse((response) => rpc(response.url()) && !!response.request().postDataJSON().p_after_id);
    await page.getByRole('button', { name: 'go back', exact: true }).first().click();
    await backRefresh;
    await expect(panel.getByRole('button', { name: tileName })).toHaveCount(82);
    // Explicitly re-anchor after moving: reset to page one at the new location, not a cursor
    // from the old distance order. No live location watcher or silent reranking.
    await panel.evaluate((element) => { element.scrollTop = 0; });
    const movedReply = page.waitForResponse((response) => rpc(response.url()) && response.request().postDataJSON().p_lon === -0.11);
    await panel.getByRole('button', { name: 'update nearby location', exact: true }).click();
    const moved = await movedReply;
    expect(moved.request().postDataJSON()).toMatchObject({ p_lon: -0.11, p_lat: 51.5, p_after_id: null, p_after_point: null });
    const movedRows = await moved.json();
    expect(movedRows.slice(0, 38).map((row: { id: string }) => row.id)).toEqual(visible.slice(45).map((row) => row.id));
    await expect(panel.getByRole('button', { name: tileName })).toHaveCount(40);
    expect(await page.evaluate(() => (window as any).__nearbyGPSCalls)).toBe(2);
  } finally { cleanup(); }
});
