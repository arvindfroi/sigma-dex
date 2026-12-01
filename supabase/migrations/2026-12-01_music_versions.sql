-- The MUSIC page: producers' own versions of a game song (MIDI files), shown under the song (applied 2026-12-01).
-- Files live in the public storage bucket "music"; only the edge function "music-version" (which checks the
-- edit key) adds or removes them.
create table if not exists public.music_versions (
  id bigint generated always as identity primary key,
  song text not null check (song ~ '^SEQ_[A-Z0-9_]{1,60}$'),
  path text not null,
  title text check (char_length(title) <= 80),
  note text check (char_length(note) <= 300),
  editor text check (char_length(editor) <= 40),
  bytes integer,
  removed boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists music_versions_song on public.music_versions (song);
alter table public.music_versions enable row level security;
create policy "Anyone can see the music versions" on public.music_versions for select to anon, authenticated using (true);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('music', 'music', true, 1048576, array['audio/midi', 'audio/x-midi'])
on conflict (id) do nothing;

-- (later the same day) a version's game settings, set on the MUSIC page: the game sound per track ('auto',
-- 't<track>' = a track of the song, 'p<bank>:<program>'), and the loop in beats from the file's start
-- (loop_end null = the end of the song).
alter table public.music_versions add column if not exists sounds jsonb;
alter table public.music_versions add column if not exists loop_start real;
alter table public.music_versions add column if not exists loop_end real;
alter table public.music_versions add column if not exists updated_at timestamptz;
