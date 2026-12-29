-- Claude's lab: a row belongs to a player AND a save, not to the save alone. Two friends turned out to have the same hidden Trainer number and wrote over each other.
-- The page still sends the number made from the save (id) and the name; the row's own id is worked out here from both, so pages that were open before the change get
-- the right row too. No name: the save alone, as before. Applied 2026-12-29 as lab_player_and_save.
create or replace function private.lab_row(seal uuid, who text) returns uuid language sql stable set search_path = '' as $$
  select case when btrim(coalesce(who, '')) = '' then seal else encode(substring(sha256(convert_to('lab:' || seal || ':' || lower(btrim(who)), 'UTF8')) from 1 for 16), 'hex')::uuid end $$;
revoke all on function private.lab_row(uuid, text) from public;

-- Once only: the rows that are there move to their new ids, with their journeys, and the big answer moves out of reach behind the new lab_summary.
do $$ begin
  if to_regprocedure('private.lab_summary(uuid)') is null then
    alter table public.lab_journey drop constraint lab_journey_id_fkey, add constraint lab_journey_id_fkey foreign key (id) references public.lab_visits (id) on update cascade on delete cascade;
    update public.lab_visits set id = private.lab_row(id, who);
    alter function public.lab_summary(uuid) set schema private;
    revoke all on function private.lab_summary(uuid) from public, anon, authenticated;
    drop function public.lab_remove(uuid);
  end if;
end $$;

-- me and gone: the number made from the save; who: the name that the player is on the boards with. Change what the page gets in private.lab_summary(uuid).
create or replace function public.lab_summary(me uuid default null, who text default null) returns jsonb language sql stable security definer set search_path = '' as $$ select private.lab_summary(private.lab_row(me, who)) $$;
create or replace function public.lab_remove(gone uuid, who text default null) returns void language sql security definer set search_path = '' as $$ delete from public.lab_visits v where v.id = private.lab_row(lab_remove.gone, lab_remove.who) $$;      -- lab_remove.who, not who: the table has a column with that name
revoke all on function public.lab_summary(uuid, text), public.lab_remove(uuid, text) from public;
grant execute on function public.lab_summary(uuid, text), public.lab_remove(uuid, text) to anon, authenticated;

create or replace function public.lab_share(p jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare t text[]; c text[]; m text[]; y jsonb; row_id uuid := private.lab_row((p->>'id')::uuid, p->>'who'); was_id uuid;
begin
  if pg_column_size(p) > 12000 then raise exception 'too much'; end if;
  perform pg_advisory_xact_lock(hashtext('lab_visits'));
  if p ? 'was' then                                         -- the same player under a new name: the row moves along, and joins the one that is there already
    was_id := private.lab_row((p->>'id')::uuid, p->>'was');
    if was_id <> row_id then
      if exists (select 1 from public.lab_visits where id = row_id) then
        insert into public.lab_journey select row_id, minutes, badges, caught, steps, battles, money, points from public.lab_journey where id = was_id on conflict do nothing;
        delete from public.lab_visits where id = was_id;
      else update public.lab_visits set id = row_id where id = was_id; end if;
    end if;
  end if;
  select coalesce(array_agg(d.species_id order by x.k), '{}') into t from jsonb_array_elements_text(p->'team') with ordinality x(v, k) join private.dex_ids d on d.species_id = x.v where x.k <= 6;
  select coalesce(array_agg(distinct d.species_id), '{}') into c from jsonb_array_elements_text(p->'caught') x(v) join private.dex_ids d on d.species_id = x.v;
  select coalesce(array_agg(distinct x.v), '{}') into m from jsonb_array_elements_text(p->'medals') x(v) where x.v ~ '^[a-z0-9-]{1,20}$';
  select coalesce(jsonb_object_agg(x.k, least(greatest((p->'habits'->>x.k)::numeric, 0), 99999)), '{}') into y from unnest(array['own', 'named', 'party', 'full', 'gap', 'fish']) x(k) where jsonb_typeof(p->'habits'->x.k) = 'number';
  if not exists (select 1 from public.lab_visits where id = row_id) and (select count(*) from public.lab_visits) >= 20000 then raise exception 'full'; end if;
  insert into public.lab_visits as s (id, n, who, game, minutes, badges, champion, points, money, spent, steps, wild, battles, eggs, fish_away, shiny, type, starter, team, caught, medals, habits)
  values (row_id, (select coalesce(max(o.n), 0) + 1 from public.lab_visits o), nullif(btrim(p->>'who'), ''), p->>'game', (p->>'minutes')::int, (p->>'badges')::int, (p->>'champion')::int, (p->>'points')::int, (p->>'money')::int, (p->>'spent')::int,
          (p->>'steps')::int, (p->>'wild')::int, (p->>'battles')::int, (p->>'eggs')::int, (p->>'fishAway')::int, (p->>'shiny')::int, p->>'type', p->>'starter', t, c, m, y)
  on conflict (id) do update set who = excluded.who, game = excluded.game, minutes = excluded.minutes, badges = excluded.badges, champion = excluded.champion, points = excluded.points,
    money = excluded.money, spent = excluded.spent, steps = excluded.steps, wild = excluded.wild, battles = excluded.battles, eggs = excluded.eggs, fish_away = excluded.fish_away,
    shiny = excluded.shiny, type = excluded.type, starter = excluded.starter, team = excluded.team, caught = excluded.caught, medals = excluded.medals, habits = excluded.habits, updated_at = now() where excluded.minutes >= s.minutes;
  update public.lab_visits set who = nullif(btrim(p->>'who'), '') where id = row_id and who is distinct from nullif(btrim(p->>'who'), '');
  insert into public.lab_journey (id, minutes, badges, caught, steps, battles, money, points)
  values (row_id, (p->>'minutes')::int, (p->>'badges')::int, cardinality(c), (p->>'steps')::int, (p->>'battles')::int, (p->>'money')::int, (p->>'points')::int)
  on conflict (id, minutes) do update set badges = excluded.badges, caught = excluded.caught, steps = excluded.steps, battles = excluded.battles, money = excluded.money, points = excluded.points;
  delete from public.lab_journey j where j.id = row_id and j.minutes in (select minutes from (select minutes, row_number() over (order by minutes) k, count(*) over () all_of from public.lab_journey where id = row_id) q where all_of > 60 and k = all_of / 2);
end $$;
