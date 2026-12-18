-- Same-ID retries are the same intent: no new post/photo/XP or edits to stamped data.
begin;
select plan(8);
insert into auth.users(id,instance_id,email) values
  ('a3100000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000000','retry-a@getgo.test'),
  ('a3100000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000000','retry-b@getgo.test');
-- create_post needs a byline (034): fixture authors finished onboarding.
update public.users set handle = 't_' || right(replace(id::text,'-',''),17)
  where id in ('a3100000-0000-0000-0000-000000000001','a3100000-0000-0000-0000-000000000002');
create temporary table retry_result(result jsonb) on commit drop;
grant insert on retry_result to authenticated;
set local role authenticated;
set local request.jwt.claims='{"sub":"a3100000-0000-0000-0000-000000000001"}';
select public.create_post('b3100000-0000-0000-0000-000000000001',array['original.jpg'],
  p_caption=>'original caption',p_photo_widths=>array[1600],p_photo_heights=>array[1200]);
insert into retry_result select public.create_post('b3100000-0000-0000-0000-000000000001',array['different.jpg'],
  p_caption=>'changed during an uncertain retry',p_photo_widths=>array[1],p_photo_heights=>array[1]);
reset role;
select is((select count(*)::int from public.posts where id='b3100000-0000-0000-0000-000000000001'),1,'one post after retry');
select is((select caption from public.posts where id='b3100000-0000-0000-0000-000000000001'),'original caption','retry retains the committed intent');
select is((select count(*)::int from public.post_photos where post_id='b3100000-0000-0000-0000-000000000001'),1,'no duplicate photo rows');
select is((select storage_path from public.post_photos where post_id='b3100000-0000-0000-0000-000000000001'),'original.jpg','retry never replaces a committed photo');
select is((select width from public.post_photos where post_id='b3100000-0000-0000-0000-000000000001'),1600,'committed output dimensions survive retry');
select is((select sum(delta)::int from public.xp_ledger where user_id='a3100000-0000-0000-0000-000000000001'),50,'one flat XP award');
select is((select result->>'leveled_up' from retry_result),'false','retry does not replay a level-up');
set local role authenticated;
set local request.jwt.claims='{"sub":"a3100000-0000-0000-0000-000000000002"}';
select throws_ok($$ select public.create_post('b3100000-0000-0000-0000-000000000001',array['other.jpg']) $$,
  '42501',null,'another account cannot claim this retry identity');
reset role;
select * from finish();
rollback;
