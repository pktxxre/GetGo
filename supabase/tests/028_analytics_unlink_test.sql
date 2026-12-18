-- The two residual unlink holes: a visit carrying user_id, and a still-valid access token
-- recreating an identify after delete_account. All writes below run as actual client roles.
begin;
select plan(11);

insert into auth.users (id, instance_id, email) values
  ('a2800000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'unlink@getgo.test');

set local role anon;
select lives_ok(
  $$ insert into public.analytics_events (visitor_id, kind)
     values ('a2800000-0000-0000-0000-000000000002', 'visit') $$,
  'anonymous visits still work without an account'
);
select throws_ok(
  $$ insert into public.analytics_events (visitor_id, kind)
     values ('a2800000-0000-0000-0000-000000000002', 'identify') $$,
  '42501', null,
  'an anonymous visitor cannot write a meaningless identify'
);

set local role authenticated;
set local request.jwt.claims to '{"sub":"a2800000-0000-0000-0000-000000000001"}';
select throws_ok(
  $$ insert into public.analytics_events (visitor_id, kind, user_id)
     values ('a2800000-0000-0000-0000-000000000002', 'visit',
             'a2800000-0000-0000-0000-000000000001') $$,
  '42501', null,
  'a signed-in client cannot hide an account link in a visit'
);
select lives_ok(
  $$ insert into public.analytics_events (visitor_id, kind, user_id)
     values ('a2800000-0000-0000-0000-000000000002', 'identify',
             'a2800000-0000-0000-0000-000000000001') $$,
  'a live signed-in account can still identify'
);

select public.delete_account();
-- Keep the same JWT claims: Auth bans do not invalidate an already-issued access token.
select throws_ok(
  $$ insert into public.analytics_events (visitor_id, kind, user_id)
     values ('a2800000-0000-0000-0000-000000000003', 'identify',
             'a2800000-0000-0000-0000-000000000001') $$,
  '42501', null,
  'an unexpired deleted-account token cannot recreate an identify link'
);
select lives_ok(
  $$ insert into public.analytics_events (visitor_id, kind)
     values ('a2800000-0000-0000-0000-000000000003', 'visit') $$,
  'even a deleted-account token can record an anonymous arrival'
);
reset role;
reset request.jwt.claims;

select is(
  (select count(*)::int from public.analytics_events
   where user_id = 'a2800000-0000-0000-0000-000000000001'),
  0, 'deletion removes every visitor-to-account link'
);
select is(
  (select count(*)::int from public.analytics_events
   where visitor_id in ('a2800000-0000-0000-0000-000000000002', 'a2800000-0000-0000-0000-000000000003')
     and kind = 'visit' and user_id is null),
  2, 'both anonymous arrivals remain in the denominator'
);
select throws_ok(
  $$ insert into public.analytics_events (visitor_id, kind, user_id)
     values (gen_random_uuid(), 'visit', 'a2800000-0000-0000-0000-000000000001') $$,
  '23514', null,
  'even a privileged backfill cannot attach an account to a visit'
);
-- A privileged hard deletion still follows 026's ON DELETE SET NULL contract. The constraint
-- must not reject the FK's anonymisation of identify rows or erase the anonymous arrival.
insert into auth.users (id, instance_id, email) values
  ('a2800000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000000', 'hard-unlink@getgo.test');
insert into public.analytics_events (visitor_id, kind, user_id) values
  ('a2800000-0000-0000-0000-000000000005', 'visit', null),
  ('a2800000-0000-0000-0000-000000000005', 'identify', 'a2800000-0000-0000-0000-000000000004');
select lives_ok(
  $$ delete from auth.users where id = 'a2800000-0000-0000-0000-000000000004' $$,
  'a privileged hard account deletion still anonymises identify rows'
);
select is(
  (select count(*)::int from public.analytics_events
   where visitor_id = 'a2800000-0000-0000-0000-000000000005' and user_id is null),
  2, 'hard deletion retains the arrival and leaves no account link'
);

select * from finish();
rollback;
