import { test, expect, localSql, quote } from './fixtures';
import { completeEmailOnboarding } from './auth';

test('a first sign-in through a cold log link keeps handle onboarding until it finishes', async ({ page, request, scenario }) => {
  await page.goto('/you');
  await expect(page.getByText('open your log', { exact: true })).toBeVisible();
  await completeEmailOnboarding(page, request, scenario);
  await expect(page.getByText(`@${scenario.handle}`, { exact: true })).toBeVisible();
  expect(localSql(`select handle from public.users u join auth.users a on a.id=u.id
    where a.email=${quote(scenario.email)};`)).toBe(scenario.handle);
  await page.reload();
  await expect(page.getByText(`@${scenario.handle}`, { exact: true })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'your email' })).toHaveCount(0);
});
