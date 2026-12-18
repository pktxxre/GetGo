-- 034: a new post needs a byline; a committed post's retry is unaffected.
begin;
select plan(10);
insert into auth.users(id,instance_id,email) values
  ('a3400000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000000','nohandle@getgo.test');
insert into public.quest_templates(id,slug,title,origin)
  values ('a3400000-0000-0000-0000-0000000000f1','t-034','handle guard','curated');

-- Real role, real auth.uid(): a verified account that never claimed a handle.
set local role authenticated;
set local request.jwt.claims='{"sub":"a3400000-0000-0000-0000-000000000001"}';
select throws_ok($$ select public.create_post('b3400000-0000-0000-0000-000000000001',array['x.jpg'],
  'a3400000-0000-0000-0000-0000000000f1') $$,
  'GG001','pick a handle before posting','a handle-less author cannot create a new post');
reset role;
select is((select count(*)::int from public.posts where id='b3400000-0000-0000-0000-000000000001'),0,'rejected post left no row');
select is((select count(*)::int from public.post_photos where post_id='b3400000-0000-0000-0000-000000000001'),0,'rejected post left no photo row');
select is((select count(*)::int from public.xp_ledger where user_id='a3400000-0000-0000-0000-000000000001'),0,'rejected post awarded no XP');
select is((select count(*)::int from public.posts where template_id='a3400000-0000-0000-0000-0000000000f1'),0,'rejected post took no completion ordinal');

-- Claiming a handle (as the user, through users_self_write) lets the same draft ID through.
set local role authenticated;
set local request.jwt.claims='{"sub":"a3400000-0000-0000-0000-000000000001"}';
update public.users set handle='late_bloomer' where id='a3400000-0000-0000-0000-000000000001';
select lives_ok($$ select public.create_post('b3400000-0000-0000-0000-000000000001',array['x.jpg'],
  'a3400000-0000-0000-0000-0000000000f1') $$,'the same draft ID posts once a handle exists');
reset role;
select is((select completion_ordinal from public.posts where id='b3400000-0000-0000-0000-000000000001'),1,'first real completion gets ordinal 1');
select is((select sum(delta)::int from public.xp_ledger where user_id='a3400000-0000-0000-0000-000000000001'),50,'one flat award');

-- A committed post's idempotent retry still returns it, even if the handle is gone again.
update public.users set handle=null where id='a3400000-0000-0000-0000-000000000001';
set local role authenticated;
set local request.jwt.claims='{"sub":"a3400000-0000-0000-0000-000000000001"}';
select is((public.create_post('b3400000-0000-0000-0000-000000000001',array['x.jpg'])->'post'->>'id'),
  'b3400000-0000-0000-0000-000000000001','committed retry is not refused by the handle guard');
reset role;
select is((select sum(delta)::int from public.xp_ledger where user_id='a3400000-0000-0000-0000-000000000001'),50,'retry awards nothing new');
select * from finish();
rollback;
