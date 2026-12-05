-- 030_analytics_auth_status.sql — public profile edits must not reactivate analytics identity.
-- public.users is client-editable under users_self_write. Its tombstone alone is not a trusted
-- account-status signal: an unexpired session can clear it after delete_account(). The Auth ban
-- is server-owned and remains in force. Require both statuses while keeping 028's profile lock
-- so identification and account deletion still serialize.
create or replace function public.analytics_account_is_active() returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  perform 1 from public.users u
  where u.id = auth.uid() and u.tombstoned_at is null
  for share;
  if not found then return false; end if;

  -- Read Auth in a separate statement, after acquiring the profile lock. This VOLATILE
  -- function gets a fresh snapshot here even if the lock had to wait for deletion to commit.
  -- Locking both tables in a join could instead invert delete_account's lock order.
  return exists (
    select 1 from auth.users a
    where a.id = auth.uid() and (a.banned_until is null or a.banned_until <= now())
  );
end $$;

revoke execute on function public.analytics_account_is_active() from public;
grant execute on function public.analytics_account_is_active() to anon, authenticated;
