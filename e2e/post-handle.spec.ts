import { test, expect, localSql, quote, photo } from './fixtures';
import { leaveOnboardingUnfinished } from './auth';

const handleOf = (email: string) => localSql(`select coalesce(u.handle,'<null>') from public.users u
  join auth.users a on a.id=u.id where a.email=${quote(email)};`);
const postsOf = (email: string) => localSql(`select count(*) from public.posts p
  join auth.users a on a.id=p.user_id where a.email=${quote(email)};`);

async function composeAndPress(page: import('@playwright/test').Page, name: string) {
  await page.goto('/compose');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'choose a photo', exact: true }).click();
  await (await chooser).setFiles({ name: 'smoke.png', mimeType: 'image/png', buffer: photo });
  await page.getByRole('textbox', { name: 'quest name' }).fill(name);
  await page.getByRole('button', { name: 'post it', exact: true }).click();
}

test('posting from a restored session with no handle resumes onboarding first, uploading nothing', async ({ page, request, scenario }) => {
  await leaveOnboardingUnfinished(page, request, scenario);
  expect(handleOf(scenario.email)).toBe('<null>');
  let uploads = 0;
  page.on('request', (r) => { if (r.url().includes('/storage/v1/object/photos/') && r.method() === 'POST') uploads += 1; });

  await composeAndPress(page, `byline quest ${scenario.handle}`);
  await expect(page.getByRole('textbox', { name: 'your handle' })).toBeVisible();
  await page.screenshot({ path: `.context/post-handle-resume-${test.info().project.name}.png` });
  expect(uploads, 'nothing uploaded before the handle exists').toBe(0);
  expect(postsOf(scenario.email)).toBe('0');

  await page.getByRole('textbox', { name: 'your handle' }).fill(scenario.handle);
  await page.getByRole('button', { name: 'claim it' }).click();
  await expect(page).toHaveURL(/\/quest\/[0-9a-f-]{36}$/);
  await expect(page.getByText(`byline quest ${scenario.handle}`, { exact: true })).toBeVisible();
  expect(handleOf(scenario.email)).toBe(scenario.handle);
  expect(postsOf(scenario.email)).toBe('1');
});

test('the server refuses a handle-less post and the same draft posts after claiming', async ({ page, request, scenario }) => {
  await leaveOnboardingUnfinished(page, request, scenario);
  // QA injection: make the client's pre-check *believe* a handle exists, so the real
  // create_post (034) is what refuses. The database row stays NULL throughout.
  // One-shot: only compose's pre-check is faked; the resume sheet's read is real.
  let fake = true;
  await page.route('**/rest/v1/users?**', (route) => {
    if (!fake || route.request().method() !== 'GET') return route.continue();
    fake = false;
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ handle: 'qa_injected' }) });
  });
  const rpc: { id: string; status: number }[] = [];
  page.on('response', async (r) => {
    if (!r.url().endsWith('/rest/v1/rpc/create_post')) return;
    rpc.push({ id: JSON.parse(r.request().postData() ?? '{}').p_post_id, status: r.status() });
  });

  await composeAndPress(page, `refused quest ${scenario.handle}`);
  await expect(page.getByRole('textbox', { name: 'your handle' })).toBeVisible();
  expect(rpc).toHaveLength(1);
  expect(rpc[0].status).toBe(400);
  expect(postsOf(scenario.email)).toBe('0');
  await expect(page.getByText(/may have gone through/)).toHaveCount(0);

  await page.getByRole('textbox', { name: 'your handle' }).fill(scenario.handle);
  await page.getByRole('button', { name: 'claim it' }).click();
  await expect(page).toHaveURL(/\/quest\/[0-9a-f-]{36}$/);
  expect(rpc).toHaveLength(2);
  expect(rpc[1].id, 'replayed the same draft identity').toBe(rpc[0].id);
  expect(new URL(page.url()).pathname.endsWith(rpc[0].id)).toBe(true);
  expect(localSql(`select count(*) from public.post_photos where post_id=${quote(rpc[0].id)};`)).toBe('1');
  expect(localSql(`select coalesce(sum(delta),0) from public.xp_ledger x join auth.users a on a.id=x.user_id
    where a.email=${quote(scenario.email)};`)).toBe('50');
});
