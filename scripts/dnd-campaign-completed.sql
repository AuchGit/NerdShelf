-- scripts/dnd-campaign-completed.sql
-- =====================================================================
-- Kampagne abschließen.
--
-- Die Spielleitung kann eine Kampagne auf "abgeschlossen" stellen (und
-- wieder öffnen). Dann sehen die Spieler im Spieltisch alles wie die
-- Spielleitung, können aber nichts ändern:
--   * DM-Marker (vtt_markers) werden für Mitglieder lesbar,
--   * die Charakterbögen der Mitspieler werden lesbar (nur ansehen),
--   * vorbereitete Handouts der Spielleitung werden lesbar — nur die der
--     Abenteuer, die die Spielleitung beim Abschließen auswählt
--     (completed_adventures; completed_untagged = Handouts ohne Abenteuer).
-- Alles Übrige am Spieltisch (Karten, Tokens, Wände, Nebel …) ist für
-- Mitglieder ohnehin lesbar; was davon versteckt ist, entscheidet der
-- Client. Schreibrechte ändern sich nicht.
--
-- VORAUSSETZUNG: dnd-campaigns-schema.sql, vtt-schema.sql,
-- dnd-homebrew-schema.sql (inkl. dnd-homebrew-kinds.sql) wurden bereits
-- ausgeführt. Ohne dieses Update bietet die App das Abschließen an, kann
-- es aber nicht speichern.
--
-- Idempotent — kann mehrfach ausgeführt werden. Im Supabase-SQL-Editor
-- ausführen.
-- =====================================================================

-- 1. Spalten an der Kampagne (nur die Spielleitung darf sie ändern —
--    bestehende Update-Policy dnd_campaigns_update).
alter table public.dnd_campaigns
  add column if not exists completed boolean not null default false;
alter table public.dnd_campaigns
  add column if not exists completed_adventures text[] not null default '{}';
alter table public.dnd_campaigns
  add column if not exists completed_untagged boolean not null default false;

-- 2. Ist der Aufrufer Mitglied einer abgeschlossenen Kampagne?
--    SECURITY DEFINER wie die übrigen Helfer, damit die Policies nicht
--    über die RLS der Kampagnen-Tabellen rekursieren.
create or replace function public.dnd_is_completed_member(p_campaign uuid)
returns boolean language sql security definer stable set search_path = public as $$
  select exists (
    select 1
      from public.dnd_campaigns c
      join public.dnd_campaign_members m on m.campaign_id = c.id
     where c.id = p_campaign and c.completed and m.user_id = auth.uid()
  );
$$;
revoke execute on function public.dnd_is_completed_member(uuid) from public, anon;
grant execute on function public.dnd_is_completed_member(uuid) to authenticated;

-- 3. DM-Marker: Mitglieder einer abgeschlossenen Kampagne dürfen lesen.
--    Die Policy vtt_markers_gm (Lesen + Schreiben nur Spielleitung) bleibt.
drop policy if exists vtt_markers_completed_read on public.vtt_markers;
create policy vtt_markers_completed_read on public.vtt_markers
  for select to authenticated
  using (public.dnd_is_completed_member(campaign_id));

-- 4. Charakterbögen: Mitglieder einer abgeschlossenen Kampagne sehen die
--    Charaktere ihrer Mitspieler (nur lesen; Bearbeiten bleibt beim Besitzer).
create or replace function public.dnd_completed_character_ids()
returns setof bigint language sql security definer stable set search_path = public as $$
  select m.character_id
    from public.dnd_campaign_members m
    join public.dnd_campaigns c on c.id = m.campaign_id
   where c.completed
     and m.character_id is not null
     and exists (
       select 1 from public.dnd_campaign_members me
        where me.campaign_id = c.id and me.user_id = auth.uid()
     );
$$;
revoke execute on function public.dnd_completed_character_ids() from public, anon;
grant execute on function public.dnd_completed_character_ids() to authenticated;

drop policy if exists dnd_characters_completed_select on public.dnd_characters;
create policy dnd_characters_completed_select on public.dnd_characters
  for select to authenticated
  using (id in (select public.dnd_completed_character_ids()));

-- 5. Vorbereitete Handouts der Spielleitung.
--    Abenteuer eines Homebrew-Eintrags (data.abenteuer: Text oder Liste),
--    klein geschrieben, ohne leere Einträge.
create or replace function public.dnd_homebrew_adventures(p jsonb)
returns text[] language sql immutable set search_path = public as $$
  select coalesce(array_agg(lower(btrim(x))) filter (where btrim(x) <> ''), '{}')
    from (
      select jsonb_array_elements_text(case when jsonb_typeof(p) = 'array' then p else '[]'::jsonb end) as x
      union all
      select p #>> '{}' where jsonb_typeof(p) = 'string'
    ) s;
$$;

--    Welche Spielleitungen geben mir welche Abenteuer frei?
create or replace function public.dnd_completed_handout_shares()
returns table (gm_id uuid, adventures text[], untagged boolean)
language sql security definer stable set search_path = public as $$
  select c.gm_id,
         array(select lower(btrim(a)) from unnest(c.completed_adventures) a where btrim(a) <> ''),
         c.completed_untagged
    from public.dnd_campaigns c
   where c.completed
     and c.gm_id <> auth.uid()
     and exists (
       select 1 from public.dnd_campaign_members m
        where m.campaign_id = c.id and m.user_id = auth.uid()
     );
$$;
revoke execute on function public.dnd_completed_handout_shares() from public, anon;
grant execute on function public.dnd_completed_handout_shares() to authenticated;

drop policy if exists dnd_homebrew_select_completed on public.dnd_homebrew;
create policy dnd_homebrew_select_completed on public.dnd_homebrew
  for select to authenticated
  using (
    kind = 'handouts'
    and user_id in (select s.gm_id from public.dnd_completed_handout_shares() s)
    and exists (
      select 1 from public.dnd_completed_handout_shares() s
       where s.gm_id = dnd_homebrew.user_id
         and (
           (s.untagged and cardinality(public.dnd_homebrew_adventures(dnd_homebrew.data->'abenteuer')) = 0)
           or public.dnd_homebrew_adventures(dnd_homebrew.data->'abenteuer') && s.adventures
         )
    )
  );

do $$
declare v_done int;
begin
  select count(*) into v_done from public.dnd_campaigns where completed;
  raise notice '=== dnd-campaign-completed applied ===';
  raise notice 'dnd_campaigns.completed (+ completed_adventures, completed_untagged): ready';
  raise notice 'abgeschlossene Kampagnen: %', v_done;
  raise notice 'Lesen fuer Mitglieder: vtt_markers, Charaktere der Mitspieler, freigegebene Handouts';
end $$;
