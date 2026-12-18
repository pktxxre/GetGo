-- 029_funnel_saver_posters.sql — gate #2 measures posting savers, not unrelated posters.
-- A saver-only account and a poster-only account previously produced a 100% post_rate even
-- though no saver posted. Keep 027's per-account and after-arrival controls, but intersect the
-- numerator with the qualifying saver cohort. Gate #3 still counts every real live post.

create or replace function public.funnel_metrics(p_days int default 7)
returns table (
  window_days  int,
  visitors     bigint,  -- distinct visitor ids that opened it (the only client-reported number)
  savers       bigint,  -- distinct ACCOUNTS, linked to a visitor seen in the window, that saved
  posters      bigint,  -- qualifying savers who also posted after their in-window arrival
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
  -- Gate #2 is "8% OF SAVERS post", not all posters divided by unrelated savers.
  -- Both actions must follow the arrival; they need not happen in save-then-post order.
  saved as (
    select l.user_id, l.first_day
    from linked l
    where exists (
      select 1 from public.saves sv
      where sv.user_id = l.user_id and sv.created_at >= l.first_day
    )
  ),
  converted as (
    select
      count(*) as savers,
      count(*) filter (
        where exists (
          select 1 from public.posts p
          where p.user_id = l.user_id
            and p.deleted_at is null
            and p.created_at >= l.first_day
        )
      ) as posters
    from saved l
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

