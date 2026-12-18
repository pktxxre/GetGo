-- pgTAP for 026_analytics (T19). Acceptance: the three kill/continue numbers are queryable with a
-- real visitor denominator, and the instrument can't be read or skewed by the people it measures.
--
-- The two failure modes worth the most here are both silent:
--   · `nulls not distinct` missing on the uniqueness key → every anonymous visit counts as a new
--     visitor, the denominator explodes, and the gate reads as a failure that never happened.
--   · a select policy (or execute on PUBLIC) appearing later → the visitor→account map leaks.

begin;
select plan(17);

-- Baselines first, before this test inserts anything. `supabase/seed.sql` is committed data that a
-- rollback doesn't remove, so asserting an absolute count here would wire the test to the seed's
-- current size and break the next time a demo post is added (the same fragility 002 was fixed
-- for). Every number below is therefore a delta.
create temporary table baseline on commit drop as
  select visitors, savers, posters, posts_total from public.funnel_metrics(7);

insert into auth.users (id, instance_id, email) values
  ('44444444-4444-4444-4444-444444444444', '00000000-0000-0000-0000-000000000000', 'saver@getgo.test'),
  ('55555555-5555-5555-5555-555555555555', '00000000-0000-0000-0000-000000000000', 'poster@getgo.test'),
  ('77777777-7777-7777-7777-777777777777', '00000000-0000-0000-0000-000000000000', 'lurker@getgo.test');

select has_table('public', 'analytics_events', 'public.analytics_events exists');

-- ── a cold visitor (no account at all) can record an arrival ──────────────────────────────────
set local role anon;
select lives_ok(
  $$ insert into public.analytics_events (visitor_id, kind, source, platform)
     values ('a1000000-0000-0000-0000-000000000000', 'visit', 'tiktok-1', 'web') $$,
  'a cold anonymous visitor can record a visit — they are the denominator'
);

-- The silent one: the same anonymous visitor again, same day. user_id is NULL on both rows, so
-- without `nulls not distinct` this second insert succeeds and one person becomes two visitors.
select throws_ok(
  $$ insert into public.analytics_events (visitor_id, kind, source, platform)
     values ('a1000000-0000-0000-0000-000000000000', 'visit', 'tiktok-1', 'web') $$,
  '23505', null,
  'one visit per visitor per day: a refresh does not mint a second visitor (nulls not distinct)'
);

-- anon cannot attribute an event to somebody's account (auth.uid() is null for anon).
select throws_ok(
  $$ insert into public.analytics_events (visitor_id, kind, user_id)
     values ('a1000000-0000-0000-0000-000000000000', 'identify',
             '44444444-4444-4444-4444-444444444444') $$,
  '42501', null,
  'anon cannot attribute an event to an account'
);

-- The instrument is write-only to the people it measures.
select is(
  (select count(*)::int from public.analytics_events),
  0,
  'anon cannot read the funnel back — no select policy'
);
reset role;
reset request.jwt.claims;

-- ── a signed-in client may link only its own account ──────────────────────────────────────────
set local role authenticated;
set local request.jwt.claims to '{"sub":"44444444-4444-4444-4444-444444444444"}';
select lives_ok(
  $$ insert into public.analytics_events (visitor_id, kind, user_id)
     values ('a1000000-0000-0000-0000-000000000000', 'identify',
             '44444444-4444-4444-4444-444444444444') $$,
  'a signed-in visitor can link itself to its own account'
);
select throws_ok(
  $$ insert into public.analytics_events (visitor_id, kind, user_id)
     values ('a1000000-0000-0000-0000-000000000000', 'identify',
             '55555555-5555-5555-5555-555555555555') $$,
  '42501', null,
  'a client cannot link a visitor to someone else’s account'
);
select is(
  (select count(*)::int from public.analytics_events),
  0,
  'a signed-in visitor cannot read the funnel back either'
);

