-- Frame 1 of the battle animation previews (2026-11-30; Arvind: "når jeg redigerer frame 2 av en animasjon så blir
-- previewen feil og jeg ser ikke de som er front 1 og 2 som jeg faktisk har valgt").
-- A preview plays frame 1 and frame 2 with the borrowed battle animation. The drawing PC took frame 1 from the frame-2
-- try's parent. A frame 2 drawn on in the editor is a new try whose parent is the frame 2 it was drawn on, so its
-- preview played the OLD frame 2 against the new one and the picked front never showed (Mega Monarkhan, try 11462).
-- A frame 2 drawn on the saved sprite has no parent at all, so its preview could not be made.
-- Now:
-- 1. frame_one_of(try): the front or back a frame 2 was drawn from (past the frame 2s it was drawn on).
-- 2. request_anim_preview takes the frame 1 the website shows next to it (the PICKED front / back), kept in the job's
--    with_try; without it, frame_one_of. The same preview is made again when frame 1 is another picture.
-- 3. The claim sends that frame 1 as the from-try's parent of an 'animprev' job, which is what the drawing PC plays
--    (scripts/anim_preview.py run_job), so the PC needs no change.
-- 4. sprite_tries.anim_frame1: the picture of frame 1 the preview was played with, set when the preview is handed in.
--    The website shows a preview only when it was played with the frame 1 shown next to it.

alter table public.sprite_tries add column if not exists anim_frame1 text;

-- Every preview so far was played with the try's parent picture (anim_preview.after_try and run_job).
update public.sprite_tries t set anim_frame1 = p.image
  from public.sprite_tries p
 where t.anim is not null and t.anim_frame1 is null and p.id = t.parent_try;

create or replace function public.frame_one_of(p_try bigint)
returns bigint language plpgsql stable security definer set search_path = '' as $function$
declare x public.sprite_tries; p public.sprite_tries; n integer := 0;
begin
  select * into x from public.sprite_tries where id = p_try;
  if not found then return null; end if;
  while x.parent_try is not null and n < 100 loop
    select * into p from public.sprite_tries where id = x.parent_try;
    if not found then return null; end if;
    if p.stage <> x.stage then return p.id; end if;
    x := p; n := n + 1;
  end loop;
  return null;
end $function$;
revoke all on function public.frame_one_of(bigint) from public, anon, authenticated;

drop function if exists public.request_anim_preview(bigint, text, text);
create or replace function public.request_anim_preview(p_try bigint, p_donor text, p_editor text, p_frame1 bigint default null)
returns bigint language plpgsql security definer set search_path = '' as $function$
declare t public.sprite_tries; f public.sprite_tries; j public.sprite_jobs; new_id bigint;
begin
  select * into t from public.sprite_tries where id = p_try and stage in ('front2', 'back2') and status in ('done', 'broken') and image is not null;
  if not found then raise exception 'That frame 2 does not exist'; end if;
  if p_donor is null or p_donor !~ '^[A-Za-z0-9 .''’:♀♂é-]{2,20}$' then raise exception 'Which Pokemon''s animation?'; end if;
  -- frame 1: the picked front or back the website shows next to it, else the one this frame 2 was drawn from
  if p_frame1 is not null then
    select * into f from public.sprite_tries where id = p_frame1 and species_id = t.species_id
       and stage = case t.stage when 'front2' then 'front' else 'back' end and status in ('done', 'broken') and image is not null;
    if not found then raise exception 'That frame 1 does not belong to this frame 2'; end if;
  else
    select * into f from public.sprite_tries where id = public.frame_one_of(t.id) and image is not null;
    if not found then raise exception 'This frame 2 has no frame 1: pick a % first', case t.stage when 'front2' then 'front' else 'back' end; end if;
  end if;
  -- the same preview already made, or already asked for: nothing to do
  if t.anim is not null and t.anim_from = p_donor and t.anim_frame1 = f.image then return null; end if;
  select * into j from public.sprite_jobs where stage = 'animprev' and from_try = p_try and status in ('queued', 'running')
     and prompt = jsonb_build_object('donor', p_donor)::text and with_try = f.id limit 1;
  if found then return j.id; end if;
  if (select count(*) from public.sprite_jobs where stage = 'animprev' and status in ('queued', 'running')) >= 60 then
    raise exception 'Too many previews waiting, try again in a minute' using errcode = '54000';
  end if;
  insert into public.sprite_jobs (species_id, look, notes, ref_image_ids, variations, editor, pose, style, mode, stage, count, from_try, with_try, prompt)
  values (t.species_id, t.species_id || ' sprite', null, '{}', 1, nullif(trim(p_editor), ''), 'three-quarter', 'ds', 'tries', 'animprev', 1, t.id, f.id,
          jsonb_build_object('donor', p_donor)::text)
  returning id into new_id;
  return new_id;
end $function$;
grant execute on function public.request_anim_preview(bigint, text, text, bigint) to anon, authenticated;

-- When a preview is handed in (the worker sets anim and anim_from): the frame 1 it was played with.
create or replace function public.sprite_tries_anim_frame1()
returns trigger language plpgsql security definer set search_path = '' as $function$
begin
  if new.anim is not null and new.anim is distinct from old.anim and new.stage in ('front2', 'back2') then
    new.anim_frame1 := coalesce(
      (select f.image from public.sprite_jobs j join public.sprite_tries f on f.id = j.with_try
        where j.stage = 'animprev' and j.from_try = new.id and j.status = 'running'
          and j.prompt = jsonb_build_object('donor', new.anim_from)::text
        order by j.id desc limit 1),
      (select f.image from public.sprite_tries f where f.id = public.frame_one_of(new.id)));
  end if;
  return new;
end $function$;
revoke all on function public.sprite_tries_anim_frame1() from public, anon, authenticated;
drop trigger if exists sprite_tries_anim_frame1 on public.sprite_tries;
create trigger sprite_tries_anim_frame1 before update of anim on public.sprite_tries
  for each row execute function public.sprite_tries_anim_frame1();

-- The claim: as before (2026-11-23_frame2_swipe.sql), except that an 'animprev' job's from-try parent is its frame 1.
create or replace function public.claim_sprite_job(p_stages text[] default null::text[])
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare j public.sprite_jobs;
begin
  insert into public.sprite_worker (id, seen_at, state) values (1, now(), 'idle')
  on conflict (id) do update set seen_at = now();
  update public.sprite_jobs set status = 'queued', started_at = null
   where status = 'running' and started_at < now() - interval '90 minutes';
  select * into j from public.sprite_jobs
   where status = 'queued' and (case when p_stages is null then coalesce(stage, '') <> 'trainer' else coalesce(stage, 'front') = any (p_stages) end)
   order by batch, id limit 1 for update skip locked;
  if not found then
    update public.sprite_worker set state = 'idle' where id = 1;
    return null;
  end if;
  update public.sprite_jobs set status = 'running', started_at = now() where id = j.id;
  update public.sprite_worker set state = 'drawing ' || j.species_id where id = 1;
  delete from public.sprite_tries where job_id = j.id;
  return jsonb_build_object(
    'id', j.id, 'species_id', j.species_id, 'look', j.look, 'notes', j.notes, 'variations', j.variations,
    'pose', j.pose, 'style', j.style, 'mode', j.mode, 'view', j.view, 'area', j.area,
    'stage', j.stage, 'count', j.count, 'prompt', j.prompt, 'recipe', j.recipe, 'batch', j.batch,
    'refs', (select coalesce(jsonb_agg(i.path order by array_position(j.ref_image_ids, i.id)), '[]') from public.species_images i where i.id = any (j.ref_image_ids) and not i.removed),
    'parent', (select jsonb_build_object('id', c.id, 'raw_front', c.raw_front, 'raw_back', c.raw_back, 'seed', c.seed,
                                         'front', c.front, 'back', c.back, 'icon', c.icon, 'gen', c.gen)
                 from public.sprite_candidates c where c.id = j.parent_candidate),
    'from_try', (select jsonb_build_object('id', t.id, 'stage', t.stage, 'image', t.image, 'raw', t.raw, 'recipe', t.recipe,
                                           'parent', case when j.stage = 'animprev' then
                                             (select jsonb_build_object('id', f.id, 'stage', f.stage, 'image', f.image)
                                                from public.sprite_tries f where f.id = coalesce(j.with_try, public.frame_one_of(t.id)))
                                           else (select jsonb_build_object('id', p.id, 'stage', p.stage, 'image', p.image,
                                                                                'parent', (select jsonb_build_object('id', g.id, 'stage', g.stage, 'image', g.image)
                                                                                             from public.sprite_tries g where g.id = p.parent_try))
                                                        from public.sprite_tries p where p.id = t.parent_try) end)
                   from public.sprite_tries t where t.id = j.from_try),
    'with_try', (select jsonb_build_object('id', t.id, 'stage', t.stage, 'image', t.image) from public.sprite_tries t where t.id = j.with_try),
    'comments', (select coalesce(jsonb_agg(jsonb_build_object('body', m.body, 'x', m.x, 'y', m.y) order by m.id), '[]')
                   from public.sprite_comments m where m.candidate_id = j.parent_candidate));
end $function$;
