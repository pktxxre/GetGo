begin;
select plan(11);
insert into auth.users(id,instance_id,email) values
 ('a0560000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000000','bookmark-manager-a@getgo.test'),
 ('a0560000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000000','bookmark-manager-b@getgo.test');
-- create_post needs a byline (034): fixture authors finished onboarding.
update public.users set handle = 't_' || right(replace(id::text,'-',''),17)
  where id in ('a0560000-0000-0000-0000-000000000001','a0560000-0000-0000-0000-000000000002');
insert into public.quest_templates(id,slug,title,origin) values
 ('c0560000-0000-0000-0000-000000000001','manager-private-source','private-source public template','curated'),
 ('c0560000-0000-0000-0000-000000000002','manager-no-source','public template without a post','curated');
set local role authenticated;
set local request.jwt.claims='{"sub":"a0560000-0000-0000-0000-000000000002"}';
select public.create_post('b0560000-0000-0000-0000-000000000001',array['b.jpg'],p_template_id=>'c0560000-0000-0000-0000-000000000001',p_visibility=>'private');
insert into public.saves(id,user_id,template_id) values ('d0560000-0000-0000-0000-000000000003',auth.uid(),'c0560000-0000-0000-0000-000000000001');
set local request.jwt.claims='{"sub":"a0560000-0000-0000-0000-000000000001"}';
insert into public.saves(id,user_id,template_id) values
 ('d0560000-0000-0000-0000-000000000001',auth.uid(),'c0560000-0000-0000-0000-000000000001'),
 ('d0560000-0000-0000-0000-000000000002',auth.uid(),'c0560000-0000-0000-0000-000000000002');
select is((select count(*)::int from public.saves s left join public.quest_templates t on t.id=s.template_id where s.user_id=auth.uid()),2,'owned metadata includes bookmarks with private or missing sources');
select is((select count(*)::int from public.posts where id='b0560000-0000-0000-0000-000000000001'),0,'metadata access does not make the private post readable');
select is((select count(*)::int from public.saves where user_id='a0560000-0000-0000-0000-000000000002'),0,'other account bookmarks remain unreadable');
set local request.jwt.claims='{"sub":"a0560000-0000-0000-0000-000000000002"}';
with removed as (delete from public.saves where user_id='a0560000-0000-0000-0000-000000000001' and id='d0560000-0000-0000-0000-000000000001' and template_id='c0560000-0000-0000-0000-000000000001' returning id)
select is((select count(*)::int from removed),0,'another account cannot remove a known bookmark ID');
reset role;
set local role anon;
set local request.jwt.claims='{}';
select is((select count(*)::int from public.saves where user_id='a0560000-0000-0000-0000-000000000001'),0,'anonymous readers cannot enumerate bookmark metadata');
reset role;
set local role authenticated;
set local request.jwt.claims='{"sub":"a0560000-0000-0000-0000-000000000001"}';
with removed as (delete from public.saves where user_id=auth.uid() and id='d0560000-0000-0000-0000-000000000001' and template_id='c0560000-0000-0000-0000-000000000001' returning id)
select is((select count(*)::int from removed),1,'owner removes the precise unavailable bookmark');
insert into public.saves(id,user_id,template_id,created_at) values ('d0560000-0000-0000-0000-000000000004',auth.uid(),'c0560000-0000-0000-0000-000000000001','2025-09-10T12:00:00Z');
with removed as (delete from public.saves where user_id=auth.uid() and id='d0560000-0000-0000-0000-000000000001' and template_id='c0560000-0000-0000-0000-000000000001' returning id)
select is((select count(*)::int from removed),0,'same-row lost-ack retry cannot remove a newer resave');
select is((select created_at from public.saves where id='d0560000-0000-0000-0000-000000000004'),'2025-09-10T12:00:00Z'::timestamptz,'new bookmark and its date survive retry');
reset role;
select is((select count(*)::int from public.saves where user_id='a0560000-0000-0000-0000-000000000002'),1,'other account bookmark remains');
select is((select completion_ordinal from public.posts where id='b0560000-0000-0000-0000-000000000001'),1,'source completion/ordinal remain');
select is((select sum(delta)::int from public.xp_ledger where user_id='a0560000-0000-0000-0000-000000000002'),50,'source author XP remains');
select * from finish();
rollback;
