begin;
select plan(27);
insert into auth.users(id,instance_id,email) values
 ('a3200000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000000','delete-post-a@getgo.test'),
 ('a3200000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000000','delete-post-b@getgo.test'),
 ('a3200000-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000000','delete-post-c@getgo.test');
-- create_post needs a byline (034): fixture authors finished onboarding.
update public.users set handle = 't_' || right(replace(id::text,'-',''),17)
  where id in ('a3200000-0000-0000-0000-000000000001','a3200000-0000-0000-0000-000000000002','a3200000-0000-0000-0000-000000000003');
insert into public.quest_templates(id,slug,title,origin) values
 ('c3200000-0000-0000-0000-000000000001','remove-post-history','shared quest','curated');
set local role authenticated;
set local request.jwt.claims='{"sub":"a3200000-0000-0000-0000-000000000001"}';
select public.create_post('b3200000-0000-0000-0000-000000000001',array['a-public.jpg'],p_template_id=>'c3200000-0000-0000-0000-000000000001');
select public.create_post('b3200000-0000-0000-0000-000000000002',array['a-private.jpg'],p_visibility=>'private');
set local request.jwt.claims='{"sub":"a3200000-0000-0000-0000-000000000002"}';
select public.create_post('b3200000-0000-0000-0000-000000000003',array['b-public.jpg'],p_template_id=>'c3200000-0000-0000-0000-000000000001');
insert into public.ratings(post_id,rater_id,value) values ('b3200000-0000-0000-0000-000000000001','a3200000-0000-0000-0000-000000000002','awesome');
insert into public.saves(user_id,template_id) values ('a3200000-0000-0000-0000-000000000002','c3200000-0000-0000-0000-000000000001');
reset role;

select has_function('public','delete_post',array['uuid'],'delete_post exists');
select ok((select prosecdef from pg_proc where oid='public.delete_post(uuid)'::regprocedure),'definer executes narrow caller-owned mutation');
select ok((select proconfig from pg_proc where oid='public.delete_post(uuid)'::regprocedure) @> array['search_path=""'],'search_path pinned');
set local role anon;
select throws_ok($$select public.delete_post('b3200000-0000-0000-0000-000000000001')$$,'42501',null,'anon cannot execute deletion');
reset role;
set local role authenticated;
set local request.jwt.claims='{}';
select throws_ok($$select public.delete_post('b3200000-0000-0000-0000-000000000001')$$,'42501',null,'empty authenticated claims denied');
set local request.jwt.claims='{"sub":"a3200000-0000-0000-0000-000000000002"}';
select throws_ok($$select public.delete_post('b3200000-0000-0000-0000-000000000001')$$,'42501','post not available','cannot delete another author public post');
select throws_ok($$select public.delete_post('b3200000-0000-0000-0000-000000000002')$$,'42501','post not available','cannot delete another author private post');
select throws_ok($$select public.delete_post('b3200000-0000-0000-0000-000000000099')$$,'42501','post not available','missing and other-owner responses match');
select throws_ok($$select public.delete_post(null)$$,'42501','post not available','null ID denied');
set local request.jwt.claims='{"sub":"a3200000-0000-0000-0000-000000000001"}';
select is(public.delete_post('b3200000-0000-0000-0000-000000000001'),'b3200000-0000-0000-0000-000000000001'::uuid,'author removes public post');
select is(public.delete_post('b3200000-0000-0000-0000-000000000002'),'b3200000-0000-0000-0000-000000000002'::uuid,'author removes private post');
select is((select count(*)::int from public.posts where user_id=auth.uid()),0,'removed posts absent even from author reads');
select is((select count(*)::int from public.post_photos where post_id='b3200000-0000-0000-0000-000000000001'),0,'removed post photo rows hidden by RLS');
reset role;
select ok((select deleted_at is not null from public.posts where id='b3200000-0000-0000-0000-000000000001'),'post is soft-deleted');
select is((select count(*)::int from public.posts where template_id='c3200000-0000-0000-0000-000000000001'),2,'completion count retained');
select is((select completion_ordinal from public.posts where id='b3200000-0000-0000-0000-000000000003'),2,'bystander ordinal unchanged');
select is((select count(*)::int from public.xp_ledger where user_id='a3200000-0000-0000-0000-000000000001'),2,'ledger rows retained');
select is((select sum(delta)::int from public.xp_ledger where user_id='a3200000-0000-0000-0000-000000000001'),100,'XP not reversed');
select is((select count(*)::int from public.ratings where post_id='b3200000-0000-0000-0000-000000000001'),1,'ratings retained');
select is((select count(*)::int from public.saves where template_id='c3200000-0000-0000-0000-000000000001'),1,'saved template retained');
update public.posts set deleted_at='2020-01-01' where id='b3200000-0000-0000-0000-000000000001';
set local role authenticated;
set local request.jwt.claims='{"sub":"a3200000-0000-0000-0000-000000000001"}';
select is(public.delete_post('b3200000-0000-0000-0000-000000000001'),'b3200000-0000-0000-0000-000000000001'::uuid,'lost-response retry confirms the same post');
-- An old create journal must not resurrect a deleted post.
select public.create_post('b3200000-0000-0000-0000-000000000001',array['replacement.jpg']);
reset role;
select is((select deleted_at from public.posts where id='b3200000-0000-0000-0000-000000000001'),'2020-01-01'::timestamptz,'retries preserve the original removal time');
select is((select count(*)::int from public.post_photos where post_id='b3200000-0000-0000-0000-000000000001'),1,'retry never replaces or duplicates photos');
set local role anon;
select is((select count(*)::int from public.posts where id='b3200000-0000-0000-0000-000000000001'),0,'anon cannot read removed post');
reset role;
set local role authenticated;
set local request.jwt.claims='{"sub":"a3200000-0000-0000-0000-000000000003"}';
select public.create_post('b3200000-0000-0000-0000-000000000004',array['c.jpg'],p_template_id=>'c3200000-0000-0000-0000-000000000001');
reset role;
select is((select completion_ordinal from public.posts where id='b3200000-0000-0000-0000-000000000004'),3,'next completion gets ordinal three, not reused one');
select ok((select deleted_at is null from public.posts where id='b3200000-0000-0000-0000-000000000003'),'bystander post stays live');
set local request.jwt.claims='{"sub":"a3200000-0000-0000-0000-000000000001"}';
select public.delete_account();
set local role authenticated;
select throws_ok($$select public.delete_post('b3200000-0000-0000-0000-000000000001')$$,'42501',null,'deleted account cannot use a lingering JWT');
reset role;
select * from finish();
rollback;
