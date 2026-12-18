import { test, expect, localSql, quote } from './fixtures';

for (const kind of ['new', 'returning'] as const) {
  test(`verified ${kind} sign-in retries a failed profile read without replaying its code or losing save intent`, async ({ page, request, scenario }) => {
    let verified = false;
    let failing = true;
    let faults = 0;
    let sends = 0;
    let verifies = 0;
    let claims = 0;
    page.on('request', (req) => {
      const path = new URL(req.url()).pathname;
      if (path === '/auth/v1/otp' && req.method() === 'POST') sends++;
      if (path === '/rest/v1/users' && req.method() === 'PATCH') claims++;
    });
    await page.route('**/auth/v1/verify', async (route) => {
      verifies++;
      const response = await route.fetch();
      expect(response.ok()).toBe(true);
      // Returning-profile fixture, not an app claim or fabricated auth response.
      if (kind === 'returning') localSql(`update public.users set handle=${quote(scenario.handle)}
        where id=(select id from auth.users where email=${quote(scenario.email)});`);
      verified = true;
      await route.fulfill({ response });
    });
    await page.route(kind === 'new' ? '**/rest/v1/users?**' : '**/auth/v1/user', async (route) => {
      const url = new URL(route.request().url());
      const profile = kind === 'returning' || url.searchParams.get('select') === 'handle';
      if (verified && failing && profile && route.request().method() === 'GET') {
        faults++;
        await route.fulfill({ status: kind === 'new' ? 401 : 503, contentType: 'application/json',
          body: JSON.stringify({ code: 'LOCAL_QA_PROFILE', message: 'local QA profile unavailable' }) });
      } else await route.continue();
    });
    await page.goto(`/quest/${scenario.quests[0].id}`);
    const quest = page.getByText(scenario.quests[0].title, { exact: true }).locator('..');
    await quest.getByRole('button', { name: 'save it', exact: true }).click();
    await page.getByRole('textbox', { name: 'your email' }).fill(scenario.email);
    await page.getByRole('button', { name: 'send me a code', exact: true }).click();
    await expect(page.getByRole('textbox', { name: '6-digit code' })).toBeVisible();
    let otp = '';
    await expect.poll(async () => {
      const mailbox = await (await request.get('http://127.0.0.1:54324/api/v1/messages?limit=200')).json();
      const hit = mailbox.messages?.find((m: any) => m.To?.some((to: any) => to.Address.toLowerCase() === scenario.email));
      if (!hit) return false;
      const message = await (await request.get(`http://127.0.0.1:54324/api/v1/message/${hit.ID}`)).json();
      otp = `${message.Text ?? ''} ${(message.HTML ?? '').replace(/<[^>]+>/g, ' ')}`.match(/\b(\d{6})\b/)?.[1] ?? '';
      return otp.length === 6;
    }).toBe(true);
    await page.getByRole('textbox', { name: '6-digit code' }).fill(otp);
    await page.getByRole('button', { name: 'let me in', exact: true }).click();
    const error = page.getByText('your code worked, but we couldn’t load your profile. try again.', { exact: true });
    await expect(error).toBeVisible();
    await expect(page.getByText('that code didn’t match. check it, or send a new one.', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('textbox', { name: '6-digit code' })).toHaveCount(0);
    await expect(page.getByRole('textbox', { name: 'your handle' })).toHaveCount(0);
    expect(localSql(`select count(*) from public.saves where user_id=(select id from auth.users where email=${quote(scenario.email)});`)).toBe('0');
    const retry = page.getByRole('button', { name: 'retry profile', exact: true });
    const firstFaults = faults;
    await retry.click(); // A second failed read must still not consume another OTP.
    await expect.poll(() => faults).toBeGreaterThan(firstFaults);
    await expect(error).toBeVisible();
    await expect(retry).toBeEnabled();
    expect([sends, verifies, claims]).toEqual([1, 1, 0]);
    failing = false;
    await retry.click();
    if (kind === 'new') {
      await page.getByRole('textbox', { name: 'your handle' }).fill(scenario.handle);
      await page.getByRole('button', { name: 'claim it', exact: true }).click();
    }
    await expect(quest.getByRole('button', { name: 'save it', exact: true })).toHaveText('saved');
    expect([sends, verifies, claims]).toEqual([1, 1, kind === 'new' ? 1 : 0]);
    expect(localSql(`select handle from public.users where id=(select id from auth.users where email=${quote(scenario.email)});`)).toBe(scenario.handle);
    expect(localSql(`select count(*) from public.saves where user_id=(select id from auth.users where email=${quote(scenario.email)});`)).toBe('1');
  });
}
