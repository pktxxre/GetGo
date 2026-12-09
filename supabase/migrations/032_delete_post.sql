-- Author-only removal. Keep the completion and ledger rows: deleting a post must never
-- renumber someone else's stamped ordinal or reverse their reception/XP history.
create function public.delete_post(p_post_id uuid) returns uuid
  language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_post public.posts;
begin
  if v_uid is null or not exists (
    select 1 from public.users where id = v_uid and tombstoned_at is null
  ) then
    raise exception 'must be signed in to remove a post' using errcode = '42501';
  end if;

  -- Same denial for missing and other people's posts; never reveal a private post's owner.
  -- The row lock serializes overlapping retries, including a lost successful response.
  select * into v_post from public.posts
    where id = p_post_id and user_id = v_uid for update;
  if not found then
    raise exception 'post not available' using errcode = '42501';
  end if;

  update public.posts set deleted_at = coalesce(deleted_at, now()) where id = v_post.id;
  return v_post.id;
end $$;

revoke all on function public.delete_post(uuid) from public, anon;
grant execute on function public.delete_post(uuid) to authenticated;
