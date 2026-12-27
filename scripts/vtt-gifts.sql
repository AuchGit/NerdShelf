-- scripts/vtt-gifts.sql
-- =====================================================================
-- Geschenke der Spielleitung am Spieltisch.
--
-- Gibt die Spielleitung einem Spieler ein Item oder einen Zauber
-- (Rechtsklick aufs Token, DM-Marker „Geben an…", Kompendium „Geben"),
-- landet es auf einer Geschenk-Liste. Eingetragen wird es vom Client des
-- Spielers in seinen eigenen Charakter — fremde Charaktere darf die
-- Spielleitung nicht schreiben. Ist der Spieler gerade nicht am Tisch,
-- wartet das Geschenk, bis er beitritt.
--
-- Diese Spalte speichert die Liste, damit sie auch einen Neustart der
-- Spielleitung übersteht. Ohne sie funktioniert das Geben trotzdem, aber
-- nur, solange die Spielleitung den Spieltisch offen hat.
--
-- VORAUSSETZUNG: vtt-schema.sql wurde bereits ausgeführt. Schreiben darf
-- die Zeile weiterhin nur die Spielleitung (Policy vtt_state_write),
-- lesen alle Mitglieder (vtt_state_select). Mehrfach ausführbar.
-- =====================================================================

alter table public.vtt_campaign_state add column if not exists gifts jsonb not null default '[]'::jsonb;

notify pgrst, 'reload schema';
