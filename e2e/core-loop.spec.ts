import { test, expect, localSql, quote, photo } from './fixtures';

test('browse → OTP onboarding → save → saved log → upload and post', async ({ page, request, scenario }, info) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const quest = scenario.quests[0];
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'home', exact: true })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: quest.caption, exact: true }).first().click();
  await expect(page).toHaveURL(new RegExp(`/quest/${quest.id}`));
  await expect(page.getByText(quest.title, { exact: true })).toBeVisible();
  const questBody = page.getByText(quest.title, { exact: true }).locator('..');
  await questBody.getByRole('button', { name: 'save it', exact: true }).click();
  await expect(page.getByText('save it to your log', { exact: true })).toBeVisible();
  await page.getByRole('textbox', { name: 'your email' }).fill(scenario.email);
  await page.getByRole('button', { name: 'send me a code' }).click();
  await expect(page.getByRole('textbox', { name: '6-digit code' })).toBeVisible();

  let token = '';
  await expect.poll(async () => {
    const response = await request.get('http://127.0.0.1:54324/api/v1/messages?limit=200');
    const mailbox = await response.json();
    const hit = mailbox.messages?.find((message: { To: { Address: string }[] }) =>
      message.To?.some((to) => to.Address.toLowerCase() === scenario.email));
    if (!hit) return false;
    const message = await (await request.get(`http://127.0.0.1:54324/api/v1/message/${hit.ID}`)).json();
    token = `${message.Text ?? ''} ${(message.HTML ?? '').replace(/<[^>]+>/g, ' ')}`.match(/\b(\d{6})\b/)?.[1] ?? '';
    return token.length === 6;
  }, { message: 'real OTP delivered to the local mail catcher' }).toBe(true);

  await page.getByRole('textbox', { name: '6-digit code' }).fill(token === '000000' ? '111111' : '000000');
  await page.getByRole('button', { name: 'let me in' }).click();
  await expect(page.getByText('that code didn’t match. check it, or send a new one.')).toBeVisible();
  await page.getByRole('textbox', { name: '6-digit code' }).fill(token);
  await page.getByRole('button', { name: 'let me in' }).click();
  await expect(page.getByRole('textbox', { name: 'your handle' })).toBeVisible();
  await page.getByRole('textbox', { name: 'your handle' }).fill(scenario.handle);
  await page.getByRole('button', { name: 'claim it' }).click();
  await expect(questBody.getByRole('button', { name: 'save it', exact: true })).toHaveText('saved');
  expect(localSql(`select count(*) from public.saves s join auth.users u on u.id=s.user_id
    where u.email=${quote(scenario.email)} and s.template_id=${quote(quest.templateId)};`)).toBe('1');

  await page.getByRole('button', { name: 'go back', exact: true }).first().click();
  await page.getByRole('tab', { name: 'you', exact: true }).click();
  await page.getByRole('tab', { name: 'saved', exact: true }).click();
  await expect(page.getByRole('button', { name: quest.title, exact: true })).toBeVisible();
  // Reload proves persisted auth and a saved row loaded from the backend, not optimistic UI.
  await page.reload();
  await expect(page.getByText(`@${scenario.handle}`, { exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'saved', exact: true }).click();
  await page.getByRole('button', { name: quest.title, exact: true }).click();
  await expect(questBody.getByRole('button', { name: 'save it', exact: true })).toHaveText('saved');
  await page.getByRole('button', { name: 'go back', exact: true }).first().click();
  await page.getByRole('button', { name: 'go back', exact: true }).click();
  await page.getByRole('tab', { name: 'post', exact: true }).click();
  await expect(page.getByRole('button', { name: 'post it', exact: true })).toBeDisabled();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'choose a photo', exact: true }).click();
  await (await chooser).setFiles({ name: 'smoke.png', mimeType: 'image/png', buffer: photo });
  await page.getByRole('textbox', { name: 'quest name' }).fill(`my smoke quest ${scenario.handle}`);
  await page.getByRole('textbox', { name: 'caption', exact: true }).fill('found a quiet corner, kept a photo.');
  await page.getByRole('button', { name: 'post it', exact: true }).click();
  await expect(page).toHaveURL(/\/quest\/[0-9a-f-]{36}$/);
  await expect(page.getByText(`my smoke quest ${scenario.handle}`, { exact: true })).toBeVisible();
  const postedId = new URL(page.url()).pathname.split('/').pop()!;
  expect(localSql(`select count(*) from public.posts p join public.post_photos ph on ph.post_id=p.id
    join auth.users u on u.id=p.user_id where p.id=${quote(postedId)} and u.email=${quote(scenario.email)}
    and ph.storage_path like u.id::text || '/%' and ph.width=1 and ph.height=1;`)).toBe('1');
  const uploaded = page.locator(`img[src*="${postedId}"]`).first();
  await expect(uploaded).toBeVisible();
  await expect.poll(() => uploaded.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
  await page.screenshot({ path: info.outputPath('completed-post.png') });
  await page.getByRole('button', { name: 'go back', exact: true }).click();
  await page.getByRole('tab', { name: 'you', exact: true }).click();
  await expect(page.getByRole('button', { name: 'found a quiet corner, kept a photo.', exact: true })).toBeVisible();
  // Regression: ISSUE-002 — settings redirected before persisted auth restored on reload.
  // Found by /qa on 2026-12-05; report: .context/qa/report.md.
  await page.getByRole('button', { name: 'settings', exact: true }).click();
  await expect(page.getByRole('button', { name: 'sign out', exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'sign out', exact: true })).toBeVisible();
  await expect(page).toHaveURL((url) => url.pathname === '/settings');
  await page.screenshot({ path: info.outputPath('restored-settings.png') });
  expect(errors).toEqual([]);
});

