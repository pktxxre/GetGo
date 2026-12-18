-- 028_analytics_unlink.sql — make account deletion's analytics unlink durable.
-- 026 allowed a signed-in client to attach user_id to a visit as well as an identify. 027 only
-- removed identifies on deletion, so those visits stayed linked. It also allowed an unexpired
-- access token to create a fresh identify after deletion (banning Auth stops login, not JWTs).

-- Repair historical visit shapes without shrinking the arrival history. The old uniqueness key
-- allowed several visit rows for the same visitor/day when their user_id differed. Keep the
-- already-anonymous row if present, otherwise the earliest one; then anonymise the survivors.
with ranked as (
  select id, row_number() over (
    partition by visitor_id, day
    order by (user_id is null) desc, created_at, id
  ) as n
  from public.analytics_events
  where kind = 'visit'
)
delete from public.analytics_events e using ranked r
where e.id = r.id and r.n > 1;

update public.analytics_events set user_id = null
where kind = 'visit' and user_id is not null;

-- A null identify has no meaning; a tombstoned account must have no remaining links, including
-- accounts deleted before 027 added the cleanup to delete_account().
delete from public.analytics_events e
where e.kind = 'identify'
  and (e.user_id is null or exists (
    select 1 from public.users u where u.id = e.user_id and u.tombstoned_at is not null
  ));

-- Keep 026's ON DELETE SET NULL working for a privileged hard account deletion. Clients cannot
-- write a null identify (the policy below), but the FK may anonymise an old one.
alter table public.analytics_events add constraint analytics_visit_is_anonymous check (
  kind <> 'visit' or user_id is null
);

-- Lock the caller's live profile until the insert transaction ends. A plain EXISTS check has a
-- race: an identify can see the live profile while delete_account is in flight, then commit a
-- link after deletion's cleanup. FOR SHARE conflicts with its tombstone UPDATE: either the
-- insert finishes first and deletion removes it, or deletion finishes first and this returns false.
-- Definer rights are only for the row lock; no parameter can target another person's profile.
create function public.analytics_account_is_active() returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  perform 1 from public.users u
  where u.id = auth.uid() and u.tombstoned_at is null
  for share;
  return found;
end $$;

revoke execute on function public.analytics_account_is_active() from public;
grant execute on function public.analytics_account_is_active() to anon, authenticated;

drop policy analytics_insert on public.analytics_events;
create policy analytics_insert on public.analytics_events
  for insert to anon, authenticated with check (
    (kind = 'visit' and user_id is null)
    or (kind = 'identify' and user_id = auth.uid() and public.analytics_account_is_active())
  );
