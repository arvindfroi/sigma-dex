-- The walkthrough's progress on the player's profile (site/guide/progress.js; Arvind 28 December 2026: "progress blir lagret på din profil").
-- A row is found only by its code of eight letters, and only the code's hash is kept: nobody can list profiles or read somebody else's.
create table if not exists public.guide_profiles (
  id bytea primary key,
  name text not null default '' check (char_length(name) <= 24),
  done jsonb not null default '{}' check (jsonb_typeof(done) = 'object' and pg_column_size(done) < 120000),
  notes jsonb not null default '{}' check (jsonb_typeof(notes) = 'object' and pg_column_size(notes) < 40000),
  made timestamptz not null default now(),
  changed timestamptz not null default now()
);
alter table public.guide_profiles enable row level security;
revoke all on public.guide_profiles from anon, authenticated;
-- one call for everything: puts what the device knows together with what is stored (the newest tick or untick of every line wins) and gives the whole back. null = no such profile.
create or replace function public.guide_sync(p_code text, p_name text, p_done jsonb, p_notes jsonb, p_new boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare k bytea; r public.guide_profiles; d jsonb; n jsonb;
begin
  if p_code !~ '^[0-9A-Z]{8}$' or jsonb_typeof(p_done) <> 'object' or jsonb_typeof(p_notes) <> 'object' or pg_column_size(p_done) > 120000 or pg_column_size(p_notes) > 40000 then raise exception 'bad'; end if;
  if exists (select 1 from jsonb_each(p_done) e where jsonb_typeof(e.value) <> 'number' or e.key !~ '^[a-z0-9/_-]{1,60}$') then raise exception 'bad'; end if;
  if exists (select 1 from jsonb_each(p_notes) e where jsonb_typeof(e.value) <> 'array' or jsonb_array_length(e.value) <> 2 or jsonb_typeof(e.value->1) <> 'number' or char_length(e.value->>0) > 60 or e.key !~ '^[a-z0-9/_-]{1,60}$') then raise exception 'bad'; end if;
  k := sha256(convert_to('guide:' || p_code, 'UTF8'));
  select * into r from public.guide_profiles where id = k for update;
  if not found then
    if not p_new then return null; end if;
    if (select count(*) from public.guide_profiles) >= 20000 then raise exception 'full'; end if;
    insert into public.guide_profiles (id, name, done, notes) values (k, left(btrim(coalesce(p_name, '')), 24), p_done, p_notes) returning * into r;
  else
    if p_new then return null; end if;
    select coalesce(jsonb_object_agg(q.key, q.value), '{}') into d from (select distinct on (u.key) u.key, u.value from (select * from jsonb_each(r.done) union all select * from jsonb_each(p_done)) u order by u.key, abs((u.value #>> '{}')::numeric) desc) q;
    select coalesce(jsonb_object_agg(q.key, q.value), '{}') into n from (select distinct on (u.key) u.key, u.value from (select * from jsonb_each(r.notes) union all select * from jsonb_each(p_notes)) u order by u.key, (u.value->>1)::numeric desc) q;
    if d is distinct from r.done or n is distinct from r.notes or (btrim(coalesce(p_name, '')) <> '' and left(btrim(p_name), 24) <> r.name) then
      update public.guide_profiles set done = d, notes = n, name = coalesce(nullif(left(btrim(coalesce(p_name, '')), 24), ''), r.name), changed = now() where id = k returning * into r;
    end if;
  end if;
  return jsonb_build_object('name', r.name, 'done', r.done, 'notes', r.notes);
end $$;
revoke all on function public.guide_sync(text, text, jsonb, jsonb, boolean) from public;
grant execute on function public.guide_sync(text, text, jsonb, jsonb, boolean) to anon, authenticated;