test('cold detail and signed-out log have working exits', async ({ page, scenario }) => {
  await page.goto(`/quest/${scenario.quests[0].id}`);
  await expect(page.getByText(scenario.quests[0].title, { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'go back', exact: true }).click();
  await expect(page).toHaveURL((url) => url.pathname === '/');
  await page.goto('/you');
  await expect(page.getByText('open your log', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'close', exact: true }).click();
  await expect(page).toHaveURL((url) => url.pathname === '/');
  await page.goto('/settings');
  await expect(page).toHaveURL((url) => url.pathname === '/');
  await page.goto('/saved');
  await expect(page).toHaveURL((url) => url.pathname === '/');
});

// Regression: ISSUE-001 — native accessibilityState was not emitted as aria-selected on web.
// Found by /qa on 2026-12-05; report: .context/qa/report.md.
test('tab scrolling settles selection and quest carousel mounts the next pages', async ({ page, scenario }) => {
  await page.goto('/');
  await page.getByRole('button', { name: scenario.quests[0].caption, exact: true }).first().evaluate((element) => {
    for (let node = element.parentElement; node; node = node.parentElement) {
      if (getComputedStyle(node).overflowX === 'auto' && node.scrollWidth > node.clientWidth * 2) {
        node.setAttribute('data-e2e-pager', 'feed');
        return;
      }
    }
    throw new Error('No horizontal feed pager found');
  });
  const feed = page.locator('[data-e2e-pager="feed"]');
  await page.getByRole('tab', { name: 'rarest', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'rarest', exact: true })).toHaveAttribute('aria-selected', 'true');
  // Selection updates before the smooth scroll finishes. Do not interrupt that transition.
  await expect.poll(() => feed.evaluate((node) => Math.abs(node.scrollLeft - 2 * node.clientWidth))).toBeLessThan(2);
  await page.mouse.move(200, 300);
  await page.mouse.wheel(-page.viewportSize()!.width, 0);
  await expect(page.getByRole('tab', { name: 'popular', exact: true })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('tab', { name: 'what’s new', exact: true }).click();
  await expect.poll(() => feed.evaluate((node) => node.scrollLeft)).toBeLessThan(2);
  await expect(page.getByRole('tab', { name: 'what’s new', exact: true })).toHaveAttribute('aria-selected', 'true');

  await page.getByRole('button', { name: scenario.quests[0].caption, exact: true }).first().click();
  await expect(page.getByText(scenario.quests[0].title, { exact: true })).toBeVisible();
  // Find the real scrollable ancestor, then drive it with browser wheel input, not a component callback.
  await page.getByText(scenario.quests[0].title, { exact: true }).evaluate((element) => {
    for (let node = element.parentElement; node; node = node.parentElement) {
      if (getComputedStyle(node).overflowX === 'auto' && node.scrollWidth > node.clientWidth * 2) {
        node.setAttribute('data-e2e-pager', 'quest');
        return;
      }
    }
    throw new Error('No horizontal quest pager found');
  });
  const pager = page.locator('[data-e2e-pager="quest"]');
  const bounds = await pager.boundingBox();
  await page.mouse.move(bounds!.x + bounds!.width / 2, bounds!.y + 250);
  for (let index = 1; index <= 3; index++) {
    await page.mouse.wheel(page.viewportSize()!.width, 0);
    await expect.poll(() => pager.evaluate((node) => Math.round(node.scrollLeft / node.clientWidth))).toBe(index);
    await expect(page.getByText(scenario.quests[index].title, { exact: true })).toBeVisible();
  }
  // The opening quest is now beyond the mounted-neighbour window.
  await expect(page.getByText(scenario.quests[0].title, { exact: true })).toHaveCount(0);
  await page.mouse.wheel(-page.viewportSize()!.width, 0);
  await expect.poll(() => pager.evaluate((node) => Math.round(node.scrollLeft / node.clientWidth))).toBe(2);
  await expect(page.getByText(scenario.quests[2].title, { exact: true })).toBeVisible();
});

test('a downward browser drag dismisses a quest at its top', async ({ page, scenario }) => {
  await page.goto('/');
  await page.getByRole('button', { name: scenario.quests[0].caption, exact: true }).first().click();
  await expect(page.getByText(scenario.quests[0].title, { exact: true })).toBeVisible();
  const width = page.viewportSize()!.width;
  await page.mouse.move(width / 2, 150);
  await page.mouse.down();
  await page.mouse.move(width / 2, 350, { steps: 15 });
  await page.mouse.up();
  await expect(page).toHaveURL((url) => url.pathname === '/');
  await expect(page.getByRole('tab', { name: 'home', exact: true })).toHaveAttribute('aria-selected', 'true');
});
