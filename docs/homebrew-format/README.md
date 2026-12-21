# NerdShelf-Homebrew-Datei

Eine Homebrew-Datei bringt **eigene NPCs, Monster, Items, Zauber,
Hintergründe und Völker** in einer einzigen JSON-Datei nach NerdShelf.
Nach dem Import stehen sie im Character-Builder und im Spieltisch (VTT) zur
Verfügung, genau wie Einträge, die du im Homebrew-Editor anlegst:

- NPCs/Monster im **Kompendium** des Spieltischs, als Token mit Statblock,
- Items zum **Geben** an Spieler und in **DM-Markern** (Karte mit „Nehmen"),
- Zauber, Hintergründe und Völker im Character-Builder.

Import:

- **Homebrew-Seite → Datei importieren**, oder
- Spieltisch → Seitenleiste **Kompendium → Homebrew-Datei importieren**, oder
- in einer Kartendatei (`.nsmap`) unter `homebrew` mitgeliefert, siehe
  [Kartenformat](../kartenformat/README.md), Abschnitt „DM-Marker".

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

Damit Angriffe im Statblock-Fenster **würfelbar** sind, schreib sie mit den
5etools-Tags:

```json
{ "name": "Keule", "entries": ["{@atk mw} {@hit 4} to hit, reach 5 ft., one target. {@h}5 ({@damage 1d6 + 2}) bludgeoning damage."] }
```

`{@hit N}` ist der Angriffsbonus, `{@damage XdY + Z}` der Schaden,
`{@dc N}` ein Rettungswurf-DC.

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
