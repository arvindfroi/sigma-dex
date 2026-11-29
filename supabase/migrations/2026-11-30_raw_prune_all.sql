-- Every raw leaves the website once the Legion's backup holds it (2026-11-30).
-- Arvind, told the raws are the image generator's big pictures that the sprites are made from: what people see and edit
-- are the finished sprites, so the raws "trengs ikke på nettsiden lenger. vi kan ha de på legion ... bare greit å ha";
-- keep every picked sprite and last week's, as processed pictures. Until now the raws of picked tries, of tries
-- something was made from and of sprite sets stayed on the website: about 630 MB of the free plan's 1.1 GB.
--
-- Now every raw of a studio try (sprite_tries.raw) and of a sprite set (sprite_candidates.raw_front / raw_back) is
-- listed once everything that has it finished more than p_days ago (at least 1), unless the same file is also a
-- picture something shows (a try's image, animation or map figure, a set's finished pictures, an upload). The
-- finished pictures themselves are never listed. As before, the backup sends what it holds and only files held at the
-- same size are removed; the paths stay in the tables and the files stay in D:\SigmaBackup\files\<path>.
create or replace function public.raw_prune_candidates(p_days integer)
returns table (path text, bytes bigint) language sql stable security definer set search_path = '' as $$
  with raws as (
    select t.raw as p, coalesce(t.finished_at, t.created_at) as at from public.sprite_tries t where t.raw is not null
    union all select c.raw_front, c.created_at from public.sprite_candidates c where c.raw_front is not null
    union all select c.raw_back, c.created_at from public.sprite_candidates c where c.raw_back is not null),
  r as (select p, max(at) as newest from raws group by p),
  shown as (                   -- pictures something shows: never removed, even if a raw path were the same file
    select x.p from public.sprite_tries t cross join lateral (values (t.image), (t.anim), (t.overworld)) x(p) where x.p is not null
    union select x.p from public.sprite_candidates c
      cross join lateral (values (c.front), (c.back), (c.icon), (c.follower), (c.front2), (c.back2), (c.preview)) x(p) where x.p is not null
    union select i.path from public.species_images i)
  select r.p, (o.metadata->>'size')::bigint
    from r join storage.objects o on o.bucket_id = 'art' and o.name = r.p
   where r.newest < now() - make_interval(days => greatest(coalesce(p_days, 1), 1))
     and not exists (select 1 from shown s where s.p = r.p);
$$;
revoke all on function public.raw_prune_candidates(integer) from public, anon, authenticated;
