-- 027_analytics_hardening.sql: close the ways 026's gate could be talked into passing.
--
-- 026 promised that "there is no shape of abuse here that manufactures a passing gate." The
-- /ship pre-landing review found three that did, so this migration makes the promise true. 026 is
-- already applied on the hosted project, which is why this is a new migration and not an edit:
-- `supabase db push` would skip a changed 026 and leave hosted and local quietly different.
--
-- 1. Conversions are counted per ACCOUNT, not per visitor id.
--    `visitor_id` is a uuid the client chooses. 026 counted savers and posters as distinct
--    visitor ids linked to an account that had saved or posted, so one signed-in person with a
--    single save could mint any number of fresh (visit, identify) pairs and push save_rate toward
--    1.0. Counting distinct accounts caps every person at one saver and one poster. Extra visitor
--    ids they mint can now only grow the denominator, which reads as *worse* conversion: the
--    safe direction again.
--
-- 2. A conversion only counts if it happened on or after that account's first visit in the
--    window. 026 credited a returning user who had saved months before the link existed as a
--    fresh conversion, inflating the rate in the flattering direction.
--
-- 3. The client may only write the columns it actually owns.
--    026 granted INSERT on the whole table, so a client could set `day` (and `created_at`, `id`)
--    itself: backdate visits into any window, or dodge the one-row-per-visitor-per-day key by
--    choosing a new day per insert. Column-level grants leave `day` and `created_at` to the
--    server defaults. Backfills still work through service_role.
--
-- 4. Deleting an account removes its visitor-to-account links.
--    023 tombstones `public.users` rather than deleting it, so 026's `on delete set null` never
--    fires, and the deleted person's anonymous visit history stayed tied to their account id.
--    delete_account() now deletes that account's `identify` rows. The `visit` rows carry no
--    user_id and keep counting toward the denominator, so the funnel's history of arrivals is
--    unchanged; only the conversion credit goes, which again can only make the rate look worse.
--
-- Posts that were soft-deleted (moderation, or account deletion via 023) still don't count as
-- posts or posters. That is also the pessimistic direction, and it keeps spam that was removed
-- from ever passing gate #3.

-- ── 3. column-scoped insert ─────────────────────────────────────────────────────────────────────
-- Supabase's default privileges grant every table privilege to anon and authenticated, so revoke
-- every write, not just INSERT. SELECT stays granted: with no select policy RLS returns zero rows
-- (026), and the 026 tests rely on reading back 0 rather than hitting a permission error.
revoke insert, update, delete, truncate, references, trigger
  on public.analytics_events from anon, authenticated;
grant insert (visitor_id, kind, user_id, source, platform)
  on public.analytics_events to anon, authenticated;

-- ── 1 + 2. per-account, after-the-visit conversion ──────────────────────────────────────────────
create or replace function public.funnel_metrics(p_days int default 7)
returns table (
  window_days  int,
  visitors     bigint,  -- distinct visitor ids that opened it (the only client-reported number)
  savers       bigint,  -- distinct ACCOUNTS, linked to a visitor seen in the window, that saved
  posters      bigint,  -- distinct ACCOUNTS, linked to a visitor seen in the window, that posted
  posts_total  bigint,  -- real posts in the window (gate #3)
  save_rate    numeric, -- savers / visitors   (gate #1, bar 0.25)
  post_rate    numeric  -- posters / savers    (gate #2, bar 0.08)
)
language sql
stable
security definer
set search_path = ''
as $$
  with window_start as (
    select (current_date - (p_days - 1))::date as d
  ),
  -- Every visitor seen in the window, with the day they first showed up in it.
  seen as (
    select e.visitor_id, min(e.day) as first_day
    from public.analytics_events e, window_start w
    where e.kind = 'visit' and e.day >= w.d
    group by e.visitor_id
  ),
  -- account → the earliest in-window arrival of any visitor id it is linked to. One row per
  -- account, however many visitor ids it has claimed: that is what caps a person at one.
  linked as (
    select e.user_id, min(s.first_day) as first_day
    from public.analytics_events e
    join seen s on s.visitor_id = e.visitor_id
    where e.kind = 'identify' and e.user_id is not null
    group by e.user_id
  ),
  converted as (
    select
      count(*) filter (
        where exists (
          select 1 from public.saves sv
          where sv.user_id = l.user_id and sv.created_at >= l.first_day
        )
      ) as savers,
      count(*) filter (
        where exists (
          select 1 from public.posts p
          where p.user_id = l.user_id
            and p.deleted_at is null
            and p.created_at >= l.first_day
        )
      ) as posters
    from linked l
  ),
  volume as (
    select count(*) as posts_total
    from public.posts p, window_start w
    where p.deleted_at is null and p.created_at >= w.d
  )
  select
    p_days,
    (select count(*) from seen),
    c.savers,
    c.posters,
    v.posts_total,
    -- nullif, not a zero guard: with no visitors the rate is unknown, not zero (see 026).
    round(c.savers::numeric  / nullif((select count(*) from seen), 0), 4),
    round(c.posters::numeric / nullif(c.savers, 0), 4)
  from converted c, volume v;
$$;

-- `create or replace` keeps the existing ACL, but restate it so this file alone is the truth.
revoke execute on function public.funnel_metrics(int) from public, anon, authenticated;
grant execute on function public.funnel_metrics(int) to service_role;

-- ── 4. delete_account forgets the visitor → account link ────────────────────────────────────────
-- Identical to 023 plus the analytics step. Kept whole so the function reads in one place.
create or replace function public.delete_account() returns void
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'must be signed in to delete your account' using errcode = '42501';
  end if;

  -- Hide + anonymise the profile. RLS (users_public_read: tombstoned_at is null) makes the row
  -- vanish from every read, so bylines on other users' saved/redone quests go blank, not dangling.
  update public.users
     set tombstoned_at = now(),
         handle = null,
         bio = null,
         avatar_path = null
   where id = v_uid;

  -- Soft-delete the user's posts: gone from feeds, rows retained so counts don't move.
  update public.posts
     set deleted_at = now()
   where user_id = v_uid
     and deleted_at is null;

  -- Forget which anonymous visitor ids were this person (027). Deleted, not nulled: an identify
  -- row with no account means nothing, and nulling could collide on the nulls-not-distinct key.
  -- The visit rows have no user_id and stay, so the denominator's history doesn't move.
  delete from public.analytics_events
   where kind = 'identify'
     and user_id = v_uid;

  -- Disable the login and scrub auth PII without deleting the row (a delete would cascade to
  -- posts). banned_until far in the future blocks any future sign-in; the email is replaced with
  -- a per-uid tombstone (unique, non-routable) so no real address remains and it can't collide.
  update auth.users
     set banned_until = 'infinity',
         email = 'deleted-' || v_uid::text || '@getgo.invalid',
         phone = null,
         raw_user_meta_data = '{}'::jsonb
   where id = v_uid;
end $$;

revoke execute on function public.delete_account() from public, anon;
grant execute on function public.delete_account() to authenticated;
