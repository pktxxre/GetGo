-- Bookmark removal uses existing 005 RLS, not completion deletion or XP reversal.
begin;
select plan(14);
insert into auth.users(id,instance_id,email) values
 ('a0500000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000000','unsave-a@getgo.test'),
 ('a0500000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000000','unsave-b@getgo.test');
-- create_post needs a byline (034): fixture authors finished onboarding.
update public.users set handle = 't_' || right(replace(id::text,'-',''),17)
  where id in ('a0500000-0000-0000-0000-000000000001','a0500000-0000-0000-0000-000000000002');
insert into public.quest_templates(id,slug,title,origin) values
 ('c0500000-0000-0000-0000-000000000001','unsave-shared','shared quest','curated'),
 ('c0500000-0000-0000-0000-000000000002','unsave-other','another quest','curated');
set local role authenticated;
set local request.jwt.claims='{"sub":"a0500000-0000-0000-0000-000000000001"}';
select public.create_post('b0500000-0000-0000-0000-000000000001',array['a.jpg'],p_template_id=>'c0500000-0000-0000-0000-000000000001');
insert into public.saves(user_id,template_id) values
 ('a0500000-0000-0000-0000-000000000001','c0500000-0000-0000-0000-000000000001'),
 ('a0500000-0000-0000-0000-000000000001','c0500000-0000-0000-0000-000000000002');
set local request.jwt.claims='{"sub":"a0500000-0000-0000-0000-000000000002"}';
select public.create_post('b0500000-0000-0000-0000-000000000002',array['b.jpg'],p_template_id=>'c0500000-0000-0000-0000-000000000001');
insert into public.saves(user_id,template_id) values ('a0500000-0000-0000-0000-000000000002','c0500000-0000-0000-0000-000000000001');
with removed as (delete from public.saves where user_id='a0500000-0000-0000-0000-000000000001' and template_id='c0500000-0000-0000-0000-000000000001' returning id)
select is((select count(*)::int from removed),0,'another account cannot remove A bookmark');
reset role;
set local role anon;
set local request.jwt.claims='{}';
with removed as (delete from public.saves where user_id='a0500000-0000-0000-0000-000000000001' and template_id='c0500000-0000-0000-0000-000000000001' returning id)
select is((select count(*)::int from removed),0,'anonymous caller cannot remove a bookmark');
reset role;
set local role authenticated;
set local request.jwt.claims='{"sub":"a0500000-0000-0000-0000-000000000001"}';
with removed as (delete from public.saves where user_id=auth.uid() and template_id='c0500000-0000-0000-0000-000000000001' returning id)
select is((select count(*)::int from removed),1,'A removes their own selected template');
with removed as (delete from public.saves where user_id=auth.uid() and template_id='c0500000-0000-0000-0000-000000000001' returning id)
select is((select count(*)::int from removed),0,'lost-response retry is a harmless no-op');
select is((select count(*)::int from public.saves where user_id=auth.uid() and template_id='c0500000-0000-0000-0000-000000000002'),1,'A other bookmark stays');
reset role;
select is((select count(*)::int from public.saves where user_id='a0500000-0000-0000-0000-000000000002'),1,'B bookmark stays');
select is((select count(*)::int from public.quest_templates where id='c0500000-0000-0000-0000-000000000001'),1,'template remains');
select is((select count(*)::int from public.posts where template_id='c0500000-0000-0000-0000-000000000001'),2,'completion count unchanged');
select is((select completion_ordinal from public.posts where id='b0500000-0000-0000-0000-000000000002'),2,'other author ordinal unchanged');
select is((select sum(delta)::int from public.xp_ledger where user_id='a0500000-0000-0000-0000-000000000001'),50,'XP unchanged');
set local role authenticated;
set local request.jwt.claims='{"sub":"a0500000-0000-0000-0000-000000000001"}';
select lives_ok($$insert into public.saves(user_id,template_id) values (auth.uid(),'c0500000-0000-0000-0000-000000000001') on conflict (user_id,template_id) do nothing$$,'A can explicitly save it again');
select is((select count(*)::int from public.saves where user_id=auth.uid() and template_id='c0500000-0000-0000-0000-000000000001'),1,'exactly one bookmark after resave');
reset role;
select is((select count(*)::int from public.xp_ledger where user_id='a0500000-0000-0000-0000-000000000001'),1,'resaving adds no ledger event');
select is((select count(*)::int from public.posts where template_id='c0500000-0000-0000-0000-000000000001' and deleted_at is null),2,'both posts remain live');
select * from finish();
rollback;
