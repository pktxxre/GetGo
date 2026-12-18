begin;
select plan(28);

insert into auth.users(id,instance_id,email) values
 ('03300000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000000','near-page-author@getgo.test'),
 ('03300000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000000','near-page-blocked@getgo.test'),
 ('03300000-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000000','near-page-reader@getgo.test');
insert into public.posts(id,user_id,caption,geog,visibility,deleted_at) values
 ('03310000-0000-0000-0000-000000000001','03300000-0000-0000-0000-000000000001','tie one',extensions.st_geogfromtext('POINT(123 -40)'),'public',null),
 ('03310000-0000-0000-0000-000000000002','03300000-0000-0000-0000-000000000001','tie two',extensions.st_geogfromtext('POINT(123 -40)'),'public',null),
 ('03310000-0000-0000-0000-000000000003','03300000-0000-0000-0000-000000000001','farther',extensions.st_geogfromtext('POINT(124 -40)'),'public',null),
 ('03310000-0000-0000-0000-000000000004','03300000-0000-0000-0000-000000000001','private',extensions.st_geogfromtext('POINT(123 -40)'),'private',null),
 ('03310000-0000-0000-0000-000000000005','03300000-0000-0000-0000-000000000001','deleted',extensions.st_geogfromtext('POINT(123 -40)'),'public',now()),
 ('03310000-0000-0000-0000-000000000006','03300000-0000-0000-0000-000000000001','no location',null,'public',null),
 ('03310000-0000-0000-0000-000000000007','03300000-0000-0000-0000-000000000001','empty location',extensions.st_geogfromtext('POINT EMPTY'),'public',null),
 ('03320000-0000-0000-0000-000000000001','03300000-0000-0000-0000-000000000002','blocked',extensions.st_geogfromtext('POINT(123 -40)'),'public',null);
insert into public.blocks(blocker_id,blocked_id) values ('03300000-0000-0000-0000-000000000003','03300000-0000-0000-0000-000000000002');
select set_config('getgo.nearby_point',(select geog::text from public.posts where caption='tie one' and user_id='03300000-0000-0000-0000-000000000001'),true);

select has_function('public','feed_nearby_page',array['double precision','double precision','integer','text','uuid'],'page RPC exists');
select is((select prosecdef from pg_proc where oid='public.feed_nearby_page(double precision,double precision,integer,text,uuid)'::regprocedure),false,'invoker, never bypasses RLS');
select is((select proconfig from pg_proc where oid='public.feed_nearby_page(double precision,double precision,integer,text,uuid)'::regprocedure),array['search_path=""'],'empty search path');
select ok(not exists(select 1 from pg_proc p, lateral aclexplode(p.proacl) a where p.oid='public.feed_nearby_page(double precision,double precision,integer,text,uuid)'::regprocedure and a.grantee=0 and a.privilege_type='EXECUTE'),'PUBLIC has no execute');
select ok(has_function_privilege('anon','public.feed_nearby_page(double precision,double precision,integer,text,uuid)','execute'),'anon may browse');
select ok(has_function_privilege('authenticated','public.feed_nearby_page(double precision,double precision,integer,text,uuid)','execute'),'authenticated may browse');

set local role anon;
select is((select array_agg(id) from public.feed_nearby_page(123,-40,2)),array['03310000-0000-0000-0000-000000000001','03310000-0000-0000-0000-000000000002']::uuid[],'ties have stable UUID order');
select is((select count(*)::int from public.feed_nearby_page(123,-40,100) where id in ('03310000-0000-0000-0000-000000000004','03310000-0000-0000-0000-000000000005','03310000-0000-0000-0000-000000000006')),0,'anon sees neither private, removed nor unlocated posts');
select is((select count(*)::int from public.feed_nearby_page(123,-40,100) where id='03310000-0000-0000-0000-000000000007'),0,'empty non-null geography cannot create an unusable cursor');
select is((select array_agg(id) from public.feed_nearby_page(123,-40,2,current_setting('getgo.nearby_point'),'03310000-0000-0000-0000-000000000001')),array['03310000-0000-0000-0000-000000000002','03320000-0000-0000-0000-000000000001']::uuid[],'continue strictly after displayed tie, not after lookahead');
select is((select count(*)::int from public.feed_nearby_page(123,-40,100,current_setting('getgo.nearby_point'),'03310000-0000-0000-0000-000000000002') where id='03310000-0000-0000-0000-000000000003'),1,'farther post follows tied distance group');
select is((select count(*)::int from public.feed_nearby_page(123,-40,0)),0,'zero limit returns no rows');
select is((select count(*)::int from public.feed_nearby_page(123,-40,-1)),0,'negative limit returns no rows');
reset role;

