\set QUIET on
\pset tuples_only on
create or replace function ok(label text,q text) returns text language plpgsql as $$ begin execute q; return 'PASS  '||label; exception when others then return 'FAIL  '||label||'  -> '||sqlerrm; end $$;
create or replace function err(label text,q text,frag text) returns text language plpgsql as $$ begin execute q; return 'FAIL  '||label||'  (it was allowed!)'; exception when others then if sqlerrm ilike '%'||frag||'%' then return 'PASS  '||label||'   ['||sqlerrm||']'; else return 'FAIL  '||label||'  wrong error: '||sqlerrm; end if; end $$;
create or replace function eq(label text,q text,want text) returns text language plpgsql as $$ declare v text; begin execute q into v; if v=want then return 'PASS  '||label||'  ('||v||')'; end if; return 'FAIL  '||label||'  got '||coalesce(v,'null')||' wanted '||want; end $$;
insert into auth.users(id,email) values('a0000000-0000-0000-0000-000000000001','alice@x'),('b0000000-0000-0000-0000-000000000002','bob@x'),('c0000000-0000-0000-0000-000000000003','carol@x'),('d0000000-0000-0000-0000-000000000004','dave@x'),('e0000000-0000-0000-0000-000000000005','eve@x');
insert into platform_admins values('e0000000-0000-0000-0000-000000000005');
\echo === 1. creating auctions
set role authenticated; set request.uid='a0000000-0000-0000-0000-000000000001';
select create_room('Alice PSL Mock') ->> 'id' as ra \gset
select code as ca from rooms where id=:'ra' \gset
set request.uid='b0000000-0000-0000-0000-000000000002';
select create_room('Bob Office Cup',false,array['Red','Blue'],100000000,5) ->> 'id' as rb \gset
set request.uid='';
select err('not logged in cannot create','select create_room(''Ghost room'')','log in');
reset role;
select eq('room A: 903 players copied','select count(*) from players where room_id='''||:'ra'||'''','903');
select eq('room A: 8 teams','select count(*) from teams where room_id='''||:'ra'||'''','8');
select eq('room A: rules + increments copied','select (select count(*) from rules where room_id='''||:'ra'||''')||''/''||(select count(*) from bid_rules where room_id='''||:'ra'||''')','5/4');
select eq('room B: own teams, no players','select (select count(*) from teams where room_id='''||:'rb'||''')||''/''||(select count(*) from players where room_id='''||:'rb'||''')','2/0');
select 'invite code of room A: '||:'ca';
\echo === 2. privacy: rooms are invisible to non-members
set role authenticated; set request.uid='b0000000-0000-0000-0000-000000000002';
select eq('bob (not in A) sees 0 players of A','select count(*) from players where room_id='''||:'ra'||'''','0');
select eq('bob sees only his own room','select count(*) from rooms','1');
select err('wrong invite code','select join_room(''ZZZZZZ'')','No auction found');
select join_room(:'ca') ->> 'role' as r \gset
select eq('bob joined A with the code as viewer','select '''||:'r'||'''','viewer');
select eq('bob now sees 903 players of A','select count(*) from players where room_id='''||:'ra'||'''','903');
\echo === 3. teams: only one owner each
set request.uid='c0000000-0000-0000-0000-000000000003'; select join_room(:'ca') \gset
select id as kk from teams where room_id=:'ra' and name='Karachi Kings' \gset
select id as lq from teams where room_id=:'ra' and name='Lahore Qalandars' \gset
select ok('carol claims Karachi Kings','select claim_team('''||:'kk'||''')');
set request.uid='d0000000-0000-0000-0000-000000000004'; select join_room(:'ca') \gset
select err('dave cannot take Karachi (owned)','select claim_team('''||:'kk'||''')','already has an owner');
select ok('dave claims Lahore Qalandars','select claim_team('''||:'lq'||''')');
select err('dave cannot take a 2nd team','select claim_team('''||(select id from teams where room_id=:'ra' and name='Multan Sultans')||''')','already have a team');
\echo === 4. running the auction
select id as p1 from players where room_id=:'ra' and status='Available' and country='Pakistan' and base_price=11000000 order by ref limit 1 \gset
set request.uid='c0000000-0000-0000-0000-000000000003';
select err('bidder cannot start a player','select start_player('''||:'ra'||''','''||:'p1'||''')','Only the host');
set request.uid='a0000000-0000-0000-0000-000000000001';
select ok('host starts player','select start_player('''||:'ra'||''','''||:'p1'||''',0)');
set request.uid='c0000000-0000-0000-0000-000000000003';
select ok('carol bids the base price (11,000,000)','select place_bid('''||:'ra'||''',11000000)');
set request.uid='d0000000-0000-0000-0000-000000000004';
select err('dave must beat it by one step','select place_bid('''||:'ra'||''',11000000)','Minimum bid');
select ok('dave bids 11,500,000','select place_bid('''||:'ra'||''',11500000)');
select err('dave bidding again at once is blocked (cool-down)','select place_bid('''||:'ra'||''',12000000)','wait a moment');
select pg_sleep(2.2);
select err('dave cannot outbid himself','select place_bid('''||:'ra'||''',12000000)','already hold the highest');
set request.uid='b0000000-0000-0000-0000-000000000002';
select err('viewer (no team) cannot bid','select place_bid('''||:'ra'||''',20000000)','Pick a team');
set request.uid='c0000000-0000-0000-0000-000000000003';
select err('carol cannot bid in room B','select place_bid('''||:'rb'||''',20000000)','Pick a team');
select err('bid above the purse','select place_bid('''||:'ra'||''',600000000)','Not enough purse');
select err('non-host cannot sell','select mark_sold('''||:'ra'||''')','Only the host');
set request.uid='a0000000-0000-0000-0000-000000000001';
select ok('host sells to the highest bidder','select mark_sold('''||:'ra'||''')');
reset role;
select eq('Lahore (dave) paid 11,500,000','select spent||''/''||squad_count from teams where id='''||:'lq'||'''','11500000/1');
select eq('player is Sold to Lahore','select status||''/''||(team_id='''||:'lq'||''')::text from players where id='''||:'p1'||'''','Sold/true');
select eq('sale written to history','select team||''/''||price from history where room_id='''||:'ra'||'''','Lahore Qalandars/11500000');
\echo === 5. undo / skip / unsold
select id as p2 from players where room_id=:'ra' and status='Available' and country='Pakistan' and base_price=11000000 order by ref limit 1 offset 3 \gset
set role authenticated; set request.uid='a0000000-0000-0000-0000-000000000001';
select start_player(:'ra',:'p2') \gset
set request.uid='c0000000-0000-0000-0000-000000000003'; select place_bid(:'ra',11000000) \gset
select pg_sleep(0.1); set request.uid='d0000000-0000-0000-0000-000000000004'; select place_bid(:'ra',11500000) \gset
set request.uid='a0000000-0000-0000-0000-000000000001';
select ok('host undoes the last bid','select undo_last_bid('''||:'ra'||''')');
reset role; select eq('highest bid is back to carol 11,000,000','select current_bid||''/''||(bid_team_id='''||:'kk'||''')::text from auction where room_id='''||:'ra'||'''','11000000/true');
set role authenticated; set request.uid='a0000000-0000-0000-0000-000000000001';
select ok('host marks unsold','select mark_unsold('''||:'ra'||''')');
reset role; select eq('player is Unsold','select status from players where id='''||:'p2'||'''','Unsold');
set role authenticated; set request.uid='a0000000-0000-0000-0000-000000000001';
select ok('host can start an Unsold player again','select start_player('''||:'ra'||''','''||:'p2'||''')');
select ok('host skips it','select skip_player('''||:'ra'||''')');
\echo === 6. foreign-player limit (rule set by the host)
select ok('host sets foreign limit to 1','select set_room_rule('''||:'ra'||''',''foreign_max'',1)');
set request.uid='c0000000-0000-0000-0000-000000000003'; select err('bidder cannot change rules','select set_room_rule('''||:'ra'||''',''foreign_max'',50)','Only the host');
reset role;
select id as f1 from players where room_id=:'ra' and status='Available' and country<>'Pakistan' and base_price=11000000 order by ref limit 1 \gset
select id as f2 from players where room_id=:'ra' and status='Available' and country<>'Pakistan' and base_price=11000000 order by ref limit 1 offset 1 \gset
set role authenticated; set request.uid='a0000000-0000-0000-0000-000000000001'; select start_player(:'ra',:'f1') \gset
set request.uid='d0000000-0000-0000-0000-000000000004'; select place_bid(:'ra',11000000) \gset
set request.uid='a0000000-0000-0000-0000-000000000001'; select mark_sold(:'ra') \gset
select start_player(:'ra',:'f2') \gset
select pg_sleep(2.2); set request.uid='d0000000-0000-0000-0000-000000000004';
select err('dave blocked from a 2nd foreign player','select place_bid('''||:'ra'||''',11000000)','Foreign player limit (1)');
set request.uid='c0000000-0000-0000-0000-000000000003'; select ok('carol can still bid on that foreign player','select place_bid('''||:'ra'||''',11000000)');
set request.uid='a0000000-0000-0000-0000-000000000001'; select skip_player(:'ra') \gset
\echo === 7. host powers and platform owner
select ok('host removes bob','select remove_member('''||:'ra'||''','''||'b0000000-0000-0000-0000-000000000002'||''')');
set request.uid='b0000000-0000-0000-0000-000000000002'; select eq('bob no longer sees room A','select count(*) from players where room_id='''||:'ra'||'''','0');
set request.uid='a0000000-0000-0000-0000-000000000001';
select err('host cannot lock (platform owner only)','select lock_room('''||:'ra'||''',true)','Platform admin only');
set request.uid='e0000000-0000-0000-0000-000000000005';
select eq('platform owner sees both rooms','select count(*) from rooms','2');
select ok('platform owner locks room A','select lock_room('''||:'ra'||''',true)');
set request.uid='a0000000-0000-0000-0000-000000000001';
select err('locked room: host cannot start players','select start_player('''||:'ra'||''','''||:'f2'||''')','locked');
set request.uid='e0000000-0000-0000-0000-000000000005'; select lock_room(:'ra',false) \gset
\echo === 8. direct tampering is blocked
set request.uid='c0000000-0000-0000-0000-000000000003';
update teams set purse=999999999999 where id=:'kk';
reset role; select eq('carol could not change her purse','select purse from teams where id='''||:'kk'||'''','500000000');
set role authenticated; set request.uid='c0000000-0000-0000-0000-000000000003';
select err('direct insert into rooms is refused','insert into rooms(code,name,host) values(''HACK12'',''hack'',''c0000000-0000-0000-0000-000000000003'')','row-level security');
select eq('platform settings are hidden from users (0 rows)','select count(*) from app_config','0');
reset role;
\echo === 9. limits, reset, accounts
set role authenticated; set request.uid='a0000000-0000-0000-0000-000000000001';
select ok('alice hosts auction #2','select create_room(''Alice 2'',false)'); select ok('#3','select create_room(''Alice 3'',false)'); select ok('#4','select create_room(''Alice 4'',false)'); select ok('#5','select create_room(''Alice 5'',false)');
select err('6th auction is refused (limit 5)','select create_room(''Alice 6'',false)','at most 5');
select ok('host resets room A','select reset_room('''||:'ra'||''')');
reset role; select eq('after reset: money back to 0','select sum(spent)::text from teams where room_id='''||:'ra'||'''','0');
select eq('after reset: all 903 Available','select count(*) from players where room_id='''||:'ra'||''' and status=''Available''','903');
set role authenticated; set request.uid='c0000000-0000-0000-0000-000000000003';
select ok('carol deletes her account','select delete_my_account()');
reset role;
select eq('carol is gone and Karachi is free again','select (select count(*) from auth.users where email=''carol@x'')||''/''||(select owner is null from teams where id='''||:'kk'||''')::text','0/true');
set role authenticated; set request.uid='a0000000-0000-0000-0000-000000000001';
select ok('alice deletes room A','select delete_room('''||:'ra'||''')');
reset role; select eq('room A data fully removed','select (select count(*) from players where room_id='''||:'ra'||''')+(select count(*) from teams where room_id='''||:'ra'||''')','0');
