-- pgTAP for 027_analytics_hardening. Each case is one of the ways 026's gate could be pushed toward
-- a pass, played as an attacker, then checked against funnel_metrics.

begin;
select plan(10);

create temporary table baseline on commit drop as
  select visitors, savers, posters from public.funnel_metrics(7);

insert into auth.users (id, instance_id, email) values
  ('88888888-8888-8888-8888-888888888888', '00000000-0000-0000-0000-000000000000', 'farmer@getgo.test'),
  ('99999999-9999-9999-9999-999999999999', '00000000-0000-0000-0000-000000000000', 'oldsaver@getgo.test'),
  ('66666666-6666-6666-6666-666666666666', '00000000-0000-0000-0000-000000000000', 'leaver@getgo.test');

insert into public.quest_templates (id, slug, title, origin)
  values ('c2700000-0000-0000-0000-000000000000', 'hardening-quest', 'hardening quest', 'curated');

-- ── 3. the client can't choose the day bucket ─────────────────────────────────────────────────
set local role anon;
select throws_ok(
  $$ insert into public.analytics_events (visitor_id, kind, day)
     values (gen_random_uuid(), 'visit', current_date - 3) $$,
  '42501', null,
  'a client cannot backdate a visit into an earlier window'
);
select throws_ok(
  $$ insert into public.analytics_events (visitor_id, kind, created_at)
     values (gen_random_uuid(), 'visit', now() - interval '30 days') $$,
  '42501', null,
  'a client cannot set created_at either'
);
select lives_ok(
  $$ insert into public.analytics_events (visitor_id, kind, source, platform)
     values ('d1000000-0000-0000-0000-000000000000', 'visit', 'tiktok-9', 'web') $$,
  'the five client columns still insert'
);
reset role;

-- ── 1. one account farming visitor ids is still one saver ─────────────────────────────────────
-- 8888 saves once, then mints five fresh (visit, identify) pairs as itself.
insert into public.saves (user_id, template_id)
  values ('88888888-8888-8888-8888-888888888888', 'c2700000-0000-0000-0000-000000000000');
set local role authenticated;
set local request.jwt.claims to '{"sub":"88888888-8888-8888-8888-888888888888"}';
do $$
declare v uuid;
begin
  for i in 1..5 loop
    v := gen_random_uuid();
    insert into public.analytics_events (visitor_id, kind) values (v, 'visit');
    insert into public.analytics_events (visitor_id, kind, user_id)
      values (v, 'identify', '88888888-8888-8888-8888-888888888888');
  end loop;
end $$;
reset role;
reset request.jwt.claims;

select is(
  (select savers from public.funnel_metrics(7))::int - (select savers from baseline)::int, 1,
  'five farmed visitor ids for one account count as one saver, not five'
);
select is(
  (select visitors from public.funnel_metrics(7))::int - (select visitors from baseline)::int, 6,
  'the farmed ids only grow the denominator (5 farmed + 1 anon visit above)'
);

-- ── 2. a save from before the visit isn't a conversion ────────────────────────────────────────
-- 9999 saved 30 days ago, then arrives today through the link and signs in.
insert into public.saves (user_id, template_id, created_at)
  values ('99999999-9999-9999-9999-999999999999', 'c2700000-0000-0000-0000-000000000000',
          now() - interval '30 days');
insert into public.analytics_events (visitor_id, kind) values
  ('d2000000-0000-0000-0000-000000000000', 'visit');
insert into public.analytics_events (visitor_id, kind, user_id) values
  ('d2000000-0000-0000-0000-000000000000', 'identify', '99999999-9999-9999-9999-999999999999');

select is(
  (select savers from public.funnel_metrics(7))::int - (select savers from baseline)::int, 1,
  'a returning user whose only save predates their visit does not count as a new saver'
);

-- A post made before the visit doesn't count as a conversion either; one made after does.
insert into public.posts (id, user_id, visibility, created_at)
  values ('b2700000-0000-0000-0000-000000000001', '99999999-9999-9999-9999-999999999999',
          'public', now() - interval '30 days');
select is(
  (select posters from public.funnel_metrics(7))::int - (select posters from baseline)::int, 0,
  'a post from before the visit is not a conversion'
);

-- ── 4. deleting an account forgets its visitor links, keeps its visits ────────────────────────
insert into public.analytics_events (visitor_id, kind) values
  ('d3000000-0000-0000-0000-000000000000', 'visit');
insert into public.analytics_events (visitor_id, kind, user_id) values
  ('d3000000-0000-0000-0000-000000000000', 'identify', '66666666-6666-6666-6666-666666666666');

set local role authenticated;
set local request.jwt.claims to '{"sub":"66666666-6666-6666-6666-666666666666"}';
select public.delete_account();
reset role;
reset request.jwt.claims;

select is(
  (select count(*)::int from public.analytics_events
    where user_id = '66666666-6666-6666-6666-666666666666'),
  0,
  'delete_account removes the deleted account''s visitor links'
);
select is(
  (select count(*)::int from public.analytics_events
    where visitor_id = 'd3000000-0000-0000-0000-000000000000' and kind = 'visit'),
  1,
  'the deleted person''s visit row stays, so the denominator history does not move'
);

-- delete_account still tombstones as 023 specified (the replace kept the whole body).
select isnt(
  (select tombstoned_at from public.users where id = '66666666-6666-6666-6666-666666666666'),
  null,
  'delete_account still tombstones the profile'
);

select * from finish();
rollback;
