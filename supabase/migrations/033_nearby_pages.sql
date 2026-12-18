-- Stable nearby continuation without depending on a still-visible anchor row. The cursor
-- carries the final displayed post's original geography (EWKB text) and UUID. Recompute its
-- distance from the SAME browsing origin, even after the post is hidden/deleted. No offsets,
-- rounded client-side distances, or privileged reads. Existing feed_nearby remains compatible.
create or replace function public.feed_nearby_page(
  p_lon double precision,
  p_lat double precision,
  p_limit integer default 41,
  p_after_point text default null,
  p_after_id uuid default null
) returns setof public.posts
  language plpgsql
  stable
  security invoker
  set search_path = ''
as $$
declare
  origin extensions.geography(Point, 4326);
  anchor extensions.geography(Point, 4326);
  boundary double precision;
begin
  -- BETWEEN also rejects infinities/NaN. Reject partial cursors rather than silently
  -- restarting at the first page. Coordinates/cursors are ephemeral request data only.
  if p_lon is null or p_lat is null or not (p_lon between -180 and 180)
    or not (p_lat between -90 and 90)
    or ((p_after_point is null) <> (p_after_id is null)) then
    raise exception 'Invalid nearby origin or cursor' using errcode = '22023';
  end if;
  origin := extensions.st_setsrid(extensions.st_makepoint(p_lon, p_lat), 4326)::extensions.geography;
  if p_after_point is not null then
    -- Exactly the point wire representation selected by the client, not SQL/WKT syntax.
    if p_after_point !~ '^[0-9A-Fa-f]{50}$' then
      raise exception 'Invalid nearby cursor point' using errcode = '22023';
    end if;
    anchor := p_after_point::extensions.geography;
    if extensions.st_isempty(anchor::extensions.geometry) then
      raise exception 'Invalid nearby cursor point' using errcode = '22023';
    end if;
    boundary := anchor operator(extensions.<->) origin;
  end if;
  return query
    select p.* from public.posts p
    where p.deleted_at is null and p.geog is not null
      and not extensions.st_isempty(p.geog::extensions.geometry)
      and (boundary is null
        or (p.geog operator(extensions.<->) origin, p.id) > (boundary, p_after_id))
    order by p.geog operator(extensions.<->) origin, p.id
    limit greatest(0, least(coalesce(p_limit, 41), 101));
end;
$$;

revoke all on function public.feed_nearby_page(double precision, double precision, integer, text, uuid) from public;
grant execute on function public.feed_nearby_page(double precision, double precision, integer, text, uuid) to anon, authenticated;
