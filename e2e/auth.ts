import type { APIRequestContext, Page } from '@playwright/test';
import { expect } from '@playwright/test';

/** Real first-time email OTP + handle onboarding, through the save intent. */
export async function signInThroughSave(page: Page, request: APIRequestContext,
  scenario: { email: string; handle: string; quests: { title: string; caption: string }[] }) {
  await page.goto('/');
  await page.getByRole('button', { name: scenario.quests[0].caption, exact: true }).first().click();
  // The carousel also mounts neighbouring quests. Never select their offscreen save buttons.
  const quest = page.getByText(scenario.quests[0].title, { exact: true }).locator('..');
  await quest.getByRole('button', { name: 'save it', exact: true }).click();
  await completeEmailOnboarding(page, request, scenario);
  await expect(quest.getByRole('button', { name: 'save it', exact: true })).toHaveText('saved');
}

/** Complete the actual email-code and handle steps on the currently open auth surface. */
export async function completeEmailOnboarding(page: Page, request: APIRequestContext,
  scenario: { email: string; handle: string }) {
  await page.getByRole('textbox', { name: 'your email' }).fill(scenario.email);
  await page.getByRole('button', { name: 'send me a code' }).click();
  await expect(page.getByRole('textbox', { name: '6-digit code' })).toBeVisible();
  let token = '';
  await expect.poll(async () => {
    const mailbox = await (await request.get('http://127.0.0.1:54324/api/v1/messages?limit=200')).json();
    const hit = mailbox.messages?.find((message: { To: { Address: string }[] }) =>
      message.To?.some((to) => to.Address.toLowerCase() === scenario.email));
    if (!hit) return false;
    const message = await (await request.get(`http://127.0.0.1:54324/api/v1/message/${hit.ID}`)).json();
    token = `${message.Text ?? ''} ${(message.HTML ?? '').replace(/<[^>]+>/g, ' ')}`.match(/\b(\d{6})\b/)?.[1] ?? '';
    return token.length === 6;
  }).toBe(true);
  await page.getByRole('textbox', { name: '6-digit code' }).fill(token);
  await page.getByRole('button', { name: 'let me in' }).click();
  await page.getByRole('textbox', { name: 'your handle' }).fill(scenario.handle);
  await page.getByRole('button', { name: 'claim it' }).click();
}
