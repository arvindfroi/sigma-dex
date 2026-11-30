-- When each Pokemon was last changed on the website, for the front page's sortable "Changed" column (2026-11-30, Arvind:
-- "ved siden av bst og done en kolonne som man kan sortere etter sist endret på").
--
-- One row per Pokemon: the newest of a saved edit of its page (kind species, which also holds its forms), its shiny or its
-- cry; an uploaded picture; a saved sprite set; a picked studio try. Who did it and what it was come along for the tooltip.
-- Trainer pictures (species_id "trainer-<role>") are left out. security_invoker: the view reads with the caller's rights,
-- so it shows nothing the tables themselves would not.
create or replace view public.species_last_changed with (security_invoker = true) as
  select distinct on (species_id) species_id, at as changed_at, editor, what
    from (
      select e.species_id, e.created_at as at, e.editor,
             case e.kind when 'species' then 'details' else e.kind end as what
        from public.species_edits e where e.kind in ('species', 'shiny', 'cry')
      union all
      select i.species_id, i.created_at, i.editor, 'picture' from public.species_images i where i.species_id not like 'trainer-%'
      union all
      select c.species_id, c.created_at, coalesce(c.editor, c.reviewed_by), 'sprites' from public.sprite_candidates c
      union all
      select t.species_id, t.picked_at, t.picked_by, 'sprite pick' from public.sprite_tries t where t.picked_at is not null
    ) x
   where species_id is not null and at is not null
   order by species_id, at desc;
revoke all on public.species_last_changed from public, anon, authenticated;
grant select on public.species_last_changed to anon, authenticated;
