-- The list of old, unchosen tries takes about 9 s and the API gives 8 s, so the prune failed every night.
-- PostgREST applies a function's own statement_timeout to the call.
alter function public.unchosen_prune_candidates(integer) set statement_timeout to '60s';
notify pgrst, 'reload schema';
