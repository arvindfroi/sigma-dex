-- Everybody in Claude's lab (site/lab/): boards, the road, the most and least loved Pokemon. Applied 2026-12-25 on Arvind's yes. (Replaces play_stats.sql in sigma-origin release/stats, which was never applied.)
-- A row = one journey. Its id is worked out in the player's browser from the save's own hidden Trainer number, so the same journey from a phone and a computer is
-- one row, and nobody else can change it. The id is never given out. `who` is the name from the website's NAME field, or nothing ("Subject 14").
-- Sent only after the player pressed the button: numbers, diagnosis, medal ids and ids of public Pokemon. No nickname, no place, no date from the save.
create table public.lab_visits (
  id uuid primary key,
  n int not null unique,                                                    -- counted up by lab_share, without holes
  who text check (char_length(who) between 1 and 20 and who !~ '[[:cntrl:]<>]'),
  game text not null check (game in ('glory', 'grave')),
  minutes int not null check (minutes between 0 and 599999),
  badges int not null check (badges between 0 and 16),
  champion int not null check (champion between 0 and 9999),
  points int not null check (points between 0 and 5000),
  money int not null check (money between 0 and 9999999),
  spent int not null check (spent between 0 and 999999999),
  steps int not null check (steps between 0 and 1999999998),
  wild int not null check (wild between 0 and 999999999),
  battles int not null check (battles between 0 and 999999999),
  eggs int not null check (eggs between 0 and 999999999),
  fish_away int not null check (fish_away between 0 and 65535),
  shiny int not null check (shiny between 0 and 726),
  type text not null check (type in ('collector', 'sprinter', 'wanderer', 'brawler', 'grass', 'heart', 'scientist', 'angler', 'eggs', 'star', 'saver', 'fresh')),
  starter text check (starter in ('leafing', 'torchbat', 'waffy')),
  team text[] not null default '{}' check (cardinality(team) <= 6),
  caught text[] not null default '{}' check (cardinality(caught) <= 241),
  medals text[] not null default '{}' check (cardinality(medals) <= 100),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
alter table public.lab_visits enable row level security;
revoke all on public.lab_visits from anon, authenticated;

create function public.lab_share(p jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare t text[]; c text[]; m text[];
begin
  if pg_column_size(p) > 12000 then raise exception 'too much'; end if;
  perform pg_advisory_xact_lock(hashtext('lab_visits'));
  select coalesce(array_agg(d.species_id order by x.k), '{}') into t from jsonb_array_elements_text(p->'team') with ordinality x(v, k) join private.dex_ids d on d.species_id = x.v where x.k <= 6;
  select coalesce(array_agg(distinct d.species_id), '{}') into c from jsonb_array_elements_text(p->'caught') x(v) join private.dex_ids d on d.species_id = x.v;
  select coalesce(array_agg(distinct x.v), '{}') into m from jsonb_array_elements_text(p->'medals') x(v) where x.v ~ '^[a-z0-9-]{1,20}$';
  if not exists (select 1 from public.lab_visits where id = (p->>'id')::uuid) and (select count(*) from public.lab_visits) >= 20000 then raise exception 'full'; end if;
  insert into public.lab_visits as s (id, n, who, game, minutes, badges, champion, points, money, spent, steps, wild, battles, eggs, fish_away, shiny, type, starter, team, caught, medals)
  values ((p->>'id')::uuid, (select coalesce(max(o.n), 0) + 1 from public.lab_visits o), nullif(btrim(p->>'who'), ''), p->>'game', (p->>'minutes')::int, (p->>'badges')::int, (p->>'champion')::int, (p->>'points')::int, (p->>'money')::int, (p->>'spent')::int,
          (p->>'steps')::int, (p->>'wild')::int, (p->>'battles')::int, (p->>'eggs')::int, (p->>'fishAway')::int, (p->>'shiny')::int, p->>'type', p->>'starter', t, c, m)
  on conflict (id) do update set who = excluded.who, game = excluded.game, minutes = excluded.minutes, badges = excluded.badges, champion = excluded.champion, points = excluded.points,
    money = excluded.money, spent = excluded.spent, steps = excluded.steps, wild = excluded.wild, battles = excluded.battles, eggs = excluded.eggs, fish_away = excluded.fish_away,
    shiny = excluded.shiny, type = excluded.type, starter = excluded.starter, team = excluded.team, caught = excluded.caught, medals = excluded.medals, updated_at = now();
end $$;

create function public.lab_remove(gone uuid) returns void language sql security definer set search_path = '' as $$ delete from public.lab_visits where id = gone $$;

-- Everything the page shows, in one answer. me = the asker's own journey, for "you are number 7". boards: the best three of each kind; pace = minutes per badge, sent as
-- a minus number so that the fastest is the highest. mons: how many teams and how many boxes each Pokemon is in. road: who stands at how many badges.
create function public.lab_summary(me uuid default null) returns jsonb language sql stable security definer set search_path = '' as $$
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
    'starters', (select coalesce(jsonb_object_agg(starter, c), '{}') from (select starter, count(*) c from v where starter is not null group by 1) a),
    'types', (select coalesce(jsonb_object_agg(type, c), '{}') from (select type, count(*) c from v group by 1) a),
    'medals', (select coalesce(jsonb_object_agg(x, c), '{}') from (select x, count(*) c from v, unnest(v.medals) x group by 1) a),
    'mons', (select coalesce(jsonb_object_agg(x, jsonb_build_array(teams, boxes)), '{}') from (select x, sum(t) teams, sum(b) boxes from
        (select x, 1 t, 0 b from v, unnest(v.team) x union all select x, 0, 1 from v, unnest(v.caught) x) q group by 1) a),
    'cards', (select coalesce(jsonb_agg(jsonb_build_object('who', who, 'n', n, 'type', type, 'minutes', minutes, 'badges', badges, 'caught', cardinality(caught), 'champion', champion > 0, 'team', team, 'me', id is not distinct from me) order by updated_at desc), '[]')
        from (select * from v order by updated_at desc limit 24) a)) $$;

revoke all on function public.lab_share(jsonb), public.lab_remove(uuid), public.lab_summary(uuid) from public;
grant execute on function public.lab_share(jsonb), public.lab_remove(uuid), public.lab_summary(uuid) to anon, authenticated;
