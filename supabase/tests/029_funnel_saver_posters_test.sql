-- Gate #2's numerator is an intersection, not every linked account that posted. Account IDs,
-- not attacker-chosen visitor IDs, remain the unit of both conversion counts.
begin;
select plan(10);

create temporary table baseline on commit drop as
  select visitors, savers, posters, posts_total from public.funnel_metrics(7);

insert into auth.users (id, instance_id, email) values
  ('a2900000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'only-saves@getgo.test'),
  ('a2900000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'only-posts@getgo.test'),
  ('a2900000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000000', 'saves-and-posts@getgo.test');
insert into public.quest_templates (id, slug, title, origin) values
  ('c2900000-0000-0000-0000-000000000000', 'saver-poster', 'saver poster', 'curated');

insert into public.analytics_events (visitor_id, kind, user_id) values
  ('d2900000-0000-0000-0000-000000000001', 'visit', null),
  ('d2900000-0000-0000-0000-000000000001', 'identify', 'a2900000-0000-0000-0000-000000000001'),
  ('d2900000-0000-0000-0000-000000000002', 'visit', null),
  ('d2900000-0000-0000-0000-000000000002', 'identify', 'a2900000-0000-0000-0000-000000000002'),
  ('d2900000-0000-0000-0000-000000000003', 'visit', null),
  ('d2900000-0000-0000-0000-000000000003', 'identify', 'a2900000-0000-0000-0000-000000000003');

insert into public.saves (user_id, template_id) values
  ('a2900000-0000-0000-0000-000000000001', 'c2900000-0000-0000-0000-000000000000');
insert into public.posts (id, user_id, visibility) values
  ('b2900000-0000-0000-0000-000000000001', 'a2900000-0000-0000-0000-000000000002', 'public');

select is(
  (select savers from public.funnel_metrics(7))::int - (select savers from baseline)::int, 1,
  'the saver-only account counts as one saver'
);
select is(
  (select posters from public.funnel_metrics(7))::int - (select posters from baseline)::int, 0,
  'disjoint saving and posting accounts create no saver-to-poster conversion'
);
select is(
  (select posts_total from public.funnel_metrics(7))::int - (select posts_total from baseline)::int, 1,
  'gate #3 still counts a real post even if its author never saved'
);

insert into public.saves (user_id, template_id) values
  ('a2900000-0000-0000-0000-000000000003', 'c2900000-0000-0000-0000-000000000000');
insert into public.posts (id, user_id, visibility) values
  ('b2900000-0000-0000-0000-000000000002', 'a2900000-0000-0000-0000-000000000003', 'public');

select is(
  (select posters from public.funnel_metrics(7))::int - (select posters from baseline)::int, 1,
  'an account that saved and posted after arrival is a genuine conversion'
);
select is(
  (select post_rate from public.funnel_metrics(7)),
  (select round((posters + 1)::numeric / (savers + 2), 4) from baseline),
  'post_rate divides posting savers by the saver cohort'
);

-- Farm five fresh visitor IDs for the converting account as an authenticated client.
set local role authenticated;
set local request.jwt.claims to '{"sub":"a2900000-0000-0000-0000-000000000003"}';
do $$
declare v uuid;
begin
  for i in 1..5 loop
    v := gen_random_uuid();
    insert into public.analytics_events (visitor_id, kind) values (v, 'visit');
    insert into public.analytics_events (visitor_id, kind, user_id)
      values (v, 'identify', 'a2900000-0000-0000-0000-000000000003');
  end loop;
end $$;
reset role;
reset request.jwt.claims;

select is(
  (select savers from public.funnel_metrics(7))::int - (select savers from baseline)::int, 2,
  'farming visitor IDs does not multiply the qualifying saver cohort'
);
select is(
  (select posters from public.funnel_metrics(7))::int - (select posters from baseline)::int, 1,
  'farming visitor IDs does not multiply posting savers'
);

insert into public.posts (id, user_id, visibility) values
  ('b2900000-0000-0000-0000-000000000003', 'a2900000-0000-0000-0000-000000000001', 'public');
select is(
  (select posters from public.funnel_metrics(7))::int - (select posters from baseline)::int, 2,
  'the saver-only account converts when it posts'
);

-- Preserve the existing after-arrival semantics: intersection, not an extra action-order rule.
insert into public.saves (user_id, template_id) values
  ('a2900000-0000-0000-0000-000000000002', 'c2900000-0000-0000-0000-000000000000');
select is(
  (select posters from public.funnel_metrics(7))::int - (select posters from baseline)::int, 3,
  'a post followed by a save also qualifies when both follow arrival'
);
select is(
  (select posts_total from public.funnel_metrics(7))::int - (select posts_total from baseline)::int, 3,
  'the saver intersection leaves the real-post volume gate unchanged'
);

select * from finish();
rollback;
