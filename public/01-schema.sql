-- ============================================================================
--  AUCTION ROOMS (v2): many auctions at the same time, each with its own host, teams, players and invite code.
--  Run this in a NEW Supabase project (SQL Editor). Do NOT run it in the project of your current PSL auction.
-- ============================================================================
create extension if not exists pgcrypto with schema extensions;

-- ---------- platform settings / owner ----------
create table if not exists app_config(key text primary key,val text not null);
insert into app_config values('max_rooms_per_user','5'),('max_members_per_room','80') on conflict do nothing;
create table if not exists platform_admins(user_id uuid primary key references auth.users on delete cascade);
create or replace function is_platform_admin() returns boolean language sql security definer stable set search_path=public as $$ select exists(select 1 from platform_admins where user_id=auth.uid()) $$;
create or replace function cfg(k text,d bigint) returns bigint language sql stable security definer set search_path=public as $$ select coalesce((select val::bigint from app_config where key=k),d) $$;

-- ---------- people ----------
create table if not exists profiles(user_id uuid primary key references auth.users on delete cascade,display_name text not null default 'Player',created_at timestamptz not null default now());
create or replace function handle_new_user() returns trigger language plpgsql security definer set search_path=public as $$
begin insert into profiles(user_id,display_name) values(new.id,coalesce(nullif(split_part(coalesce(new.email,''),'@',1),''),'Player')) on conflict do nothing; return new; end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users for each row execute function handle_new_user();

-- ---------- rooms ----------
create table if not exists rooms(id uuid primary key default gen_random_uuid(),code text unique not null,name text not null check(length(name) between 3 and 60),host uuid not null references auth.users on delete cascade,locked boolean not null default false,created_at timestamptz not null default now());
create table if not exists room_members(room_id uuid not null references rooms on delete cascade,user_id uuid not null references auth.users on delete cascade,role text not null default 'viewer' check(role in('host','bidder','viewer')),team_id uuid,joined_at timestamptz not null default now(),primary key(room_id,user_id));
create table if not exists teams(id uuid primary key default gen_random_uuid(),room_id uuid not null references rooms on delete cascade,name text not null,purse bigint not null check(purse>=0),max_squad int not null check(max_squad>0),spent bigint not null default 0,squad_count int not null default 0,logo text,owner uuid references auth.users on delete set null,unique(room_id,name),check(spent<=purse),check(squad_count<=max_squad));
alter table room_members drop constraint if exists room_members_team_fk;
alter table room_members add constraint room_members_team_fk foreign key(team_id) references teams(id) on delete set null;
create table if not exists players(id uuid primary key default gen_random_uuid(),room_id uuid not null references rooms on delete cascade,ref text,name text not null,image text default '',country text,role text,bat text default '',bowl text default '',category text default '',base_price bigint not null check(base_price>0),status text not null default 'Available' check(status in('Available','Upcoming','Live','Sold','Unsold')),team_id uuid references teams on delete set null,sold_price bigint,sold_at timestamptz);
create index if not exists players_room_status on players(room_id,status);
create table if not exists auction(room_id uuid primary key references rooms on delete cascade,player_id uuid,state text not null default 'idle',current_bid bigint not null default 0,bid_team_id uuid,timer_end bigint,remaining_ms bigint);
create table if not exists bids(id bigserial primary key,room_id uuid not null references rooms on delete cascade,player_id uuid,team_id uuid,amount bigint not null,at timestamptz not null default now());
create index if not exists bids_room_player on bids(room_id,player_id,id);
create table if not exists history(room_id uuid not null references rooms on delete cascade,player_id uuid not null,name text,team_id uuid,team text,price bigint,status text,at timestamptz not null default now(),primary key(room_id,player_id));
create table if not exists rules(room_id uuid not null references rooms on delete cascade,key text not null,val bigint not null,primary key(room_id,key));
create table if not exists bid_rules(room_id uuid not null references rooms on delete cascade,min_price bigint not null,step bigint not null check(step>0),primary key(room_id,min_price));
-- defaults copied into every new room
create table if not exists rules_default(key text primary key,val bigint not null);
create table if not exists bid_rules_default(min_price bigint primary key,step bigint not null check(step>0));
insert into rules_default values('foreign_max',7),('min_squad',15),('reserve_per_slot',6000000),('cooldown_sec',2),('timer_reset_sec',10) on conflict do nothing;
insert into bid_rules_default values(0,250000),(11000000,500000),(22000000,1000000),(42000000,1500000) on conflict do nothing;
-- the sample list every new room can copy
create table if not exists template_players(ref text primary key,name text not null,image text default '',country text,role text,bat text default '',bowl text default '',category text default '',base_price bigint not null check(base_price>0));
create table if not exists template_teams(pos int primary key,name text not null);

