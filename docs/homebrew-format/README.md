# NerdShelf-Homebrew-Datei (.nsbrew)

Eine `.nsbrew`-Datei bringt **dein ganzes Homebrew** in einer einzigen Datei
nach NerdShelf: NPCs und Monster, Items, Zauber, Spell-Listen, Hintergründe,
Völker, Klassen, Subklassen, Klassen-Features, Talente (Feats), optionale
Features und Handouts. Nach dem Import stehen die Einträge im
Character-Builder und am Spieltisch (VTT) bereit, genau wie Einträge aus dem
Homebrew-Editor. Sie fügen sich zwischen die offiziellen Inhalte ein:

- NPCs/Monster im **Kompendium** des Spieltischs, als Token mit Statblock,
- Items zum **Geben** an Spieler und in **DM-Markern** (Karte mit „Nehmen"),
- Zauber, Hintergründe, Völker, Klassen, Subklassen und Talente im
  Character-Builder und beim Stufenaufstieg,
- optionale Features (Eldritch Invocations, Manöver, Kampfstile …) dort, wo
  die Klasse sie wählen lässt,
- Spell-Listen erweitern, aus welchen Zaubern ein Charakter wählen darf
  (Abschnitt 5),
- Handouts in deiner **geheimen DM-Sammlung**, bis du sie am Spieltisch
  zeigst (Abschnitt 10).

Die Datei ist JSON. Statt `.nsbrew` darf sie auch `.json` heißen.

Import:

- **Homebrew-Seite → Importieren**, oder
- Spieltisch → Seitenleiste **Kompendium → Homebrew importieren**, oder
- in einer Kartendatei (`.nsmap`) unter `homebrew` mitgeliefert, siehe
  [Kartenformat](../kartenformat/README.md), Abschnitt „DM-Marker".

Das Import-Fenster nimmt außerdem 5etools-Homebrew, Foundry-VTT-Exporte und
eingefügten Statblock-Text an (Abschnitt 12).

Ein Eintrag mit **gleichem Namen und gleicher Quelle** wie ein vorhandener
wird aktualisiert, nicht verdoppelt (bei Subklassen und Klassen-Features
zählt zusätzlich die Klasse, bei Features die Stufe). Du kannst eine Datei
also verbessern und erneut importieren.

In diesem Ordner:

| Datei            | Inhalt                                                             |
|------------------|--------------------------------------------------------------------|
| `README.md`      | diese Beschreibung                                                 |
| `vorlage.nsbrew` | gültige Beispieldatei, enthält von jeder Art mindestens einen Eintrag |

---

## 1. Aufbau

Der Aufbau folgt einer **5etools-Homebrew-Datei**: Listen unter festen
Wurzelschlüsseln. Fertige 5etools-Homebrew-Dateien lassen sich deshalb direkt
importieren, auch solche mit Klassen und Subklassen.

```json
{
  "format": "nerdshelf-homebrew",
  "version": 2,
  "name": "Der alte Laden",
  "_meta": { "sources": [{ "json": "ALTERLADEN", "full": "Der alte Laden" }] },
  "monster": [ … ],
  "item": [ … ],
  "spell": [ … ],
  "spellList": [ … ],
  "background": [ … ],
  "race": [ … ],
  "class": [ … ],
  "subclass": [ … ],
  "classFeature": [ … ],
  "feat": [ … ],
  "optionalfeature": [ … ],
  "handout": [ … ]
}
```

| Feld              | Bedeutung                                                         |
|-------------------|-------------------------------------------------------------------|
| `format`          | `"nerdshelf-homebrew"`*                                           |
| `version`         | `2` (Dateien mit `1` werden weiter gelesen)                       |
| `name`            | Anzeigename beim Import                                           |
| `_meta`           | `sources[0].json` ist die Quelle für Einträge ohne eigenes `source` |
| `monster`         | NPCs und Monster (Abschnitt 2)                                    |
| `item`            | Gegenstände (Abschnitt 3)                                         |
| `spell`           | Zauber (Abschnitt 4)                                              |
| `spellList`       | erweiterte Spell-Listen (Abschnitt 5)                             |
| `background`      | Hintergründe (Abschnitt 6)                                        |
| `race`            | Völker (Abschnitt 6)                                              |
| `class`           | Klassen (Abschnitt 7)                                             |
| `subclass`        | Subklassen, auch für offizielle Klassen (Abschnitt 7)             |
| `classFeature`    | einzelne Klassen-Features (Abschnitt 7)                           |
| `subclassFeature` | nur in 5etools-Form, als Teil einer Subklasse (Abschnitt 7)       |
| `feat`            | Talente (Abschnitt 8)                                             |
| `optionalfeature` | optionale Features (Abschnitt 9)                                  |
| `handout`         | Handouts für den Spieltisch (Abschnitt 10)                        |
| `ziel`            | Kampagne, für die die Datei gedacht ist (unten)                   |
| `abenteuer`       | Abenteuer, zu dem alle Einträge gehören (unten, „Ordnen“)         |

Alle Felder sind optional. \* Ohne `format` wird die Datei erkannt, sobald
sie mindestens eine der Listen enthält.

**`ziel`** kennzeichnet eine Datei für eine bestimmte Kampagne:
`"ziel": { "kampagne": "<ID>", "kampagneName": "Der alte Laden" }`. Es muss
der **erste Schlüssel** der Datei sein. Liegt so eine Datei im Claude-Eingang
und leitest du diese Kampagne, übernimmt die App sie ohne Rückfrage in dein
Homebrew, sobald sie läuft und du angemeldet bist. Damit steht sie auch den
Spielern der Kampagne zur Verfügung (Handouts und NPCs bleiben geheim). Die
Kartendatei nutzt dasselbe Feld, siehe
[Kartenformat](../kartenformat/README.md), Abschnitt 2.

Jeder Eintrag braucht einen `name`. `source` ist optional, Standard ist
`_meta.sources[0].json`, sonst `HB`. Unbekannte Felder werden übernommen und
stören nicht. Beschreibungen (`entries`) dürfen die üblichen 5etools-Tags
enthalten (`{@spell hold person}`, `{@condition grappled}`, `{@dice 2d4}` …).

### Ordnen: Abenteuer und Kategorie

Jeder Eintrag darf zwei Felder zum Ordnen tragen. Die Homebrew-Seite, das
Kompendium im Spieltisch, das Journal und die Auswahllisten der
Charakter-Erstellung filtern und gruppieren danach.

| Feld        | Bedeutung                                                                 |
|-------------|---------------------------------------------------------------------------|
| `abenteuer` | Liste der Abenteuer, zu denen der Eintrag gehört (`["Die dreizehnte Glocke"]`); ein einzelner Text geht auch. Höchstens 12 |
| `kategorie` | eigene Kategorie, z. B. ein Akt, ein Ort oder eine Rolle (`"Akt 1"`, `"Kultisten"`); höchstens 60 Zeichen. Handouts nutzen dafür ihr Feld `category` (Abschnitt 10) |

`abenteuer` ganz oben in der Datei (neben `name`) gilt für **alle** Einträge
der Datei und kommt zu den Abenteuern hinzu, die ein Eintrag selbst nennt.
Wird ein vorhandener Eintrag neu importiert, behält er seine bisherigen
Abenteuer und bekommt die neuen dazu; seine Kategorie bleibt, wenn die neue
Fassung keine nennt.

```json
{
  "format": "nerdshelf-homebrew",
  "version": 2,
  "abenteuer": "Die dreizehnte Glocke",
  "monster": [{ "name": "Glöckner Arvid", "kategorie": "Kupferau", … }],
  "handout": [{ "name": "Brief an Arvid", "category": "Akt 1", … }]
}
```

**Nicht importiert** werden 5etools-Listen ohne Gegenstück in NerdShelf
(etwa `deity`, `vehicle`, `trap`); der Import nennt sie. Einträge mit `_copy`
(Kopie eines anderen Eintrags) werden übersprungen, schreib sie aus.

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
| `token`       | `data:image/png;base64,…`, `https://…` oder `bild:<name>.jpg` | Porträt und Token-Bild. Ein data:-Bild wird beim Import hochgeladen; `bild:` siehe [Bilder](#bilder). |
| `disposition` | `hostile`, `neutral`, `friendly`             | Farbe des Tokens beim Setzen (Standard `hostile`)             |

Token-Bilder: quadratisch, 256 bis 768 px, PNG, WebP oder JPEG. Das Bild ist
zugleich das Porträt im Statblock, in der Vorschau und im Kompendium. Ohne
`token` versucht der Spieltisch das 5etools-Token-Bild (passt nur für
offizielle Monster).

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
| `image`          | `"data:image/jpeg;base64,…"`   | Bild des Gegenstands: data:-Bild, `https://…` oder `bild:<name>.jpg` ([Bilder](#bilder)). Erscheint auf der Karte „Nehmen", im Inventar und in der Vorschau |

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

## 5. `spellList`: erweiterte Spell-Listen

Eine Spell-Liste ist eine benannte Sammlung von Zaubern. Hängt sie an etwas,
das ein Charakter hat, darf er die Zauber **zusätzlich zu seiner
Klassenliste** wählen:

- Casters, die vorbereiten (Cleric, Druid, Wizard …), sehen die Zauber beim
  Vorbereiten,
- Casters, die lernen (Bard, Sorcerer, Warlock …), können sie beim Erstellen
  und beim Stufenaufstieg lernen.

Der Grad bleibt begrenzt: Ein Charakter wählt nur Zauber, deren Grad er
wirken kann.

```json
"spellList": [
  { "name": "Grimoire des Wärters",
    "spells": ["Flüsternde Wände", "Alarm", "Hold Person", "Silence"],
    "entries": ["Zauber aus Grimms Notizbuch."] }
]
```

| Feld      | Bedeutung                                                              |
|-----------|------------------------------------------------------------------------|
| `name`    | Pflicht; über diesen Namen verweisen andere Einträge auf die Liste      |
| `spells`  | Zaubernamen, offiziell oder eigen; `"Name\|Quelle"` geht auch          |
| `classes` | optional: nur diese Klassen bekommen die Zauber dazu, z. B. `["Wizard"]`; ohne `classes` jede Zauberklasse des Charakters |
| `entries` | Beschreibung (optional)                                                |

**Wer eine Liste freischaltet:** jeder Eintrag mit `spellLists`, einer Liste
von Spell-Listen-Namen:

```json
{ "name": "Grimoire des Wärters", "type": "W", "reqAttune": true,
  "spellLists": ["Grimoire des Wärters"], "entries": [ … ] }
```

`spellLists` wirkt bei Items (solange ausgerüstet), Völkern,
Hintergründen, Klassen, Subklassen, Klassen-Features (ab ihrer Stufe),
Talenten und optionalen Features. Die Liste darf in derselben Datei stehen
oder schon in deinem Homebrew sein. Auf dem Sheet steht unter **Features**,
welche Listen ein Charakter hat und woher.

---

## 6. `background` und `race`: Hintergründe und Völker

5etools-Form, wie in offiziellen Daten: `skillProficiencies`,
`toolProficiencies`, `languageProficiencies`, `feats` (Hintergrund-Talent,
z. B. `[{ "zellenbrecher|alterladen": true }]`), `ability`, `size`, `speed`,
`darkvision`, `resist`, `entries`. Beispiele stehen in `vorlage.nsbrew`.

Bei Völkern:

| Feld         | Beispiel                                               |
|--------------|--------------------------------------------------------|
| `size`       | `["M"]`, wählbar: `["S", "M"]`                         |
| `speed`      | `{ "walk": 30, "fly": 30, "swim": 30, "climb": 30 }` (ft; `true` = gleich der Gehgeschwindigkeit) |
| `darkvision` | `60`                                                   |
| `resist`     | `["fire", "poison"]`                                   |
| `entries`    | Beschreibung als Text, Merkmale als benannte Blöcke `{ "type": "entries", "name": "…", "entries": ["…"] }` |

---

## 7. `class`, `subclass`, `classFeature`: Klassen

### Eigene Klasse

```json
"class": [{
  "name": "Kerkermeister",
  "hd": { "faces": 10 },
  "proficiency": ["str", "con"],
  "startingProficiencies": {
    "armor": ["light", "medium", "shield"], "weapons": ["simple", "martial"],
    "skills": [{ "choose": { "from": ["athletics", "insight"], "count": 2 } }]
  },
  "subclassTitle": "Schule",
  "subclassLevel": 3,
  "classFeatures": [
    { "name": "Fesselgriff", "level": 1, "entries": ["As a bonus action, …"] }
  ],
  "subclasses": [
    { "name": "Schule der Peitsche", "shortName": "Peitsche",
      "features": [{ "name": "Peitschenknall", "level": 3, "entries": ["…"] }] }
  ],
  "entries": ["Beschreibung der Klasse"]
}]
```

| Feld                    | Bedeutung                                                          |
|-------------------------|--------------------------------------------------------------------|
| `hd`                    | Trefferwürfel, `{ "faces": 10 }` oder einfach `10`                 |
| `proficiency`           | Rettungswürfe                                                      |
| `startingProficiencies` | Rüstung, Waffen, Werkzeug, Fertigkeiten zur Wahl                   |
| `spellcastingAbility`   | `int`, `wis`, `cha` … (nur Zauberklassen)                          |
| `casterProgression`     | `full`, `half`, `1/3`, `pact`, `artificer`                         |
| `spellcastingType`      | `prepared` (vorbereiten wie Cleric) oder `known` (lernen wie Sorcerer) |
| `spellListClass`        | Klasse, aus deren Liste die Zauber kommen, z. B. `"Warlock"`; ohne Angabe die eigene |
| `spellbook`             | `true`: Zauberbuch wie beim Wizard                                 |
| `cantripProgression`    | 20 Zahlen: Cantrips pro Stufe                                      |
| `spellsKnownProgression`| 20 Zahlen: bekannte Zauber pro Stufe (bei `known`)                 |
| `preparedSpells`        | Formel wie in 5etools, z. B. `"<$level$> / 2 + <$wis_mod$>"`       |
| `preparedSpellsProgression` | 20 Zahlen: vorbereitete Zauber pro Stufe (statt Formel)        |
| `subclassTitle`, `subclassLevel` | Name und Stufe der Subklassen-Wahl                        |
| `classFeatures`         | `[{ name, level, entries }]`                                       |
| `subclasses`            | `[{ name, shortName, features: [{ name, level, entries }] }]`      |

Fehlen die Zahlen-Tabellen, nimmt das Programm die Werte einer offiziellen
Klasse mit derselben Progression: `full` wie Cleric (vorbereiten) bzw.
Sorcerer (lernen), `half` wie Paladin bzw. Ranger, `1/3` wie Eldritch Knight,
`pact` wie Warlock, `artificer` wie Artificer.

Zauber für eine eigene Klasse: In `spell` bei `classes` den Klassennamen
eintragen, `spellListClass` auf eine vorhandene Klasse setzen, oder eine
Spell-Liste über `spellLists` an die Klasse hängen.

### Subklasse für eine vorhandene Klasse

`subclass` hängt eine neue Subklasse an eine offizielle oder eigene Klasse.
`className` ist Pflicht.

```json
"subclass": [{
  "name": "Way of the Iron Chain", "shortName": "Iron Chain", "className": "Monk",
  "features": [
    { "name": "Chain Strike", "level": 3, "entries": ["…"] },
    { "name": "Binding Flurry", "level": 6, "entries": ["…"] }
  ]
}]
```

Optional: `spellcastingAbility` und `casterProgression` (Subklassen wie
Eldritch Knight) samt den übrigen Zauber-Feldern aus der Tabelle oben
(`spellListClass` ohne Angabe: Liste der Grundklasse), `additionalSpells` wie
in 5etools, `spellLists`.

### Einzelnes Klassen-Feature

`classFeature` gibt einer Klasse ein zusätzliches Feature ab einer Stufe:

```json
"classFeature": [
  { "name": "Kerkerkunde", "className": "Rogue", "level": 3, "entries": ["…"] }
]
```

Ohne `className` erhält **jeder** Charakter das Feature ab der Stufe.

### 5etools-Klassen

Klassen und Subklassen in 5etools-Form (Feature-Verweise wie
`"Fesselgriff|Kerkermeister||1"` in `classFeatures`, `subclassFeatures`,
Features in eigenen Listen `classFeature` und `subclassFeature`) setzt der
Import selbst zusammen. Fehlt ein verwiesenes Feature, steht das unter
„Hinweise".

---

## 8. `feat`: Talente

```json
"feat": [{
  "name": "Zellenbrecher",
  "category": "O",
  "toolProficiencies": [{ "thieves' tools": true }],
  "entries": ["You gain proficiency with thieves' tools.", "…"]
}]
```

| Feld                | Beispiel                                           | Bedeutung                     |
|---------------------|----------------------------------------------------|-------------------------------|
| `category`          | `O` Origin, `G` General, `FS` Fighting Style, `EB` Epic Boon | Art (2024-Regeln)  |
| `prerequisite`      | `[{ "level": 4 }]`, `[{ "ability": [{ "str": 13 }] }]` | Voraussetzung             |
| `ability`           | `[{ "str": 1 }]` oder `[{ "choose": { "from": ["str", "dex"] } }]` | Attributserhöhung |
| `repeatable`        | `true`                                             | mehrfach wählbar              |
| `skillProficiencies`, `toolProficiencies`, `languageProficiencies` | wie in 5etools | Übungen |
| `additionalSpells`  | wie in 5etools                                     | feste oder wählbare Zauber    |
| `spellLists`        | `["Grimoire des Wärters"]`                         | Spell-Liste freischalten       |

Talente erscheinen bei der Talent-Wahl (Hintergrund, Attributserhöhung) in
beiden Regel-Ausgaben.

---

## 9. `optionalfeature`: optionale Features

Eldritch Invocations, Manöver, Metamagie, Kampfstile und Ähnliches.
`featureType` ist Pflicht und entscheidet, wo das Feature zur Wahl steht:

| Code   | Art                        | Code   | Art                          |
|--------|----------------------------|--------|------------------------------|
| `EI`   | Eldritch Invocation        | `FS:F` | Fighting Style (Fighter)     |
| `PB`   | Pact Boon                  | `FS:P` | Fighting Style (Paladin)     |
| `MV:B` | Maneuver (Battle Master)   | `FS:R` | Fighting Style (Ranger)      |
| `MM`   | Metamagic                  | `FS:B` | Fighting Style (Bard)        |
| `AI`   | Artificer Infusion         | `AS`   | Arcane Shot                  |
| `ED`   | Elemental Discipline       | `RN`   | Rune (Rune Knight)           |

```json
"optionalfeature": [{
  "name": "Kettenruf",
  "featureType": ["EI"],
  "prerequisite": [{ "level": { "level": 5, "class": { "name": "Warlock" } } }],
  "entries": ["You can cast {@spell hold person} once using a warlock spell slot. …"]
}]
```

`prerequisite` kann auch Freitext tragen:
`[{ "otherSummary": { "entry": "Pact of the Chain" } }]`.

---

## 10. `handout`: Handouts

Briefe, Inschriften, Karten, Bilder: alles, was die Spieler am Spieltisch zu
sehen bekommen sollen. Handouts landen in deiner **geheimen DM-Sammlung**.
Spieler sehen sie erst, wenn du sie im Journal des Spieltischs unter
„Vorbereitet" zeigst oder an einen DM-Marker hängst.

```json
"handout": [
  { "name": "Brief des Wärters",
    "category": "Akt 1",
    "body": "**An Grimm,**\n\ndie Lieferung kommt um Mitternacht.\n\n*— M.*",
    "notes": "Liegt in Grimms Schreibtisch (Raum 3)." },
  { "name": "Inschrift an der Zellentür",
    "category": "Folterkeller",
    "body": "Wer hier eintritt, gehört dem Keller.",
    "language": "infernal" }
]
```

| Feld       | Bedeutung                                                                 |
|------------|---------------------------------------------------------------------------|
| `name`     | Titel, Pflicht (`title` geht auch)                                        |
| `body`     | Text in Markdown (`text` geht auch)                                       |
| `image`    | Bild als `data:image/…;base64,…`, `https://…` oder `bild:<name>.jpg` ([Bilder](#bilder)); ein data:-Bild wird beim Import hochgeladen |
| `language` | Sprache, in der das Handout geschrieben ist: `dwarvish`, `elvish`, `giant`, `gnomish`, `goblin`, `halfling`, `orc`, `abyssal`, `celestial`, `draconic`, `deepspeech`, `infernal`, `primordial`, `sylvan`, `undercommon`, `druidic`, `thievescant`. Wer sie nicht spricht, sieht Fantasieschrift. |
| `category` | Kategorie, nach der der Spieltisch Handouts gruppiert, z. B. ein Akt, ein Ort oder „Briefe“; Handouts ohne Kategorie stehen unter „Ohne Kategorie“ |
| `notes`    | Notiz nur für dich (wo es liegt, was es verrät)                           |

Ein Handout braucht `body` oder `image`. In einer Kartendatei verweist ein
DM-Marker mit `"ref": "Brief des Wärters"` auf ein Handout aus dieser Datei
oder deinem Homebrew.

### Bilder

Porträts (`token` bei `monster`), Gegenstandsbilder (`image` bei `item`) und
Handout-Bilder (`image` bei `handout`) können auf drei Arten angegeben werden:

| Angabe              | Bedeutung                                                                   |
|---------------------|-----------------------------------------------------------------------------|
| `data:image/…;base64,…` | eingebettetes Bild; wird beim Import hochgeladen                        |
| `data:image/svg+xml;…`  | eingebettetes SVG (Base64 oder Klartext, z. B. `;utf8,<svg …>`); wird beim Import in ein normales Bild umgewandelt |
| `https://…`         | Bild im Netz; wird so übernommen                                            |
| `bild:<name>.jpg`   | Bild, das Claude über den Bilddienst der App bestellt hat (Ordner `Claude\Bilder`) |
| `bild:<name>.svg`   | SVG, das Claude selbst gezeichnet hat, wenn kein Bild erzeugt werden konnte |

Ein `bild:`-Verweis wird beim Übernehmen durch das fertige Bild ersetzt.
Solange das Bild noch entsteht, wartet die Datei im Claude-Eingang. Fehlt das
Bild ganz, übernimmt der Import den Eintrag ohne Bild und meldet es. Der
Name ist der vereinfachte Bildname aus der Bestellung (Kleinbuchstaben,
Bindestriche, Endung `.jpg`), etwa `bild:warter-grimm.jpg` für „Wärter
Grimm“. `nerdshelf_senden` bringt Verweise selbst in diese Form.

SVG-Bilder brauchen eine `viewBox` und müssen eigenständig sein: keine
Skripte, kein `foreignObject`, keine Verweise nach außen (Webschriften,
Bilder aus dem Netz). Porträts und Gegenstände am besten quadratisch
(`viewBox="0 0 512 512"`), weil Tokens rund ausgeschnitten werden. Fehlt bei
`bild:<name>.jpg` das JPG und ist keins bestellt, nimmt `nerdshelf_senden`
das gleichnamige SVG. Für das Bild einer Kartenebene taugt SVG nicht.

Im Homebrew-Editor erzeugt **Bild erzeugen…** ein Bild aus einer kurzen
englischen Beschreibung, für NSCs, Gegenstände und Handouts.

---

## 11. Prüfen

Der Import zeigt vor dem Übernehmen, was er gefunden hat, und listet
Probleme: fehlende Namen, doppelte Einträge, Subklassen ohne Klasse,
optionale Features ohne `featureType`, unbekannte Werte bei `token`,
`disposition` oder `language`, Listen, die nicht unterstützt werden. Nichts
wird gespeichert, bevor du bestätigst.

Ohne App prüft das Hilfsskript aus dem Ordner `kartenformat` eine Datei mit
denselben Regeln und meldet zusätzlich Angriffe ohne würfelbare Tags:
`python nsmap.py check abenteuer.nsbrew`.

Im Homebrew-Editor zeigt jeder Eintrag zusätzlich Hinweise, wenn etwas fehlt,
das Sheet oder Spieltisch brauchen (zum Beispiel HP oder CR bei Monstern).

**Datei speichern** auf der Homebrew-Seite schreibt dein ganzes Homebrew als
`homebrew.nsbrew`, zum Sichern oder Weitergeben.

---

## 12. Andere Formate umwandeln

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