set local role authenticated;
set local request.jwt.claims to '{"sub":"03300000-0000-0000-0000-000000000003"}';
select is((select array_agg(id) from public.feed_nearby_page(123,-40,3)),array['03310000-0000-0000-0000-000000000001','03310000-0000-0000-0000-000000000002','03310000-0000-0000-0000-000000000003']::uuid[],'RLS removes blocked/private rows BEFORE page limit');
select is((select count(*)::int from public.feed_nearby_page(123,-40,100,current_setting('getgo.nearby_point'),'03310000-0000-0000-0000-000000000002') where id in ('03310000-0000-0000-0000-000000000004','03320000-0000-0000-0000-000000000001')),0,'continuation never bypasses private/block policy');
reset role;
set local role authenticated;
set local request.jwt.claims to '{"sub":"03300000-0000-0000-0000-000000000001"}';
select is((select count(*)::int from public.feed_nearby_page(123,-40,100) where id='03310000-0000-0000-0000-000000000004'),1,'own private location remains visible');
reset role;

-- A vanished boundary must not require reading/revealing its row to find the next page.
delete from public.posts where id='03310000-0000-0000-0000-000000000001';
set local role authenticated;
set local request.jwt.claims to '{"sub":"03300000-0000-0000-0000-000000000003"}';
select is((select array_agg(id) from public.feed_nearby_page(123,-40,2,current_setting('getgo.nearby_point'),'03310000-0000-0000-0000-000000000001')),array['03310000-0000-0000-0000-000000000002','03310000-0000-0000-0000-000000000003']::uuid[],'deleted cursor post does not strand continuation');
select throws_ok($$select public.feed_nearby_page(181,0)$$,'22023','Invalid nearby origin or cursor','invalid longitude rejected');
select throws_ok($$select public.feed_nearby_page(0,'NaN'::float8)$$,'22023','Invalid nearby origin or cursor','NaN rejected');
select throws_ok($$select public.feed_nearby_page(null,0)$$,'22023','Invalid nearby origin or cursor','null origin rejected');
select throws_ok($$select public.feed_nearby_page(0,0,2,null,'03310000-0000-0000-0000-000000000001')$$,'22023','Invalid nearby origin or cursor','partial ID cursor rejected');
select throws_ok($$select public.feed_nearby_page(0,0,2,current_setting('getgo.nearby_point'),null)$$,'22023','Invalid nearby origin or cursor','partial point cursor rejected');
select throws_ok($$select public.feed_nearby_page(0,0,2,'POINT(0 0)','03310000-0000-0000-0000-000000000001')$$,'22023','Invalid nearby cursor point','non-wire cursor rejected');
reset role;

-- Very close points must not collapse into a rounded distance cursor.
insert into public.posts(id,user_id,geog) values
 ('03330000-0000-0000-0000-000000000001','03300000-0000-0000-0000-000000000001',extensions.st_geogfromtext('POINT(123.0000000001 -40)')),
 ('03330000-0000-0000-0000-000000000002','03300000-0000-0000-0000-000000000001',extensions.st_geogfromtext('POINT(123.0000000002 -40)')),
 ('03330000-0000-0000-0000-000000000003','03300000-0000-0000-0000-000000000001',extensions.st_geogfromtext('POINT(123.0000000003 -40)'));
select set_config('getgo.nearby_close',(select geog::text from public.posts where id='03330000-0000-0000-0000-000000000002'),true);
set local role anon;
select is((select array_agg(id) from public.feed_nearby_page(123,-40,100) where id between '03330000-0000-0000-0000-000000000001' and '03330000-0000-0000-0000-000000000003'),array['03330000-0000-0000-0000-000000000001','03330000-0000-0000-0000-000000000002','03330000-0000-0000-0000-000000000003']::uuid[],'sub-millimetre distances retain ordering');
select is((select array_agg(id) from public.feed_nearby_page(123,-40,1,current_setting('getgo.nearby_close'),'03330000-0000-0000-0000-000000000002')),array['03330000-0000-0000-0000-000000000003']::uuid[],'exact point boundary distinguishes very close distances');
reset role;
delete from public.posts where id='03330000-0000-0000-0000-000000000002';
set local role anon;
select is((select array_agg(id) from public.feed_nearby_page(123,-40,1,current_setting('getgo.nearby_close'),'03330000-0000-0000-0000-000000000002')),array['03330000-0000-0000-0000-000000000003']::uuid[],'wire point survives deletion without distance rounding');
reset role;

-- The endpoint is bounded even when called directly, independently of client validation.
insert into public.posts(user_id,geog) select '03300000-0000-0000-0000-000000000001',extensions.st_geogfromtext('POINT(123 -40)') from generate_series(1,110);
set local role anon;
select is((select count(*)::int from public.feed_nearby_page(123,-40,10000)),101,'server bounds raw lookahead requests');
select is((select count(*)::int from public.feed_nearby_page(123,-40,null)),41,'null limit has bounded default');
reset role;
select * from finish();
rollback;