-- ---------- helpers ----------
create or replace function is_member(r uuid) returns boolean language sql security definer stable set search_path=public as $$ select exists(select 1 from room_members where room_id=r and user_id=auth.uid()) $$;
create or replace function is_host(r uuid) returns boolean language sql security definer stable set search_path=public as $$ select exists(select 1 from room_members where room_id=r and user_id=auth.uid() and role='host') $$;
create or replace function my_team(r uuid) returns uuid language sql security definer stable set search_path=public as $$ select team_id from room_members where room_id=r and user_id=auth.uid() $$;
create or replace function rule_val(r uuid,k text,d bigint) returns bigint language sql stable security definer set search_path=public as $$ select coalesce((select val from rules where room_id=r and key=k),d) $$;
create or replace function bid_step(r uuid,p bigint) returns bigint language sql stable security definer set search_path=public as $$ select coalesce((select step from bid_rules where room_id=r and min_price<=p order by min_price desc limit 1),250000) $$;
create or replace function is_foreign(c text) returns boolean language sql immutable as $$ select coalesce(trim(c),'')<>'' and lower(trim(c))<>'pakistan' $$;
create or replace function fmt_rs(n bigint) returns text language sql immutable as $$ select 'Rs. '||to_char(n,'FM999,999,999,999') $$;
create or replace function rand_code() returns text language sql volatile as $$ select string_agg(substr('ABCDEFGHJKMNPQRSTUVWXYZ23456789',1+floor(random()*31)::int,1),'') from generate_series(1,6) $$;
create or replace function require_user() returns uuid language plpgsql stable as $$ begin if auth.uid() is null then raise exception 'Please log in first'; end if; return auth.uid(); end $$;
create or replace function room_open(r uuid) returns void language plpgsql security definer stable set search_path=public as $$ begin if exists(select 1 from rooms where id=r and locked) then raise exception 'This auction is locked'; end if; end $$;

-- ---------- security: everything is readable only by members; ALL writes go through the functions below ----------
do $$ declare t text; begin
 foreach t in array array['teams','players','auction','bids','history','rules','bid_rules'] loop
  execute format('alter table %I enable row level security',t);
  execute format('drop policy if exists member_read on %I',t);
  execute format('create policy member_read on %I for select using(is_member(room_id) or is_platform_admin())',t);
 end loop;
end $$;
alter table rooms enable row level security; drop policy if exists member_read on rooms; create policy member_read on rooms for select using(is_member(id) or is_platform_admin());
alter table room_members enable row level security; drop policy if exists member_read on room_members; create policy member_read on room_members for select using(is_member(room_id) or is_platform_admin());
alter table profiles enable row level security; drop policy if exists any_read on profiles; create policy any_read on profiles for select using(auth.uid() is not null);
do $$ declare t text; begin
 foreach t in array array['template_players','template_teams','rules_default','bid_rules_default'] loop
  execute format('alter table %I enable row level security',t);
  execute format('drop policy if exists any_read on %I',t);
  execute format('create policy any_read on %I for select using(auth.uid() is not null)',t);
 end loop;
 alter table app_config enable row level security; alter table platform_admins enable row level security;   -- no policies: functions only
end $$;

