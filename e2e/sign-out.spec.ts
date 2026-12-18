import { test, expect } from './fixtures';
import { signInThroughSave } from './auth';

for (const dropped of ['before', 'after'] as const) {
  test(`failed sign-out stays retryable with the response lost ${dropped} commit`, async ({ page, request, scenario }, info) => {
    await signInThroughSave(page, request, scenario);
    await page.goto('/settings');
    await expect(page.getByText(scenario.email, { exact: true })).toBeVisible();
    let failing = true;
    let attempts = 0;
    await page.route('**/auth/v1/logout**', async (route) => {
      attempts++;
      if (failing) {
        if (dropped === 'after') expect((await route.fetch()).ok()).toBe(true);
        await route.abort('failed');
      } else await route.continue();
    });
    await page.getByRole('button', { name: 'sign out', exact: true }).click();
    await expect(page.getByText('couldn’t sign out — give it another go.', { exact: true })).toBeVisible();
    await expect(page).toHaveURL(/\/settings$/);
    await expect(page.getByText(scenario.email, { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'sign out', exact: true })).toBeEnabled();
    expect(attempts).toBeGreaterThan(0);
    if (info.project.name === 'mobile-web' && dropped === 'before') {
      await page.screenshot({ path: '.context/sign-out-retry.png', fullPage: true });
    }
    failing = false;
    await page.getByRole('button', { name: 'sign out', exact: true }).click();
    await expect(page).toHaveURL((url) => url.pathname === '/');
    const stillPersisted = await page.evaluate(() => Object.keys(localStorage).some((key) => {
      if (!key.startsWith('sb-') || !key.endsWith('-auth-token')) return false;
      try { return Boolean(JSON.parse(localStorage.getItem(key) ?? 'null')?.access_token); }
      catch { return false; }
    }));
    expect(stillPersisted).toBe(false);
    // A cold reload must not restore the identity we just signed out of.
    await page.goto('/settings');
    await expect(page).toHaveURL((url) => url.pathname === '/');
    await expect(page.getByText(scenario.email, { exact: true })).toHaveCount(0);
  });
}
