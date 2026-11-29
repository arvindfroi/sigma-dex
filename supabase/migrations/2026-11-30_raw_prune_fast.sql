-- raw_prune_candidates ran into the statement timeout (2026-11-30).
-- The nightly prune_raws failed on 11-28 and 11-29 ("canceling statement due to statement timeout"), so raws piled up
-- and the storage reached 1.43 GB of the free plan's 1.1 GB. For every try with a raw (10.5k), the old function ran
-- EXISTS on sprite_tries.parent_try and on sprite_jobs.from_try / with_try, and none of those columns had an index:
-- about 165 million row checks once there were 11.4k tries and 4.4k jobs.
-- Now the three columns have indexes, and the function collects the tries that something starts from, and the raws a
-- sprite set points to, ONCE (hash joins) instead of asking per try (the set check alone was 8.4 million comparisons).
-- The rule is the same as on 2026-11-13: a raw may go when no try that has it is picked or has a try or job made from
-- it, all its tries finished more than p_days (at least 1) ago, no sprite set points to it and it is not an uploaded
-- picture.
create index if not exists sprite_tries_parent_try on public.sprite_tries (parent_try) where parent_try is not null;
create index if not exists sprite_jobs_from_try on public.sprite_jobs (from_try) where from_try is not null;
create index if not exists sprite_jobs_with_try on public.sprite_jobs (with_try) where with_try is not null;

create or replace function public.raw_prune_candidates(p_days integer)
returns table (path text, bytes bigint) language sql stable security definer set search_path = '' as $$
  with used as (               -- tries something was made from or starts from
    select parent_try as id from public.sprite_tries where parent_try is not null
    union select from_try from public.sprite_jobs where from_try is not null
    union select with_try from public.sprite_jobs where with_try is not null),
  r as (
    select t.raw as path, bool_or(t.picked or u.id is not null) as keep, max(coalesce(t.finished_at, t.created_at)) as newest
      from public.sprite_tries t left join used u on u.id = t.id
     where t.raw is not null
     group by t.raw),
  set_raws as (                -- raws a sprite set points to
    select raw_front as p from public.sprite_candidates where raw_front is not null
    union select raw_back from public.sprite_candidates where raw_back is not null)
  select r.path, (o.metadata->>'size')::bigint
    from r join storage.objects o on o.bucket_id = 'art' and o.name = r.path
   where not r.keep
     and r.newest < now() - make_interval(days => greatest(coalesce(p_days, 1), 1))
     and not exists (select 1 from set_raws s where s.p = r.path)
     and not exists (select 1 from public.species_images i where i.path = r.path);
$$;
revoke all on function public.raw_prune_candidates(integer) from public, anon, authenticated;