-- ---------- rooms: create / join / manage ----------
create or replace function create_room(p_name text,p_use_template boolean default true,p_team_names text[] default null,p_purse bigint default 500000000,p_max_squad int default 20) returns json
language plpgsql security definer set search_path=public as $$
declare u uuid:=require_user(); r uuid; c text; n int; names text[];
begin
 if (select count(*) from rooms where host=u)>=cfg('max_rooms_per_user',5) then raise exception 'You can host at most % auctions',cfg('max_rooms_per_user',5); end if;
 if length(btrim(coalesce(p_name,'')))<3 then raise exception 'Give the auction a name (at least 3 letters)'; end if;
 if p_purse<=0 or p_max_squad<=0 then raise exception 'Purse and squad size must be positive'; end if;
 names:=coalesce(p_team_names,(select array_agg(name order by pos) from template_teams));
 if names is null or array_length(names,1) is null then names:=array['Team 1','Team 2','Team 3','Team 4']; end if;
 n:=array_length(names,1); if n<2 or n>16 then raise exception 'An auction needs 2 to 16 teams'; end if;
 loop c:=rand_code(); exit when not exists(select 1 from rooms where code=c); end loop;
 insert into rooms(code,name,host) values(c,btrim(p_name),u) returning id into r;
 insert into room_members(room_id,user_id,role) values(r,u,'host');
 insert into teams(room_id,name,purse,max_squad) select r,btrim(x),p_purse,p_max_squad from unnest(names) x;
 if p_use_template then insert into players(room_id,ref,name,image,country,role,bat,bowl,category,base_price) select r,ref,name,image,country,role,bat,bowl,category,base_price from template_players; end if;
 insert into rules(room_id,key,val) select r,key,val from rules_default;
 insert into bid_rules(room_id,min_price,step) select r,min_price,step from bid_rules_default;
 insert into auction(room_id) values(r);
 return json_build_object('id',r,'code',c);
end $$;

create or replace function join_room(p_code text) returns json language plpgsql security definer set search_path=public as $$
declare u uuid:=require_user(); r rooms%rowtype;
begin
 select * into r from rooms where code=upper(btrim(coalesce(p_code,''))); if not found then raise exception 'No auction found with that code'; end if;
 if r.locked then raise exception 'This auction is locked'; end if;
 if not exists(select 1 from room_members where room_id=r.id and user_id=u) then
  if (select count(*) from room_members where room_id=r.id)>=cfg('max_members_per_room',80) then raise exception 'This auction is full'; end if;
  insert into room_members(room_id,user_id,role) values(r.id,u,'viewer'); end if;
 return json_build_object('id',r.id,'name',r.name,'role',(select role from room_members where room_id=r.id and user_id=u));
end $$;

create or replace function claim_team(p_team uuid) returns void language plpgsql security definer set search_path=public as $$
declare u uuid:=require_user(); t teams%rowtype;
begin
 select * into t from teams where id=p_team for update; if not found then raise exception 'Team not found'; end if;
 if not is_member(t.room_id) then raise exception 'Join the auction first'; end if;
 perform room_open(t.room_id);
 if t.owner is not null then raise exception 'That team already has an owner'; end if;
 if my_team(t.room_id) is not null then raise exception 'You already have a team in this auction'; end if;
 update teams set owner=u where id=p_team;
 update room_members set team_id=p_team,role=case when role='host' then 'host' else 'bidder' end where room_id=t.room_id and user_id=u;
end $$;
create or replace function release_team(p_room uuid) returns void language plpgsql security definer set search_path=public as $$
declare u uuid:=require_user(); tid uuid:=my_team(p_room); a auction%rowtype;
begin
 if tid is null then return; end if;
 select * into a from auction where room_id=p_room; if a.state in('live','paused') and a.bid_team_id=tid then raise exception 'You hold the highest bid right now'; end if;
 update teams set owner=null where id=tid;
 update room_members set team_id=null,role=case when role='host' then 'host' else 'viewer' end where room_id=p_room and user_id=u;
