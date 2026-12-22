# NerdShelf-Homebrew-Datei

Eine Homebrew-Datei bringt **eigene NPCs, Monster, Items, Zauber,
Hintergründe und Völker** in einer einzigen JSON-Datei nach NerdShelf.
Nach dem Import stehen sie im Character-Builder und im Spieltisch (VTT) zur
Verfügung, genau wie Einträge, die du im Homebrew-Editor anlegst:

- NPCs/Monster im **Kompendium** des Spieltischs, als Token mit Statblock,
- Items zum **Geben** an Spieler und in **DM-Markern** (Karte mit „Nehmen"),
- Zauber, Hintergründe und Völker im Character-Builder.

Import:

- **Homebrew-Seite → Importieren**, oder
- Spieltisch → Seitenleiste **Kompendium → Homebrew importieren**, oder
- in einer Kartendatei (`.nsmap`) unter `homebrew` mitgeliefert, siehe
  [Kartenformat](../kartenformat/README.md), Abschnitt „DM-Marker".

Das Import-Fenster nimmt außerdem Foundry-VTT-Exporte und eingefügten
Statblock-Text an und wandelt sie in dieses Format um (Abschnitt 6).

Ein Eintrag mit **gleichem Namen und gleicher Quelle** wie ein vorhandener
wird aktualisiert, nicht verdoppelt. Du kannst eine Datei also verbessern und
erneut importieren.

In diesem Ordner:

| Datei                   | Inhalt                                                        |
|-------------------------|---------------------------------------------------------------|
| `README.md`             | diese Beschreibung                                            |
| `vorlage.homebrew.json` | gültige Beispieldatei mit NPCs, Items und einem Zauber        |

---

## 1. Aufbau

Die Datei ist JSON (UTF-8). Der Aufbau folgt einer **5etools-Homebrew-Datei**:
Listen mit den Wurzelschlüsseln `monster`, `item`, `spell`, `background` und
`race`. Fertige 5etools-Homebrew-Dateien lassen sich deshalb direkt
importieren.

```json
{
  "format": "nerdshelf-homebrew",
  "version": 1,
  "name": "Der alte Laden",
  "_meta": { "sources": [{ "json": "ALTERLADEN", "full": "Der alte Laden" }] },
  "monster": [ … ],
  "item": [ … ],
  "spell": [ … ],
  "background": [ … ],
  "race": [ … ]
}
```

| Feld         | Pflicht | Bedeutung                                                              |
|--------------|---------|------------------------------------------------------------------------|
| `format`     | nein*   | `"nerdshelf-homebrew"`                                                 |
| `version`    | nein    | `1`                                                                    |
| `name`       | nein    | Anzeigename beim Import                                                |
| `_meta`      | nein    | `sources[0].json` ist die Quelle für Einträge ohne eigenes `source`    |
| `monster`    | nein    | NPCs und Monster (Abschnitt 2)                                         |
| `item`       | nein    | Gegenstände (Abschnitt 3)                                              |
| `spell`      | nein    | Zauber (Abschnitt 4)                                                   |
| `background` | nein    | Hintergründe                                                           |
| `race`       | nein    | Völker                                                                 |

\* Ohne `format` wird die Datei erkannt, sobald sie mindestens eine der Listen
enthält.

Jeder Eintrag braucht einen `name`. `source` ist optional, Standard ist
`_meta.sources[0].json`, sonst `HB`. Unbekannte Felder werden übernommen und
stören nicht.

**Nicht importiert** werden Klassen, Unterklassen, Feats und andere
5etools-Listen; der Import nennt sie. Klassen legst du im Homebrew-Editor an.
Einträge mit `_copy` (Kopie eines anderen Eintrags) werden übersprungen,
schreib sie aus.

---

## 2. `monster`: NPCs und Monster

5etools-Statblock. Die wichtigsten Felder:

| Feld                    | Beispiel                                   | Bedeutung                                   |
|-------------------------|--------------------------------------------|---------------------------------------------|
| `name`                  | `"Wärter Grimm"`                           | Pflicht                                     |
| `size`                  | `["M"]`                                    | T, S, M, L, H, G (Token-Größe)              |
| `type`                  | `"humanoid"`                               |                                             |
| `ac`                    | `[13]` oder `[{ "ac": 13, "from": [...] }]`| AC                                          |
| `hp`                    | `{ "average": 27, "formula": "5d8 + 5" }`  | HP des Tokens                               |
| `speed`                 | `{ "walk": 30 }`                           | ft                                          |
| `str` … `cha`           | `15`                                       | Attributswerte                              |
| `skill`, `save`         | `{ "perception": "+2" }`                   | Boni                                        |
| `cr`                    | `"1"`, `"1/2"`                             | Challenge Rating                            |
| `trait`, `action`, `bonus`, `reaction`, `legendary` | `[{ "name": …, "entries": [ … ] }]` | Fähigkeiten |

Angriffe sind im Statblock-Fenster **würfelbar**, wenn sie die 5etools-Tags
tragen:

```json
{ "name": "Keule", "entries": ["{@atk mw} {@hit 4} to hit, reach 5 ft., one target. {@h}5 ({@damage 1d6 + 2}) bludgeoning damage."] }
```

`{@hit N}` ist der Angriffsbonus, `{@damage XdY + Z}` der Schaden,
`{@dc N}` ein Rettungswurf-DC, `{@recharge N}` die Aufladung.

Du musst die Tags nicht selbst schreiben: Steht der Angriff als normaler Text
in der Form offizieller Statblöcke da, setzt der Import sie selbst.

```json
{ "name": "Keule", "entries": ["Melee Weapon Attack: +4 to hit, reach 5 ft., one target. Hit: 5 (1d6 + 2) bludgeoning damage."] }
```

Erkannt werden die Angriffsarten von 2014 („Melee Weapon Attack:") und 2024
(„Melee Attack Roll:"), `+N to hit`, `Hit:`/`Miss:`, `DC N`,
`(Recharge N–6)` sowie Würfel `XdY + Z` — als Schaden, wenn im selben Satz
„damage" folgt. Deutsch geht ebenso: „Nahkampf-Waffenangriff: +4 zum Treffen
… Treffer: 5 (1W6 + 2) Wuchtschaden", „SG 13". Schon gesetzte Tags bleiben
unverändert. Dasselbe gilt für Schaden in Zauberbeschreibungen.

**NerdShelf-Zusätze** (5etools ignoriert sie):

| Feld          | Werte                                        | Bedeutung                                                     |
|---------------|----------------------------------------------|---------------------------------------------------------------|
| `token`       | `data:image/png;base64,…` oder `https://…`   | Token-Bild. Ein data:-Bild wird beim Import hochgeladen.       |
| `disposition` | `hostile`, `neutral`, `friendly`             | Farbe des Tokens beim Setzen (Standard `hostile`)             |

Token-Bilder: quadratisch, 256 bis 512 px, PNG oder WebP mit transparentem
Hintergrund. Ohne `token` versucht der Spieltisch das 5etools-Token-Bild
(passt nur für offizielle Monster).

---

## 3. `item`: Gegenstände

| Feld             | Beispiel                       | Bedeutung                                                  |
|------------------|--------------------------------|------------------------------------------------------------|
| `name`           | `"Rostiger Zellenschlüssel"`   | Pflicht                                                    |
| `type`           | `"G"`                          | 5etools-Typcode, siehe unten                               |
| `rarity`         | `"none"`, `"common"`, `"uncommon"`, `"rare"`, `"very rare"`, `"legendary"`, `"artifact"` | |
| `weight`         | `0.1`                          | lb                                                         |
| `value`          | `500`                          | Kupferstücke (500 = 5 gp)                                  |
| `entries`        | `["Öffnet die Zellen …"]`      | Beschreibung, erscheint auf der Karte „Nehmen" und im Sheet |
| `reqAttune`      | `true`                         | Einstimmung nötig                                          |

Typcodes: `G` Ausrüstung, `M` Nahkampfwaffe, `R` Fernkampfwaffe, `LA`/`MA`/`HA`
leichte/mittlere/schwere Rüstung, `S` Schild, `P` Trank, `SC` Schriftrolle,
`RG` Ring, `WD` Zauberstab, `RD` Rute, `ST` Stab, `W` wundersamer Gegenstand,
`$` Schatz.

Waffen zusätzlich: `weaponCategory` (`simple`/`martial`), `dmg1` (`"1d8"`),
`dmgType` (`S`, `P`, `B`, …), `property` (`["F", "L"]` …). Magische Boni:
`bonusWeapon`, `bonusAc`, `bonusSpellAttack`, `bonusSavingThrow` als `"+1"`.
Rüstungen: `ac`.

---

## 4. `spell`: Zauber

| Feld         | Beispiel                                                      |
|--------------|---------------------------------------------------------------|
| `name`       | `"Flüsternde Wände"`                                          |
| `level`      | `0` (Cantrip) bis `9`                                         |
| `school`     | `A` Abjuration, `C`, `D`, `E`, `V`, `I`, `N`, `T`              |
| `time`       | `[{ "number": 1, "unit": "action" }]`                         |
| `range`      | `{ "type": "point", "distance": { "type": "feet", "amount": 60 } }` |
| `components` | `{ "v": true, "s": true, "m": "ein Stück Draht" }`             |
| `duration`   | `[{ "type": "instant" }]`                                     |
| `classes`    | `["Wizard", "Bard"]`                                          |
| `entries`    | Beschreibung; `entriesHigherLevel` für höhere Grade            |

`classes` darf auch in 5etools-Form stehen
(`{ "fromClassList": [{ "name": "Wizard", "source": "PHB" }] }`); der Import
macht daraus die Namensliste. Ohne Klasse erscheint der Zauber in keiner
Klassen-Liste, du kannst ihn aber einem Charakter direkt geben.

---

## 5. Prüfen

Der Import zeigt vor dem Übernehmen, was er gefunden hat, und listet
Probleme: fehlende Namen, doppelte Einträge, unbekannte Werte bei `token` oder
`disposition`, Listen, die nicht unterstützt werden. Nichts wird gespeichert,
bevor du bestätigst.

Ohne App prüft das Hilfsskript aus dem Ordner `kartenformat` eine Datei mit
denselben Regeln und meldet zusätzlich Angriffe ohne würfelbare Tags:
`python nsmap.py check meine.homebrew.json`.

Im Homebrew-Editor zeigt jeder Eintrag zusätzlich Hinweise, wenn etwas fehlt,
das Sheet oder Spieltisch brauchen (zum Beispiel HP oder CR bei Monstern).

**Datei speichern** auf der Homebrew-Seite schreibt dein ganzes Homebrew in
eine Datei in diesem Format, zum Sichern oder Weitergeben.

---

## 6. Andere Formate umwandeln

Das Import-Fenster erkennt das Format selbst. Neben dieser Datei und
5etools-Homebrew nimmt es:

**Foundry VTT (dnd5e)**: exportierte Actors und Items (Kontextmenü
„Export Data"), auch mehrere Dateien auf einmal, und Kompendium-Dateien
älterer Foundry-Versionen (`.db`, eine Zeile JSON pro Eintrag).

- NPCs: Größe, Typ, Gesinnung, AC (auch aus angelegter Rüstung berechnet), HP,
  Bewegung, Attribute, Rettungswürfe, Fertigkeiten, Sinne, Sprachen,
  Resistenzen und Immunitäten, CR, Legendäre Aktionen.
- Waffen und Fähigkeiten werden nach Aktivierung auf Aktionen, Bonusaktionen,
  Reaktionen und Legendäre Aktionen verteilt. Den Angriffsbonus und den
  Schaden berechnet der Import aus den Werten (Datenmodell vor und ab dnd5e 4).
  Foundry-Verweise wie `[[/damage 2d6 fire]]` oder `@UUID[…]{Name}` werden zu
  Text bzw. Tags.
- Zauber eines NPCs werden zu einem Zauberblock (Plätze pro Grad, beliebig
  oft, x-mal am Tag).
- Token-Bild: Webadressen und eingebettete Bilder werden übernommen, Pfade auf
  einen Foundry-Server nicht (der Import weist darauf hin).
  Die Token-Haltung (`disposition`) wird übernommen.
- Items: Waffen, Rüstungen, Verbrauchsgüter, Werkzeug, Beute — mit
  Seltenheit, Gewicht, Wert, Einstimmung und magischem Bonus.
- Spielercharaktere werden übersprungen.

**Statblock-Text**: aus PDF, Website, D&D Beyond oder Homebrewery kopiert,
englisch oder deutsch, im Stil von 2014 oder 2024. Mehrere Statblöcke
hintereinander werden getrennt erkannt. Ein Statblock beginnt mit dem Namen,
gefolgt von der Zeile mit Größe, Typ und Gesinnung:

```
Wärter Grimm
Mittelgroßer Humanoide (Mensch), rechtschaffen böse
Rüstungsklasse 13 (Lederrüstung)
Trefferpunkte 27 (5W8 + 5)
Bewegungsrate 9 m
ST GE KO IN WE CH
15 (+2) 12 (+1) 13 (+1) 10 (+0) 11 (+0) 8 (-1)
…
```

Magische Items erkennt der Import an der Zeile darunter, etwa
„Weapon (longsword), rare (requires attunement)" oder „Rüstung (Schild),
ungewöhnlich". Baut ein Item auf einem normalen Gegenstand auf, übernimmt der
Import von diesem Schaden, Eigenschaften, AC und Gewicht.

Was der Import nicht sicher erkennt (AC, HP, CR oder Attributswerte fehlen,
Item-Art unklar, Text vor dem ersten Statblock), steht vor dem Übernehmen
unter „Hinweise".
