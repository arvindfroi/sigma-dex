-- Website edits reach the repo within minutes (3 Dec 2026; Arvind: "Ja, fiks synken").
--
-- The Dex workflow's own schedule (every 15 minutes, .github/workflows/dex.yml) is only a wish to GitHub: it ran 2-4
-- times a day in November and about once a day in December, so a save on the website could wait a day before its
-- suggestions, sets and the site caught up. Now Supabase asks GitHub itself: every 5 minutes pg_cron runs
-- private.dispatch_dex_sync(), which starts the workflow (workflow_dispatch) when there is a new species_edits or
-- species_images row since the last time it asked. Nothing new = no run. If GitHub says no, the same rows are asked for
-- again next time. GitHub's own schedule stays as a fallback.
--
-- It needs one secret in Vault, named github_dispatch_token: a GitHub fine-grained token for arvindfroi/sigma-dex only,
-- with "Actions: Read and write" (nothing else). Until it is there the function does nothing.
-- How it is going: select * from private.sync_state;  and  select private.dispatch_dex_sync();  to ask by hand.

create extension if not exists pg_net;
create extension if not exists pg_cron;

create table if not exists private.sync_state (
  id int primary key default 1 check (id = 1),
  edit_id bigint not null default 0,     -- the newest species_edits row a sync was asked for
  image_id bigint not null default 0,    -- the newest species_images row a sync was asked for
  prev_edit_id bigint,                   -- what it was before the last ask (back to this if GitHub said no)
  prev_image_id bigint,
  asked_at timestamptz,
  request_id bigint,                     -- pg_net request of the last ask, until its answer is read
  last_status int,                       -- GitHub's answer to the last ask (204 = started)
  last_error text,
  last_result text,
  checked_at timestamptz
);
insert into private.sync_state (id) values (1) on conflict (id) do nothing;
revoke all on private.sync_state from public, anon, authenticated;

create or replace function private.dispatch_dex_sync() returns text
language plpgsql security definer set search_path = '' as $$
declare
  s private.sync_state;
  r record;
  tok text;
  e bigint;
  i bigint;
  req bigint;
  result text;
begin
  select * into s from private.sync_state where id = 1 for update;
  -- how did the last ask go? (pg_net keeps answers for a few hours)
  if s.request_id is not null then
    select status_code, error_msg, timed_out into r from net._http_response where id = s.request_id;
    if found then
      update private.sync_state set last_status = r.status_code, last_error = coalesce(r.error_msg, case when r.timed_out then 'timed out' end),
        request_id = null where id = 1;
      if coalesce(r.status_code, 0) not between 200 and 299 then      -- not started: ask for the same rows again
        update private.sync_state set edit_id = coalesce(s.prev_edit_id, 0), image_id = coalesce(s.prev_image_id, 0) where id = 1;
      end if;
      select * into s from private.sync_state where id = 1;
    elsif s.asked_at > now() - interval '10 minutes' then
      update private.sync_state set last_result = 'waiting for GitHub to answer', checked_at = now() where id = 1;
      return 'waiting for GitHub to answer';
    else
      update private.sync_state set request_id = null, edit_id = coalesce(s.prev_edit_id, 0), image_id = coalesce(s.prev_image_id, 0),
        last_error = 'no answer from GitHub' where id = 1;
      select * into s from private.sync_state where id = 1;
    end if;
  end if;
  select coalesce(max(id), 0) into e from public.species_edits;
  select coalesce(max(id), 0) into i from public.species_images;
  if e <= s.edit_id and i <= s.image_id then
    result := 'nothing new';
  else
    select decrypted_secret into tok from vault.decrypted_secrets where name = 'github_dispatch_token' limit 1;
    if tok is null then
      result := 'new edits, but no github_dispatch_token in Vault yet';
    else
      select net.http_post(
        url := 'https://api.github.com/repos/arvindfroi/sigma-dex/actions/workflows/dex.yml/dispatches',
        body := '{"ref":"main"}'::jsonb,
        headers := jsonb_build_object('Authorization', 'Bearer ' || tok, 'Accept', 'application/vnd.github+json',
                                      'X-GitHub-Api-Version', '2022-11-28', 'User-Agent', 'sigma-dex-sync',
                                      'Content-Type', 'application/json'),
        timeout_milliseconds := 10000) into req;
      update private.sync_state set prev_edit_id = s.edit_id, prev_image_id = s.image_id, edit_id = e, image_id = i,
        asked_at = now(), request_id = req where id = 1;
      result := 'asked GitHub for a sync (edit ' || e || ', image ' || i || ')';
    end if;
  end if;
  update private.sync_state set last_result = result, checked_at = now() where id = 1;
  return result;
end $$;
revoke all on function private.dispatch_dex_sync() from public, anon, authenticated;

select cron.unschedule('dex-sync') where exists (select 1 from cron.job where jobname = 'dex-sync');
select cron.schedule('dex-sync', '*/5 * * * *', 'select private.dispatch_dex_sync()');