end $$;
-- host: give a team to a member / take it away / remove someone / rules / delete
create or replace function assign_team(p_team uuid,p_user uuid) returns void language plpgsql security definer set search_path=public as $$
declare t teams%rowtype;
begin
 select * into t from teams where id=p_team for update; if not found then raise exception 'Team not found'; end if;
 if not is_host(t.room_id) then raise exception 'Only the host can do this'; end if;
 if p_user is null then
  update room_members set team_id=null,role=case when role='host' then 'host' else 'viewer' end where room_id=t.room_id and team_id=p_team; update teams set owner=null where id=p_team; return; end if;
 if not exists(select 1 from room_members where room_id=t.room_id and user_id=p_user) then raise exception 'That person has not joined'; end if;
 if exists(select 1 from room_members where room_id=t.room_id and user_id=p_user and team_id is not null) then raise exception 'That person already has a team'; end if;
 update room_members set team_id=null,role=case when role='host' then 'host' else 'viewer' end where room_id=t.room_id and team_id=p_team;
 update teams set owner=p_user where id=p_team;
 update room_members set team_id=p_team,role=case when role='host' then 'host' else 'bidder' end where room_id=t.room_id and user_id=p_user;
end $$;
create or replace function remove_member(p_room uuid,p_user uuid) returns void language plpgsql security definer set search_path=public as $$
begin if not is_host(p_room) then raise exception 'Only the host can do this'; end if;
 if p_user=(select host from rooms where id=p_room) then raise exception 'The host cannot be removed'; end if;
 update teams set owner=null where room_id=p_room and owner=p_user; delete from room_members where room_id=p_room and user_id=p_user; end $$;
create or replace function set_room_rule(p_room uuid,p_key text,p_val bigint) returns void language plpgsql security definer set search_path=public as $$
begin if not is_host(p_room) then raise exception 'Only the host can do this'; end if;
 if p_key not in('foreign_max','min_squad','reserve_per_slot','cooldown_sec','timer_reset_sec') then raise exception 'Unknown rule'; end if;
 insert into rules(room_id,key,val) values(p_room,p_key,p_val) on conflict(room_id,key) do update set val=excluded.val; end $$;
create or replace function delete_room(p_room uuid) returns void language plpgsql security definer set search_path=public as $$
begin if not (is_host(p_room) or is_platform_admin()) then raise exception 'Only the host can do this'; end if; delete from rooms where id=p_room; end $$;
create or replace function lock_room(p_room uuid,p_on boolean) returns void language plpgsql security definer set search_path=public as $$
begin if not is_platform_admin() then raise exception 'Platform admin only'; end if; update rooms set locked=p_on where id=p_room; end $$;
create or replace function delete_my_account() returns void language plpgsql security definer set search_path=public as $$
begin delete from auth.users where id=require_user(); end $$;   -- required by the App Store; everything of this user is removed
create or replace function set_display_name(p_name text) returns void language plpgsql security definer set search_path=public as $$
begin update profiles set display_name=left(btrim(coalesce(p_name,'')),30) where user_id=require_user() and length(btrim(coalesce(p_name,'')))>=2; end $$;

-- ---------- the auction itself ----------
create or replace function start_player(p_room uuid,p_player uuid,p_timer_sec int default 0) returns void language plpgsql security definer set search_path=public as $$
declare a auction%rowtype; pl players%rowtype; nowms bigint:=(extract(epoch from clock_timestamp())*1000)::bigint;
begin
 if not is_host(p_room) then raise exception 'Only the host can do this'; end if; perform room_open(p_room);
 select * into a from auction where room_id=p_room for update;
 if a.state in('live','paused') then raise exception 'Finish or skip the current player first'; end if;
 select * into pl from players where id=p_player and room_id=p_room for update; if not found then raise exception 'Player not found'; end if;
 if pl.status not in('Available','Upcoming','Unsold') then raise exception 'This player is already %',lower(pl.status); end if;
 delete from bids where room_id=p_room and player_id=p_player;
 update players set status='Live' where id=p_player;
 update auction set player_id=p_player,state='live',current_bid=pl.base_price,bid_team_id=null,remaining_ms=null,timer_end=case when coalesce(p_timer_sec,0)>0 then nowms+p_timer_sec*1000 end where room_id=p_room;
