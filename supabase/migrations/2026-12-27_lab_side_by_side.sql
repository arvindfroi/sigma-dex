-- Claude's lab: the diagnosis compares everybody on the boards with each other, so the page needs everybody's numbers (until now it only got the best three of each board).
-- habits = six numbers about the team: how many Pokemon are the player's own, how many of them have a name, how many are in the team, how many of those have two stats
-- trained to the top, how far the strongest is above the rest, and how many fish bit. Rows from before have none of them. Nothing is removed, and the old page still works.
alter table public.lab_visits add column if not exists habits jsonb not null default '{}' check (jsonb_typeof(habits) = 'object' and pg_column_size(habits) < 400);

create or replace function public.lab_share(p jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare t text[]; c text[]; m text[]; y jsonb;
begin
  if pg_column_size(p) > 12000 then raise exception 'too much'; end if;
  perform pg_advisory_xact_lock(hashtext('lab_visits'));
  select coalesce(array_agg(d.species_id order by x.k), '{}') into t from jsonb_array_elements_text(p->'team') with ordinality x(v, k) join private.dex_ids d on d.species_id = x.v where x.k <= 6;
  select coalesce(array_agg(distinct d.species_id), '{}') into c from jsonb_array_elements_text(p->'caught') x(v) join private.dex_ids d on d.species_id = x.v;
  select coalesce(array_agg(distinct x.v), '{}') into m from jsonb_array_elements_text(p->'medals') x(v) where x.v ~ '^[a-z0-9-]{1,20}$';
  select coalesce(jsonb_object_agg(x.k, least(greatest((p->'habits'->>x.k)::numeric, 0), 99999)), '{}') into y from unnest(array['own', 'named', 'party', 'full', 'gap', 'fish']) x(k) where jsonb_typeof(p->'habits'->x.k) = 'number';
  if not exists (select 1 from public.lab_visits where id = (p->>'id')::uuid) and (select count(*) from public.lab_visits) >= 20000 then raise exception 'full'; end if;
  insert into public.lab_visits as s (id, n, who, game, minutes, badges, champion, points, money, spent, steps, wild, battles, eggs, fish_away, shiny, type, starter, team, caught, medals, habits)
  values ((p->>'id')::uuid, (select coalesce(max(o.n), 0) + 1 from public.lab_visits o), nullif(btrim(p->>'who'), ''), p->>'game', (p->>'minutes')::int, (p->>'badges')::int, (p->>'champion')::int, (p->>'points')::int, (p->>'money')::int, (p->>'spent')::int,
          (p->>'steps')::int, (p->>'wild')::int, (p->>'battles')::int, (p->>'eggs')::int, (p->>'fishAway')::int, (p->>'shiny')::int, p->>'type', p->>'starter', t, c, m, y)
  on conflict (id) do update set who = excluded.who, game = excluded.game, minutes = excluded.minutes, badges = excluded.badges, champion = excluded.champion, points = excluded.points,
    money = excluded.money, spent = excluded.spent, steps = excluded.steps, wild = excluded.wild, battles = excluded.battles, eggs = excluded.eggs, fish_away = excluded.fish_away,
    shiny = excluded.shiny, type = excluded.type, starter = excluded.starter, team = excluded.team, caught = excluded.caught, medals = excluded.medals, habits = excluded.habits, updated_at = now();
end $$;

create or replace function public.lab_summary(me uuid default null) returns jsonb language sql stable security definer set search_path = '' as $$
  with v as (select * from public.lab_visits),
  m as (select v.id, v.who, v.n, x.k, x.val from v cross join lateral (values ('money', v.money::bigint), ('spent', v.spent::bigint), ('points', v.points::bigint), ('caught', cardinality(v.caught)::bigint),
      ('minutes', v.minutes::bigint), ('steps', v.steps::bigint), ('battles', v.battles::bigint), ('wild', v.wild::bigint), ('shiny', v.shiny::bigint), ('eggs', v.eggs::bigint),
      ('fishAway', v.fish_away::bigint), ('pace', case when v.badges >= 3 then -(v.minutes / v.badges)::bigint end)) x(k, val) where x.val <> 0),
  r as (select m.*, rank() over (partition by m.k order by m.val desc) place, row_number() over (partition by m.k order by m.val desc, m.n) line from m)
  select jsonb_build_object(
    'players', (select count(*) from v), 'minutes', (select coalesce(sum(minutes), 0) from v), 'steps', (select coalesce(sum(steps::bigint), 0) from v), 'money', (select coalesce(sum(money), 0) from v),
    'champions', (select count(*) from v where champion > 0),
    'boards', (select coalesce(jsonb_object_agg(k, b), '{}') from (select k, jsonb_build_object('top', jsonb_agg(jsonb_build_object('who', who, 'n', n, 'v', val, 'place', place, 'me', id is not distinct from me) order by line) filter (where line <= 3),
        'mine', (jsonb_agg(jsonb_build_object('v', val, 'place', place)) filter (where id = me))->0, 'of', count(*)) b from r group by k) a),
    'road', (select coalesce(jsonb_agg(jsonb_build_object('who', who, 'n', n, 'badges', badges, 'champion', champion > 0, 'starter', starter, 'me', id is not distinct from me) order by badges desc, minutes), '[]')
        from (select * from v order by updated_at desc limit 200) a),
    'numbers', (select coalesce(jsonb_agg(jsonb_build_object('n', n, 'me', id is not distinct from me, 'minutes', minutes, 'badges', badges, 'caught', cardinality(caught), 'steps', steps, 'battles', battles, 'wild', wild, 'money', money,
        'spent', spent, 'eggs', eggs, 'habits', habits) order by n), '[]') from (select * from v order by updated_at desc limit 200) a),
    'starters', (select coalesce(jsonb_object_agg(starter, c), '{}') from (select starter, count(*) c from v where starter is not null group by 1) a),
    'types', (select coalesce(jsonb_object_agg(type, c), '{}') from (select type, count(*) c from v group by 1) a),
    'medals', (select coalesce(jsonb_object_agg(x, c), '{}') from (select x, count(*) c from v, unnest(v.medals) x group by 1) a),
    'mons', (select coalesce(jsonb_object_agg(x, jsonb_build_array(teams, boxes)), '{}') from (select x, sum(t) teams, sum(b) boxes from
        (select x, 1 t, 0 b from v, unnest(v.team) x union all select x, 0, 1 from v, unnest(v.caught) x) q group by 1) a),
    'cards', (select coalesce(jsonb_agg(jsonb_build_object('who', who, 'n', n, 'type', type, 'minutes', minutes, 'badges', badges, 'caught', cardinality(caught), 'champion', champion > 0, 'team', team, 'me', id is not distinct from me) order by updated_at desc), '[]')
        from (select * from v order by updated_at desc limit 24) a)) $$;
