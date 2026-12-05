-- Account status is server-owned even if a stale session can still edit its public profile.
begin;
select plan(6);

insert into auth.users (id, instance_id, email) values
  ('a3000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'auth-status@getgo.test');

set local role authenticated;
set local request.jwt.claims to '{"sub":"a3000000-0000-0000-0000-000000000001"}';
select is(public.analytics_account_is_active(), true, 'a live account is eligible to identify');
select lives_ok(
  $$ insert into public.analytics_events (visitor_id, kind, user_id)
     values ('d3000000-0000-0000-0000-000000000001', 'identify',
             'a3000000-0000-0000-0000-000000000001') $$,
  'normal identification still works'
);

select public.delete_account();
-- No WHERE/RETURNING dependency on the SELECT policy: the UPDATE policy itself gates writes.
-- A future tighter profile policy may make this a no-op; the Auth status must still deny links.
update public.users set tombstoned_at = null;
select is(public.analytics_account_is_active(), false,
  'editing the public profile cannot reactivate a deleted Auth account');
select throws_ok(
  $$ insert into public.analytics_events (visitor_id, kind, user_id)
     values ('d3000000-0000-0000-0000-000000000002', 'identify',
             'a3000000-0000-0000-0000-000000000001') $$,
  '42501', null,
  'a stale session cannot relink even after changing its public profile'
);
reset role;
reset request.jwt.claims;

select is(
  (select banned_until from auth.users where id = 'a3000000-0000-0000-0000-000000000001'),
  'infinity'::timestamptz, 'the server-owned Auth ban remains intact'
);
select is(
  (select count(*)::int from public.analytics_events
   where user_id = 'a3000000-0000-0000-0000-000000000001'),
  0, 'no visitor-to-account link is restored'
);

select * from finish();
rollback;
