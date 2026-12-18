import { test, expect, localSql, quote } from './fixtures';
import { leaveOnboardingUnfinished } from './auth';

test('a restored session with no handle can resume onboarding from its log', async ({ page, request, scenario }) => {
  await leaveOnboardingUnfinished(page, request, scenario);
  await page.goto('/you'); // cold: persisted session, no in-memory sheet
  await expect(page.getByRole('button', { name: 'pick your handle' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'your email' })).toHaveCount(0);

  await page.getByRole('button', { name: 'pick your handle' }).click();
  await page.getByRole('textbox', { name: 'your handle' }).fill(scenario.handle);
  await page.getByRole('button', { name: 'claim it' }).click();
  await expect(page.getByText(`@${scenario.handle}`, { exact: true })).toBeVisible();
  expect(localSql(`select handle from public.users u join auth.users a on a.id=u.id
    where a.email=${quote(scenario.email)};`)).toBe(scenario.handle);

  await page.reload();
  await expect(page.getByText(`@${scenario.handle}`, { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'pick your handle' })).toHaveCount(0);
});

test('a failed cold profile read is retried explicitly, not mistaken for a missing handle', async ({ page, request, scenario }) => {
  await leaveOnboardingUnfinished(page, request, scenario);
  let reads = 0;
  let failNext = true;
  await page.route('**/rest/v1/users?**', async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    reads += 1;
    if (failNext) {
      failNext = false;
      // Deliberately injected QA outage. 500, not 503: postgrest-js transparently retries GET 503s.
      return route.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"qa injected"}' });
    }
    return route.continue();
  });
  await page.goto('/you');
  await expect(page.getByText('couldn’t load your profile.', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'pick your handle' })).toHaveCount(0);
  await page.waitForTimeout(1500);
  expect(reads, 'no automatic retry').toBe(1);

  await page.getByRole('button', { name: 'retry profile' }).click();
  await expect(page.getByRole('button', { name: 'pick your handle' })).toBeVisible();
  expect(reads).toBe(2);
  expect(localSql(`select coalesce(u.handle,'<null>') from public.users u join auth.users a on a.id=u.id
    where a.email=${quote(scenario.email)};`)).toBe('<null>');
});