-- Append-only: actually try to rewrite and erase the trail, then check as the owner that the row
-- survived. (Counting rows as this role proves nothing — with no select policy it reads 0 either
-- way.) A missing grant and a missing policy are both a pass; only a row that changed fails.
do $$
begin
  update public.analytics_events set user_id = null
    where visitor_id = 'a1000000-0000-0000-0000-000000000000';
  delete from public.analytics_events
    where visitor_id = 'a1000000-0000-0000-0000-000000000000';
exception when insufficient_privilege then null;
end $$;
reset role;
reset request.jwt.claims;
select is(
  (select count(*)::int from public.analytics_events
    where visitor_id = 'a1000000-0000-0000-0000-000000000000'
      and kind = 'identify'
      and user_id = '44444444-4444-4444-4444-444444444444'),
  1,
  'append-only: a visitor’s update and delete both leave their trail untouched'
);

-- ── funnel_metrics is service-role only ───────────────────────────────────────────────────────
select ok(
  not has_function_privilege('anon', 'public.funnel_metrics(int)', 'execute'),
  'anon cannot execute funnel_metrics — a definer function reads past RLS'
);
select ok(
  not has_function_privilege('authenticated', 'public.funnel_metrics(int)', 'execute'),
  'authenticated cannot execute funnel_metrics'
);
select ok(
  has_function_privilege('service_role', 'public.funnel_metrics(int)', 'execute'),
  'service_role can execute funnel_metrics'
);

-- ── the numbers themselves ────────────────────────────────────────────────────────────────────
-- Three visitors arrive. a1 is already linked to 4444 (above). Link a2 → 5555; a3 stays a lurker.
insert into public.analytics_events (visitor_id, kind) values
  ('a2000000-0000-0000-0000-000000000000', 'visit'),
  ('a3000000-0000-0000-0000-000000000000', 'visit');
insert into public.analytics_events (visitor_id, kind, user_id) values
  ('a2000000-0000-0000-0000-000000000000', 'identify', '55555555-5555-5555-5555-555555555555');

-- 4444 saved something; 5555 posted something. (A save targets a template, so mint one.)
insert into public.quest_templates (id, slug, title, origin)
  values ('c1000000-0000-0000-0000-000000000000', 'test-quest', 'test quest', 'curated');
insert into public.saves (user_id, template_id)
  values ('44444444-4444-4444-4444-444444444444', 'c1000000-0000-0000-0000-000000000000');
insert into public.posts (id, user_id, visibility)
  values ('b1000000-0000-0000-0000-000000000000', '55555555-5555-5555-5555-555555555555', 'public');
-- A soft-deleted post must not count toward the volume gate.
insert into public.posts (id, user_id, visibility, deleted_at)
  values ('b2000000-0000-0000-0000-000000000000', '55555555-5555-5555-5555-555555555555',
          'public', now());

select is(
  (select visitors from public.funnel_metrics(7))::int - (select visitors from baseline)::int, 3,
  'visitors counts each distinct visitor once — including the lurker who never signed up'
);
select is(
  (select savers from public.funnel_metrics(7))::int - (select savers from baseline)::int, 1,
  'savers counts visitors linked to an account with a real save row, not the lurker'
);
select is(
  (select posters from public.funnel_metrics(7))::int - (select posters from baseline)::int, 0,
  'a poster who never saved is not a saver-to-poster conversion (029)'
);
-- Two posts went in, one of them soft-deleted; only the live one may move the volume gate.
select is(
  (select posts_total from public.funnel_metrics(7))::int - (select posts_total from baseline)::int, 1,
  'posts_total counts real posts and ignores a soft-deleted one'
);

-- Gate #2 is the share OF SAVERS who post. The disjoint saver/poster above is not a conversion;
-- once the posting account also saves, it belongs to that cohort (regardless of action order).
insert into public.saves (user_id, template_id)
  values ('55555555-5555-5555-5555-555555555555', 'c1000000-0000-0000-0000-000000000000');
select is(
  (select posters from public.funnel_metrics(7))::int - (select posters from baseline)::int, 1,
  'an account that both saved and posted after arrival counts as a posting saver'
);

select * from finish();
rollback;
