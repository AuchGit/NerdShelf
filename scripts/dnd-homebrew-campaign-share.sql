-- scripts/dnd-homebrew-campaign-share.sql
-- ============================================================
-- Homebrew automatisch mit der Kampagne teilen.
--
-- Wer mit jemandem in einer Kampagne ist (als Spielleitung oder Spieler),
-- sieht dessen Homebrew live — ohne Import, nur lesend. Ausnahme: Handouts
-- und Kreaturen bleiben beim Ersteller (keine Spoiler für Spieler).
-- Bearbeiten und Löschen bleibt dem Ersteller vorbehalten (bestehende
-- Owner-Policies).
--
-- VORAUSSETZUNG: dnd-homebrew-schema.sql und dnd-campaigns-schema.sql
-- wurden bereits ausgeführt. Ohne dieses Update zeigt die App wie bisher
-- nur das eigene Homebrew.
--
-- Idempotent — kann mehrfach ausgeführt werden.
-- ============================================================

-- 1. Wer teilt mit mir eine Kampagne? (ohne mich selbst, mit Spielername)
--    SECURITY DEFINER, damit die Policy unten nicht über die RLS der
--    Kampagnen-Tabellen rekursiert.
create or replace function public.dnd_homebrew_peers()
returns table (user_id uuid, player_name text)
language sql security definer stable set search_path = public as $$
  with mine as (
    select c.id from public.dnd_campaigns c where c.gm_id = auth.uid()
    union
    select m.campaign_id from public.dnd_campaign_members m where m.user_id = auth.uid()
  ),
  peers as (
    select c.gm_id as uid from public.dnd_campaigns c where c.id in (select id from mine)
    union
    select m.user_id from public.dnd_campaign_members m where m.campaign_id in (select id from mine)
  )
  select p.uid, nullif(pr.player_name, '')
  from peers p
  left join public.profiles pr on pr.id = p.uid
  where p.uid is not null and p.uid <> auth.uid();
$$;

revoke execute on function public.dnd_homebrew_peers() from public, anon;
grant execute on function public.dnd_homebrew_peers() to authenticated;

-- 2. Lesen: Homebrew von Kampagnen-Mitspielern, außer Handouts und Kreaturen.
drop policy if exists dnd_homebrew_select_campaign on public.dnd_homebrew;
create policy dnd_homebrew_select_campaign on public.dnd_homebrew
  for select to authenticated
  using (
    kind not in ('handouts', 'creatures')
    and user_id in (select p.user_id from public.dnd_homebrew_peers() p)
  );

do $$
begin
  raise notice '=== dnd-homebrew-campaign-share applied ===';
  raise notice 'Homebrew ist jetzt fuer alle Mitspieler einer Kampagne lesbar';
  raise notice '(ausser Handouts und Kreaturen).';
end $$;
