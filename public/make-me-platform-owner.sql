-- Run in Supabase SQL Editor AFTER you have signed up on your site once. Replace the email with yours.
-- Platform owner can see every auction, lock an auction and delete any auction.
insert into platform_admins(user_id) select id from auth.users where email='YOU@EMAIL.COM' on conflict do nothing;
select u.email,(select count(*) from platform_admins p where p.user_id=u.id) as is_owner from auth.users u;