end $$;

create or replace function place_bid(p_room uuid,p_bid bigint) returns json language plpgsql security definer set search_path=public as $$
declare u uuid:=require_user(); tid uuid:=my_team(p_room); a auction%rowtype; t teams%rowtype; pl players%rowtype; fc int; need int; nowms bigint:=(extract(epoch from clock_timestamp())*1000)::bigint;
begin
 if tid is null then raise exception 'Pick a team first – only team owners can bid'; end if; perform room_open(p_room);
 if exists(select 1 from bids where room_id=p_room and team_id=tid and at>now()-make_interval(secs=>rule_val(p_room,'cooldown_sec',2)::double precision)) then raise exception 'Please wait a moment before bidding again'; end if;
 select * into a from auction where room_id=p_room for update;
 if a.state<>'live' then raise exception 'Bidding is not open right now'; end if;
 if a.timer_end is not null and nowms>a.timer_end then raise exception 'Time is up'; end if;
 if a.bid_team_id=tid then raise exception 'You already hold the highest bid'; end if;
 select * into pl from players where id=a.player_id;
 if p_bid<pl.base_price then raise exception 'Below base price'; end if;
 if a.bid_team_id is null and p_bid<a.current_bid then raise exception 'Bid too low'; end if;
 if a.bid_team_id is not null and p_bid<a.current_bid+bid_step(p_room,a.current_bid) then raise exception 'Minimum bid is %',fmt_rs(a.current_bid+bid_step(p_room,a.current_bid)); end if;
 select * into t from teams where id=tid for update;
 if t.spent+p_bid>t.purse then raise exception 'Not enough purse'; end if;
 if t.squad_count>=t.max_squad then raise exception 'Squad is full'; end if;
 if is_foreign(pl.country) then select count(*) into fc from players where team_id=tid and status='Sold' and is_foreign(country);
  if fc>=rule_val(p_room,'foreign_max',7) then raise exception 'Foreign player limit (%) reached',rule_val(p_room,'foreign_max',7); end if; end if;
 need:=greatest(rule_val(p_room,'min_squad',15)-(t.squad_count+1),0);
 if t.purse-t.spent-p_bid<need*rule_val(p_room,'reserve_per_slot',0) then raise exception 'You must keep % in reserve for % more players',fmt_rs(need*rule_val(p_room,'reserve_per_slot',0)),need; end if;
 insert into bids(room_id,player_id,team_id,amount) values(p_room,a.player_id,tid,p_bid);
 update auction set current_bid=p_bid,bid_team_id=tid,timer_end=case when timer_end is not null and timer_end-nowms<=3000 then nowms+greatest(rule_val(p_room,'timer_reset_sec',10),3)*1000 else timer_end end where room_id=p_room;
 return json_build_object('ok',true);
end $$;

create or replace function mark_sold(p_room uuid) returns json language plpgsql security definer set search_path=public as $$
declare a auction%rowtype; pl players%rowtype; t teams%rowtype;
begin
 if not is_host(p_room) then raise exception 'Only the host can do this'; end if; perform room_open(p_room);
 select * into a from auction where room_id=p_room for update;
 if a.state not in('live','paused') then raise exception 'There is no live player'; end if;
 if a.bid_team_id is null then raise exception 'Nobody has bid yet – use Unsold or wait for a bid'; end if;
 select * into pl from players where id=a.player_id for update; select * into t from teams where id=a.bid_team_id for update;
 if t.spent+a.current_bid>t.purse then raise exception 'Exceeds team purse'; end if;
 if t.squad_count>=t.max_squad then raise exception 'Squad full'; end if;
 update teams set spent=spent+a.current_bid,squad_count=squad_count+1 where id=t.id;
 update players set status='Sold',team_id=t.id,sold_price=a.current_bid,sold_at=now() where id=pl.id;
 insert into history(room_id,player_id,name,team_id,team,price,status) values(p_room,pl.id,pl.name,t.id,t.name,a.current_bid,'Sold') on conflict(room_id,player_id) do update set team_id=excluded.team_id,team=excluded.team,price=excluded.price,status='Sold',at=now();
 update auction set state='sold',timer_end=null where room_id=p_room;
 return json_build_object('ok',true,'team',t.name,'price',a.current_bid);
