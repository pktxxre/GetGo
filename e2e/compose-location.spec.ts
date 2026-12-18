import type { Page } from '@playwright/test';
import { test, expect, localSql, quote, photo } from './fixtures';
import { signInThroughSave } from './auth';

async function prepare(page: Page, title: string) {
  await page.goto('/compose');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'choose a photo', exact: true }).click();
  await (await chooser).setFiles({ name: 'location-fixture.png', mimeType: 'image/png', buffer: photo });
  await page.getByRole('textbox', { name: 'quest name' }).fill(title);
  await page.getByRole('textbox', { name: 'caption', exact: true }).fill('optional location, real private post');
  await page.getByRole('button', { name: 'PRIVATE', exact: true }).click();
}

async function submit(page: Page, email: string, expected: { lat: number | null; lon: number | null; neighbourhood: null }, total: number) {
  await page.getByRole('button', { name: 'post it', exact: true }).click();
  await expect(page).toHaveURL(/\/quest\/[0-9a-f-]{36}$/);
  const id = page.url().split('/').at(-1)!;
  const stored = JSON.parse(localSql(`select jsonb_build_object(
    'lat',extensions.st_y(p.geog::extensions.geometry),'lon',extensions.st_x(p.geog::extensions.geometry),
    'neighbourhood',p.neighbourhood,'visibility',p.visibility,
    'photos',(select count(*) from public.post_photos where post_id=p.id),
    'posts',(select count(*) from public.posts where user_id=u.id),
    'xp',(select sum(delta) from public.xp_ledger where user_id=u.id))
    from public.posts p join auth.users u on u.id=p.user_id where p.id=${quote(id)} and u.email=${quote(email)};`));
  expect(stored).toEqual({ ...expected, visibility: 'private', photos: 1, posts: total, xp: total * 50 });
}

test('denied compose location remains optional through a real private post', async ({ page, request, scenario }) => {
  await signInThroughSave(page, request, scenario);
  await page.context().grantPermissions([]);
  expect(await page.evaluate(async () => (await navigator.permissions.query({ name: 'geolocation' })).state)).toBe('denied');
  await prepare(page, `location denied ${scenario.handle}`);
  await page.getByRole('button', { name: 'add location', exact: true }).click();
  await expect(page.getByText('location is off — turn it on in settings, or post without it.', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'clear location', exact: true })).toHaveCount(0);
  await submit(page, scenario.email, { lat: null, lon: null, neighbourhood: null }, 1);
});

test('explicit capture uses fresh browser coordinates; clearing removes them from the next post', async ({ page, request, scenario }) => {
  await signInThroughSave(page, request, scenario);
  await page.context().grantPermissions(['geolocation']);
  await page.context().setGeolocation({ latitude: 51.5, longitude: -0.07 });
  await page.addInitScript(() => {
    (window as any).__captureOptions = [];
    const original = navigator.geolocation.getCurrentPosition.bind(navigator.geolocation);
    navigator.geolocation.getCurrentPosition = (ok, fail, options) => {
      (window as any).__captureOptions.push(options);
      return original(ok, fail, options);
    };
  });
  await prepare(page, `location fresh ${scenario.handle}`);
  expect(await page.evaluate(() => (window as any).__captureOptions.length)).toBe(0);
  await page.getByRole('button', { name: 'add location', exact: true }).click();
  await expect(page.getByRole('button', { name: 'clear location', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'clear location', exact: true }).click();
  await page.context().setGeolocation({ latitude: 51.51, longitude: -0.11 });
  await page.getByRole('button', { name: 'add location', exact: true }).click();
  await expect(page.getByRole('button', { name: 'clear location', exact: true })).toBeVisible();
  const options = await page.evaluate(() => (window as any).__captureOptions);
  expect(options).toHaveLength(2);
  expect(options.every((option: PositionOptions) => option.maximumAge === 0)).toBe(true);
  // Expo's web reverse-geocoder is unavailable. Real GPS must still reach the real RPC.
  await submit(page, scenario.email, { lat: 51.51, lon: -0.11, neighbourhood: null }, 1);
  await prepare(page, `location cleared ${scenario.handle}`);
  expect(await page.evaluate(() => (window as any).__captureOptions.length)).toBe(0);
  await page.getByRole('button', { name: 'add location', exact: true }).click();
  await expect(page.getByRole('button', { name: 'clear location', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'clear location', exact: true }).click();
  await expect(page.getByRole('button', { name: 'add location', exact: true })).toBeVisible();
  await submit(page, scenario.email, { lat: null, lon: null, neighbourhood: null }, 2);
});
