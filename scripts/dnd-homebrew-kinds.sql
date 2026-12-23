-- dnd-homebrew-kinds.sql
--
-- Erweitert die kind-CHECK-Constraint von public.dnd_homebrew.
--
-- Das Ausgangs-Schema (dnd-homebrew-schema.sql) erlaubte nur
--   items | spells | backgrounds | creatures | features
-- Die App kennt inzwischen zusätzlich:
--   races       — Homebrew-Rassen (Editor existiert seit Längerem; ohne
--                 diese Migration scheitert JEDES Speichern einer Rasse
--                 an der Constraint)
--   spelllists  — benannte Zauber-Sammlungen, die die wählbaren Zauber
--                 eines Charakters erweitern (direkt zugeordnet oder über
--                 eine Rasse / einen Background / ein Feature / ein Item)
--   classes     — eigene Klassen (erscheinen in Klassenwahl, Multiclass
--                 und Level-Up wie offizielle Klassen)
--   subclasses  — eigene Subklassen für offizielle oder eigene Klassen
--   feats       — eigene Talente (Character Builder, Bogen)
--   optionalfeatures — eigene Invocations, Maneuvers, Kampfstile u. ä.
--   handouts    — vorbereitete Briefe/Bilder der Spielleitung (geheim, bis
--                 sie im Spieltisch gezeigt werden)
--
-- Idempotent: mehrfaches Ausführen ist unschädlich.

alter table public.dnd_homebrew
  drop constraint if exists dnd_homebrew_kind_check;

alter table public.dnd_homebrew
  add constraint dnd_homebrew_kind_check
  check (kind in (
    'items','spells','backgrounds','races','creatures','features',
    'spelllists','classes','subclasses','feats','optionalfeatures','handouts'
  ));

do $$
begin
  raise notice 'dnd_homebrew.kind akzeptiert jetzt auch races, spelllists, classes, subclasses, feats, optionalfeatures und handouts.';
end $$;
