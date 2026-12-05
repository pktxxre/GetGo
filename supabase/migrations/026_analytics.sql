-- 026_analytics.sql — T19, the Validation Gate instrument.
--
-- The launch plan is web-first: a TikTok link lands hundreds of cold visitors on the web build,
-- and three numbers decide kill/continue (HANDOFF.md → "The three gates"):
--
--     ≥25% of visitors save   ·   ≥8% of savers post   ·   ≥20 real posts / 7d
--
-- Every one of those is a ratio over **visitors**, and a visitor has no account — that's the whole
-- point of the funnel. Nothing in the schema until now could count a person who arrived and left,
-- so the denominator did not exist and the gate was unmeasurable. This table is that denominator.
--
-- ── What is deliberately NOT tracked ────────────────────────────────────────────────────────────
-- Only two event kinds exist, and neither is a behaviour event:
--
--   `visit`     — someone opened the app. One row per visitor per day.
--   `identify`  — this visitor is now signed in as this user. The visitor→account link.
--
-- Saves and posts are NOT events. They are counted from `saves` and `posts` — the real rows, the
-- ones RLS and `create_post` already guard. A client-reported "i saved!" event would be trivially
-- spoofable and would drift from the truth the moment a write failed halfway. So the client is
-- trusted with exactly one thing it alone knows (that an anonymous browser session exists, and
-- which account it became) and nothing it could lie about to flatter the metric.
--
-- The failure direction this buys is the safe one: a spammer can only inflate the *denominator*,
-- which makes the conversion rate look **worse**, never better. There is no shape of abuse here
-- that manufactures a passing gate.
--
-- ── Privacy ─────────────────────────────────────────────────────────────────────────────────────
-- `visitor_id` is a random uuid the client generates and stores. It is not a device id, not a
-- fingerprint, not derived from anything about the person. No IP, no user-agent, no PII. The only
-- identifying thing here is the `user_id` the visitor themself signed in as. This needs to stay
-- true for the App Store privacy labels (W3) — if a column is ever added that narrows a row to a
-- real person, the label changes with it.

create type analytics_event_kind as enum ('visit', 'identify');

create table public.analytics_events (
  id         uuid primary key default gen_random_uuid(),

  -- Anonymous, client-generated, persisted across launches. The funnel denominator.
  visitor_id uuid not null,

  kind       analytics_event_kind not null,

  -- Null until this visitor signs in. `on delete set null` and NOT cascade on purpose: when an
  -- account is torn down (023 tombstones, never deletes, but the FK must be right regardless) the
  -- visit still happened and must keep counting toward the denominator. Dropping the row would
  -- silently shrink the funnel's history — the same "one user's action rewrites another's past"
  -- failure CLAUDE.md forbids, applied to the measurement instead of the archive.
  user_id    uuid references public.users (id) on delete set null,

  -- Campaign tag off the landing URL (`?s=tiktok-3`), so one bad video doesn't get averaged into
  -- a good one. A label, never prose.
  source     text,

  -- 'web' | 'ios' | 'android'. Web is the funnel; native is sequenced behind the gate, and mixing
  -- the two into one conversion rate would measure neither.
  platform   text,

  -- Bucket for the uniqueness key below. Default, not generated from created_at, so a backfill or
  -- a replayed event can state which day it belongs to.
  day        date not null default current_date,
  created_at timestamptz not null default now(),

  constraint analytics_source_len   check (source   is null or char_length(source)   between 1 and 60),
  constraint analytics_platform_len check (platform is null or char_length(platform) between 1 and 16)
);

-- The uniqueness key — same discipline as the XP ledger (CLAUDE.md): a retried or duplicated write
-- must never inflate a count. `nulls not distinct` is load-bearing and silent if wrong: `user_id`
-- is NULL for every anonymous visit, and under default NULL-distinct semantics each of those rows
-- would be unique, so one visitor refreshing the page all day would count as a hundred visitors
-- and crater the conversion rate. One row per (visitor, kind, account, day) is the contract.
create unique index analytics_events_key
  on public.analytics_events (visitor_id, kind, user_id, day) nulls not distinct;

-- The metrics scan by window, then group by visitor; both reads start from the day bucket.
create index analytics_events_day on public.analytics_events (day, kind);

alter table public.analytics_events enable row level security;

-- Anyone may record their own arrival — anon included, since a cold visitor with no account is
-- precisely who the denominator is counting. The one thing checked is that an event cannot be
-- attributed to an account that isn't yours: anon has a null auth.uid(), so anon can only ever
-- write a null user_id, and a signed-in client can only ever write its own.
create policy analytics_insert on public.analytics_events
  for insert with check (user_id is null or user_id = auth.uid());

-- No select / update / delete policy, by design. The table is append-only and write-only from the
-- client's side: a visitor cannot read the funnel back, which keeps the whole traffic picture (and
-- the visitor→account map) off the wire. Reading is service-role only, via funnel_metrics() below.
--
-- Note for anyone tempted to "fix" the client's duplicate handling with an upsert: PostgREST
-- compiles every upsert into an UPDATE-capable statement, so it needs an UPDATE policy, and adding
-- one would hand visitors the ability to rewrite their own trail. The client therefore does a
-- plain insert and lets the unique index above reject the same-day repeat (lib/analytics.ts).

grant insert on public.analytics_events to anon, authenticated;

-- ── The gate, as one query ──────────────────────────────────────────────────────────────────────
-- "All three kill/continue numbers queryable with a real visitor denominator" (HANDOFF.md
-- acceptance for T19). Counts visitors from the events; counts saves and posts from the real
-- tables, joined back through the identify link.
create or replace function public.funnel_metrics(p_days int default 7)
returns table (
  window_days  int,
  visitors     bigint,  -- distinct people who opened it
  savers       bigint,  -- ...who went on to save something
  posters      bigint,  -- ...who went on to post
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
  -- Every visitor seen in the window. This is the denominator, and the only number that comes
  -- from client-reported data.
  seen as (
    select distinct e.visitor_id
    from public.analytics_events e, window_start w
    where e.kind = 'visit' and e.day >= w.d
  ),
  -- visitor → account, for visitors seen in the window. A visitor who signed in on a later day
  -- still links back, so a save on day 3 is credited to the day-1 arrival that earned it.
  linked as (
    select distinct e.visitor_id, e.user_id
    from public.analytics_events e
    join seen s on s.visitor_id = e.visitor_id
    where e.kind = 'identify' and e.user_id is not null
  ),
  converted as (
    select
      count(distinct l.visitor_id) filter (
        where exists (select 1 from public.saves sv where sv.user_id = l.user_id)
      ) as savers,
      count(distinct l.visitor_id) filter (
        where exists (
          select 1 from public.posts p
          where p.user_id = l.user_id and p.deleted_at is null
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
    -- nullif, not a zero guard: with no visitors yet the rate is *unknown*, and reporting 0.00
    -- would read as "nobody converts" — a failing gate invented out of an empty table.
    round(c.savers::numeric  / nullif((select count(*) from seen), 0), 4),
    round(c.posters::numeric / nullif(c.savers, 0), 4)
  from converted c, volume v;
$$;

-- Service role only. The funnel is business intelligence, not public reportage — and the raw
-- visitor→account map behind it is exactly what the missing select policy above withholds. Leaving
-- execute on PUBLIC would hand it all back through the front door: a definer function runs as its
-- owner, so it reads straight past the RLS that protects the table.
revoke execute on function public.funnel_metrics(int) from public, anon, authenticated;
grant execute on function public.funnel_metrics(int) to service_role;
