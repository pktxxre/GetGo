import { test, expect, localSql, quote } from './fixtures';
import { signInThroughSave } from './auth';

for (const outcome of ['before', 'after'] as const) {
  test(`report cancellation, ${outcome}-commit response loss, retry and duplicate preserve the original report`, async ({ page, request, scenario }) => {
    await signInThroughSave(page, request, scenario);
    const post = scenario.quests[0];
    const viewer = localSql(`select id from auth.users where email=${quote(scenario.email)};`);
    const report = () => JSON.parse(localSql(`select coalesce(jsonb_agg(to_jsonb(r) order by r.id),'[]')
      from public.reports r where post_id=${quote(post.id)} and reporter_id=${quote(viewer)};`));
    const history = () => localSql(`select jsonb_build_object(
      'post',(select to_jsonb(p) from public.posts p where id=${quote(post.id)}),
      'photos',(select jsonb_agg(to_jsonb(ph) order by ph.id) from public.post_photos ph where post_id=${quote(post.id)}),
      'saves',(select jsonb_agg(to_jsonb(s) order by s.id) from public.saves s where user_id=${quote(viewer)}),
      'ratings',(select jsonb_agg(to_jsonb(r) order by r.id) from public.ratings r where post_id=${quote(post.id)}),
      'xp',(select jsonb_agg(to_jsonb(x) order by x.id) from public.xp_ledger x
        where user_id=${quote(viewer)} or user_id=(select user_id from public.posts where id=${quote(post.id)})));`);
    const originalHistory = history();
    await page.goto(`/quest/${post.id}`);
    const open = page.getByRole('button', { name: 'report this quest', exact: true });
    await open.click();
    await expect(page.getByRole('button', { name: 'send report', exact: true })).toBeDisabled();
    await page.getByRole('radio', { name: 'something else', exact: true }).click();
    await page.getByRole('textbox', { name: 'anything else', exact: true }).fill('unsent note');
    await page.getByRole('button', { name: 'close', exact: true }).click();
    expect(report()).toEqual([]);
    await open.click();
    await expect(page.getByRole('textbox', { name: 'anything else', exact: true })).toHaveValue('');
    await expect(page.getByRole('button', { name: 'send report', exact: true })).toBeDisabled();
    await page.getByRole('radio', { name: 'spam or a scam', exact: true }).click();
    const note = `original report ${scenario.handle} ${outcome}`;
    await page.getByRole('textbox', { name: 'anything else', exact: true }).fill(`  ${note}  `);
    const attempts: any[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    await page.route('**/rest/v1/reports', async (route) => {
      if (route.request().method() !== 'POST') { await route.continue(); return; }
      attempts.push(route.request().postDataJSON());
      if (attempts.length === 1) {
        await gate;
        if (outcome === 'after') expect((await route.fetch()).ok()).toBe(true);
        await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ message: 'local report reply unavailable' }) });
      } else await route.continue();
    });
    try {
      await page.getByRole('button', { name: 'send report', exact: true }).click();
      await expect.poll(() => attempts.length).toBe(1);
      await expect(page.getByRole('radio', { name: 'something else', exact: true })).toBeDisabled();
      await expect(page.getByRole('textbox', { name: 'anything else', exact: true })).not.toBeEditable();
      release();
      await expect(page.getByText('couldn’t send that — give it another go.', { exact: true })).toBeVisible();
      expect(report()).toHaveLength(outcome === 'after' ? 1 : 0);
      await expect(page.getByRole('textbox', { name: 'anything else', exact: true })).toHaveValue(`  ${note}  `);
      await page.getByRole('button', { name: 'send report', exact: true }).click();
      if (outcome === 'before') {
        await expect(page.getByText('thanks — we’ll take a look', { exact: true })).toBeVisible();
        await page.getByRole('button', { name: 'done', exact: true }).click();
      } else {
        await expect(page.getByText('you’ve already reported this one — we’re on it.', { exact: true })).toBeVisible();
        await page.getByRole('button', { name: 'close', exact: true }).click();
      }
      expect(attempts).toEqual([attempts[0], attempts[0]]);
      expect(attempts[0]).toEqual({ post_id: post.id, reporter_id: viewer, reason: 'spam', note });
      const originalReport = report();
      expect(originalReport).toHaveLength(1);
      expect(originalReport[0]).toMatchObject(attempts[0]);
      await open.click();
      await page.getByRole('radio', { name: 'something else', exact: true }).click();
      await page.getByRole('textbox', { name: 'anything else', exact: true }).fill('not an edit to the first report');
      await page.getByRole('button', { name: 'send report', exact: true }).click();
      await expect(page.getByText('you’ve already reported this one — we’re on it.', { exact: true })).toBeVisible();
      expect(report()).toEqual(originalReport); // ID, reason, note and original date cannot change.
      await page.getByRole('button', { name: 'close', exact: true }).click();
      await expect(page.getByText(post.title, { exact: true })).toBeVisible();
      expect(history()).toBe(originalHistory);
    } finally { release(); }
  });
}
