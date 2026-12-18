import { test as base, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

const projectId = /^project_id\s*=\s*"([a-zA-Z0-9_-]+)"/m.exec(
  readFileSync('supabase/config.toml', 'utf8'),
)?.[1];
if (!projectId) throw new Error('Cannot identify the workspace-local Supabase container.');

// Privileged SQL is fixture setup/cleanup only. Browser actions use the real app and its RLS.
export function localSql(statement: string): string {
  return execFileSync('docker', ['exec', '-i', `supabase_db_${projectId}`, 'psql',
    '-U', 'postgres', '-d', 'postgres', '-qAt', '-v', 'ON_ERROR_STOP=1'], {
    input: statement, encoding: 'utf8', timeout: 15_000, stdio: ['pipe', 'pipe', 'pipe'],
  }).trim();
}

export const quote = (value: string) => `'${value.replace(/'/g, "''")}'`;
// A synthetic 1px image, not scraped content. Only image bytes are supplied by the test.
export const photo = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0e8AAAAASUVORK5CYII=',
  'base64',
);

type Scenario = {
  email: string;
  handle: string;
  quests: { id: string; templateId: string; title: string; caption: string }[];
};

export const test = base.extend<{ scenario: Scenario }>({
  scenario: async ({ page, request }, use) => {
    const tag = randomUUID().replace(/-/g, '').slice(0, 12);
    const author = randomUUID();
    const scenario: Scenario = {
      email: `smoke-${tag}@getgo.test`,
      handle: `qa_${tag}`,
      quests: Array.from({ length: 6 }, (_, index) => ({
        id: randomUUID(), templateId: randomUUID(),
        title: `smoke quest ${tag} ${index}`,
        caption: `a quiet corner of london, smoke ${tag} ${index}`,
      })),
    };
    const imageURL = 'https://e2e.getgo.test/photo.png';
    await page.route(imageURL, (route) => route.fulfill({ contentType: 'image/png', body: photo }));
    localSql(`begin;
      insert into auth.users(id,instance_id,email) values
        (${quote(author)},'00000000-0000-0000-0000-000000000000',${quote(`seed-${tag}@getgo.test`)});
      update public.users set handle=${quote(`seed_${tag}`)} where id=${quote(author)};
      ${scenario.quests.map((quest, index) => `
        insert into public.quest_templates(id,slug,title,origin) values
          (${quote(quest.templateId)},${quote(quest.id)},${quote(quest.title)},'curated');
        insert into public.posts(id,user_id,template_id,title,caption,visibility,completion_ordinal,created_at)
          values (${quote(quest.id)},${quote(author)},${quote(quest.templateId)},${quote(quest.title)},
            ${quote(quest.caption)},'public',1,now()-interval '${index} seconds');
        insert into public.post_photos(post_id,storage_path,idx,width,height)
          values (${quote(quest.id)},${quote(imageURL)},0,1,1);
      `).join('\n')}
      commit;`);
    try {
      await use(scenario);
    } finally {
      // Remove upload bytes via Storage's API before deleting the test account's DB fixtures.
      const session = await page.evaluate(() => {
        for (const key of Object.keys(localStorage)) {
          if (!key.startsWith('sb-') || !key.endsWith('-auth-token')) continue;
          try { return JSON.parse(localStorage.getItem(key)!); } catch { /* not a session */ }
        }
        return null;
      }).catch(() => null);
      const paths: string[] = JSON.parse(localSql(`select coalesce(json_agg(name),'[]')
        from storage.objects where bucket_id='photos' and (storage.foldername(name))[1] in
          (select id::text from auth.users where email=${quote(scenario.email)});`));
      if (paths.length) {
        if (!session?.access_token) throw new Error('Missing local test session for upload cleanup.');
        const response = await request.delete('http://127.0.0.1:54321/storage/v1/object/photos', {
          headers: { apikey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY!,
            Authorization: `Bearer ${session.access_token}` },
          data: { prefixes: paths },
        });
        expect(response.ok(), 'test upload cleanup').toBe(true);
        expect(localSql(`select count(*) from storage.objects where bucket_id='photos'
          and name in (${paths.map(quote).join(',')});`), 'test uploads removed from Storage').toBe('0');
      }
      const visitor = await page.evaluate(() => localStorage.getItem('getgo.visitor_id')).catch(() => null);
      localSql(`begin;
        delete from public.analytics_events where user_id in
          (select id from auth.users where email=${quote(scenario.email)})
          ${visitor && /^[0-9a-f-]{36}$/i.test(visitor) ? `or visitor_id=${quote(visitor)}` : ''};
        delete from auth.users where id=${quote(author)} or email=${quote(scenario.email)};
        delete from public.quest_templates where id in
          (${scenario.quests.map((quest) => quote(quest.templateId)).join(',')});
        commit;`);
    }
  },
});

export { expect };