end $$;
create or replace function mark_unsold(p_room uuid) returns void language plpgsql security definer set search_path=public as $$
declare a auction%rowtype; pl players%rowtype;
begin
 if not is_host(p_room) then raise exception 'Only the host can do this'; end if;
 select * into a from auction where room_id=p_room for update; if a.state not in('live','paused') then raise exception 'There is no live player'; end if;
 select * into pl from players where id=a.player_id;
 update players set status='Unsold',team_id=null,sold_price=null where id=pl.id;
 insert into history(room_id,player_id,name,status) values(p_room,pl.id,pl.name,'Unsold') on conflict(room_id,player_id) do update set team_id=null,team=null,price=null,status='Unsold',at=now();
 update auction set state='unsold',timer_end=null where room_id=p_room;
end $$;
create or replace function skip_player(p_room uuid) returns void language plpgsql security definer set search_path=public as $$
declare a auction%rowtype;
begin
 if not is_host(p_room) then raise exception 'Only the host can do this'; end if;
 select * into a from auction where room_id=p_room for update; if a.player_id is null or a.state not in('live','paused') then raise exception 'There is no live player'; end if;
 delete from bids where room_id=p_room and player_id=a.player_id; update players set status='Available' where id=a.player_id and status='Live';
 update auction set state='idle',player_id=null,current_bid=0,bid_team_id=null,timer_end=null,remaining_ms=null where room_id=p_room;
end $$;
create or replace function undo_last_bid(p_room uuid) returns void language plpgsql security definer set search_path=public as $$
declare a auction%rowtype; b bids%rowtype; pb bids%rowtype;
begin
 if not is_host(p_room) then raise exception 'Only the host can do this'; end if;
 select * into a from auction where room_id=p_room for update; if a.state not in('live','paused') then raise exception 'There is no live player'; end if;
 select * into b from bids where room_id=p_room and player_id=a.player_id order by id desc limit 1; if not found then raise exception 'No bids to undo'; end if;
 delete from bids where id=b.id; select * into pb from bids where room_id=p_room and player_id=a.player_id order by id desc limit 1;
 if found then update auction set current_bid=pb.amount,bid_team_id=pb.team_id where room_id=p_room;
 else update auction set current_bid=(select base_price from players where id=a.player_id),bid_team_id=null where room_id=p_room; end if;
end $$;
create or replace function reset_room(p_room uuid) returns void language plpgsql security definer set search_path=public as $$
begin if not is_host(p_room) then raise exception 'Only the host can do this'; end if;
 delete from bids where room_id=p_room; delete from history where room_id=p_room;
 update players set status='Available',team_id=null,sold_price=null,sold_at=null where room_id=p_room;
 update teams set spent=0,squad_count=0 where room_id=p_room;
 update auction set player_id=null,state='idle',current_bid=0,bid_team_id=null,timer_end=null,remaining_ms=null where room_id=p_room; end $$;

-- ---------- permissions: only logged-in users may call anything ----------
do $$ declare f record; begin
 for f in select p.oid::regprocedure as sig,p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in
  ('create_room','join_room','claim_team','release_team','assign_team','remove_member','set_room_rule','delete_room','lock_room','delete_my_account','set_display_name','start_player','place_bid','mark_sold','mark_unsold','skip_player','undo_last_bid','reset_room') loop
  execute format('revoke all on function %s from public,anon',f.sig); execute format('grant execute on function %s to authenticated',f.sig); end loop; end $$;
do $$ begin alter publication supabase_realtime add table players,teams,auction,bids,history,room_members,rooms; exception when others then null; end $$;
