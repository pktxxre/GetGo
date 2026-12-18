import { test, expect, localSql, quote } from './fixtures';
import { signInThroughSave } from './auth';

for (const lost of ['write response', 'date confirmation'] as const) {
  test(`saved stamp retains the stored date and retries a lost ${lost} without redating`, async ({ page, request, scenario }, info) => {
    await signInThroughSave(page, request, scenario);
    const quest = scenario.quests[0];
    const owner = `user_id=(select id from auth.users where email=${quote(scenario.email)}) and template_id=${quote(quest.templateId)}`;
    const savedAt = () => localSql(`select created_at from public.saves where ${owner};`);
    // Only this disposable bookmark is backdated, to distinguish its history from today's UI.
    localSql(`update public.saves set created_at='2025-08-12T12:00:00Z' where ${owner};`);
    await page.reload();
    const body = page.getByText(quest.title, { exact: true }).locator('..');
    await expect(body.getByText('SAVED · 12 AUG', { exact: true })).toBeVisible();
    await expect(body.getByLabel('saved 12 AUG', { exact: true })).toBeVisible();
    await page.reload();
    await expect(body.getByText('SAVED · 12 AUG', { exact: true })).toBeVisible();
    if (info.project.name === 'mobile-web' && lost === 'date confirmation') {
      await body.getByText('SAVED · 12 AUG', { exact: true }).scrollIntoViewIfNeeded();
      await page.screenshot({ path: '.context/save-date-persisted.png', fullPage: true });
    }
    await body.getByRole('button', { name: 'remove from saved', exact: true }).click();
    await body.getByRole('button', { name: 'remove from saved', exact: true }).click();
    await expect(body.getByText(/^SAVED · /)).toHaveCount(0);
    expect(savedAt()).toBe('');

    let posted = false;
    let dropped = false;
    let retrying = false;
    await page.route('**/rest/v1/saves?**', async (route) => {
      if (route.request().method() === 'POST') {
        posted = true;
        if (!dropped && lost === 'write response') {
          expect((await route.fetch()).ok()).toBe(true);
          dropped = true;
          await route.abort('failed');
          return;
        }
      } else if (posted && !retrying && lost === 'date confirmation' && route.request().method() === 'GET') {
        // The installed PostgREST client automatically retries GETs. Keep the connection
        // unavailable until the user explicitly retries, rather than failing just one GET.
        dropped = true;
        await route.abort('failed');
        return;
      }
      await route.continue();
    });
    await body.getByRole('button', { name: 'save it', exact: true }).click();
    await expect(body.getByText('couldn’t save — give it another go.', { exact: true })).toBeVisible();
    expect(dropped).toBe(true);
    const committedDate = savedAt();
    expect(committedDate).not.toBe('');
    expect(committedDate).not.toContain('2025-08-12');
    await expect(body.getByText(/^SAVED · /)).toHaveCount(0); // no invented date while uncertain
    retrying = true;
    await body.getByRole('button', { name: 'save it', exact: true }).click();
    await expect(body.getByRole('button', { name: 'save it', exact: true })).toHaveText('saved');
    expect(savedAt()).toBe(committedDate); // duplicate upsert didn't reset created_at
    expect(localSql(`select count(*) from public.saves where ${owner};`)).toBe('1');
    const expectedDate = await page.evaluate((timestamp) => new Date(timestamp).toLocaleDateString('en-GB', {
      day: 'numeric', month: 'short',
    }).toUpperCase(), committedDate);
    await expect(body.getByText(`SAVED · ${expectedDate}`, { exact: true })).toBeVisible();
    await page.reload();
    await expect(body.getByText(`SAVED · ${expectedDate}`, { exact: true })).toBeVisible();
    expect(savedAt()).toBe(committedDate);
  });
}
