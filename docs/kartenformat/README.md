# NerdShelf-Kartendatei (`.nsmap`)

Eine `.nsmap`-Datei enthält eine **komplett eingerichtete Karte** für den
Spieltisch (VTT) von NerdShelf in einer einzigen Datei:

- alle Ebenen (Stockwerke, Keller, …) mit ihren Kartenbildern,
- Raster,
- Wände, Türen, Fenster, Zäune, Büsche, Schattenwände,
- Lichtquellen,
- schwieriges Gelände und Kletterflächen,
- magische Dunkelheit,
- Treppen, Leitern und Portale zwischen und auf den Ebenen,
- die Licht- und Nebel-Einstellungen der Karte,
- optional **DM-Marker** (Notizen, Würfe, Briefe, Items, NPCs an Orten der
  Karte, nur für den DM sichtbar) und die dazugehörigen **NPCs und Items**.
- optional fertig aufgestellte **Figuren** (NPCs und Monster), auf Wunsch
  versteckt, bis der DM sie aufdeckt.

Import im Spieltisch: Panel **🗺 Karten → + Kartendatei**. Danach fehlen nur
noch die Spielerfiguren.

In diesem Ordner:

| Datei           | Inhalt                                                                  |
|-----------------|-------------------------------------------------------------------------|
| `README.md`     | diese Beschreibung                                                      |
| `vorlage.nsmap` | kleine, gültige Beispieldatei mit allen Bausteinen, direkt importierbar |
| `nsmap.py`      | Python-Hilfsskript: Dateien bauen, prüfen, Vorschau, Konverter          |

---

## 1. Grundregeln

1. **Die Datei ist JSON** (UTF-8). Endung `.nsmap`; `.json` wird beim Import
   ebenfalls angenommen.
2. **Alle Positionen stehen in Feldern, nicht in Pixeln.** `(0, 0)` ist die
   linke obere Ecke des Bildes, x wächst nach rechts, y nach unten.
   `[3, 2]` ist die Ecke zwischen Spalte 2/3 und Zeile 1/2; die Mitte des
   Feldes in Spalte 3, Zeile 2 ist `[3.5, 2.5]`. Kommazahlen sind überall
   erlaubt (`[10.37, 4.8]`), nichts muss am Raster einrasten.
3. **Ein Feld = 5 ft.** Lichtreichweiten stehen in ft, Dunkelflächen-Radien in
   Feldern.
4. **Das Raster ergibt sich aus der Feldzahl.** `grid.cols × grid.rows` Felder
   decken das ganze Bild ab. Pixel pro Feld = Bildbreite / `cols`. Das
   Seitenverhältnis des Bildes muss deshalb `cols : rows` sein. Bei mehr als
   3 % Abweichung warnt der Import, weil das Raster sonst gestaucht wird.
5. **Ganzzahlige Pixel pro Feld** sind ideal, etwa 40 × 30 Felder bei 50 px,
   also 2000 × 1500 px. Das Bild wird auf höchstens 4096 px Kantenlänge
   verkleinert. Darüber lohnt sich nichts.

---

## 2. Aufbau

```json
{
  "format": "nerdshelf-map",
  "version": 1,
  "name": "Waldtaverne",
  "grid": { "cols": 40, "rows": 30, "color": "#000000", "opacity": 0.2 },
  "settings": { "light": "dim", "roomsDark": true, "fog": "dynamic" },
  "levels": [
    { "id": "eg", "name": "Erdgeschoss", "floor": 0, "image": "data:image/jpeg;base64,…",
      "walls": [], "lights": [], "terrain": [], "darkness": [] }
  ],
  "transitions": [],
  "homebrew": { "monster": [], "item": [] }
}
```

Pro Ebene kommen bei Bedarf `markers` (Abschnitt 11) und `tokens`
(Abschnitt 12) dazu.

| Feld          | Pflicht | Bedeutung                                       |
|---------------|---------|-------------------------------------------------|
| `format`      | ja      | immer `"nerdshelf-map"`                         |
| `version`     | nein    | `1`                                             |
| `name`        | nein    | Name der Karte im Spieltisch                    |
| `grid`        | ja      | Feldzahl und Aussehen des Rasters (Abschnitt 3) |
| `settings`    | nein    | Licht und Nebel (Abschnitt 4)                   |
| `levels`      | ja      | Ebenen, mindestens eine mit Bild (Abschnitt 5)  |
| `transitions` | nein    | Treppen, Leitern, Portale (Abschnitt 10)        |
| `homebrew`    | nein    | mitgeliefertes Homebrew (Abschnitt 11)          |
| `ziel`        | nein    | Kampagne und Karte, für die die Datei gedacht ist (unten) |

Unbekannte Felder werden ignoriert.

### `ziel`: Karte für eine bestimmte Kampagne

```json
{
  "ziel": { "kampagne": "8f3c…", "kampagneName": "Der alte Laden",
            "karte": "1b7e…", "karteName": "Waldtaverne" },
  "format": "nerdshelf-map",
  …
}
```

| Feld           | Bedeutung                                                              |
|----------------|------------------------------------------------------------------------|
| `kampagne`     | ID der Kampagne                                                        |
| `kampagneName` | Name der Kampagne, nur zur Anzeige                                     |
| `karte`        | ID einer vorhandenen Karte dieser Kampagne; fehlt sie, ist es eine neue Karte |
| `karteName`    | Name der Karte, nur zur Anzeige                                        |

- `ziel` muss der **erste Schlüssel** der Datei sein. Die App liest nur den
  Anfang der Datei, um zu erkennen, wohin sie gehört.
- Eine Datei mit `ziel` im Claude-Eingang übernimmt die App selbst (nur für
  Kampagnen, die du leitest). Bei Verbindung über das Internet geschieht das
  sofort, auch wenn der Spieltisch zu ist; die App spielt die Karte dann im
  Hintergrund ein. Im LAN-Modus oder wenn gerade der Spieltisch einer anderen
  Kampagne offen ist, wartet sie im Eingang, bis der Spieltisch dieser
  Kampagne offen ist.
- Mit `karte` **ersetzt** die Datei diese Karte: Ebenen, Raster, Wände,
  Lichter, Gelände, Dunkelheit, Übergänge, Marker und Einstellungen kommen
  aus der Datei. Figuren, aufgedeckter Nebel und Journal bleiben. Ebenen
  werden über ihre `id` zugeordnet, sonst über den Namen; Figuren auf einer
  Ebene, die es nicht mehr gibt, landen auf der Basis-Ebene. Vorher
  speichert die App den alten Stand als Datei unter
  `Kampagnen\<Kampagne>\frueher`.
- Ohne `ziel` oder beim Import von Hand über **+ Kartendatei** entsteht wie
  bisher eine neue Karte. Passt `ziel.karte` zu einer Karte der offenen
  Kampagne, fragt der Import, ob er sie ersetzen soll.
- Landet die Datei im **Download-Ordner** (etwa als Download aus Claude im
  Browser), holt die Desktop-App sie in den Claude-Eingang, wenn das Abholen
  eingeschaltet ist (Einstellungen → DnD → Claude). Von dort geht es weiter wie
  oben. Die Datei im Download-Ordner bleibt liegen.

**Karte aus der App holen.** **An Claude** in der Kartenliste schreibt eine
vorhandene Karte als `.nsmap` (mit `ziel`) und eine Vorschau pro Ebene in den
Ordner `Kampagnen\<Kampagne>`. Die Bilder stehen darin nicht als Data-URL,
sondern als Verweis auf das schon hochgeladene Bild (Abschnitt 5). Diese Datei
kann man bearbeiten und wieder einspielen.

---

## 3. `grid`

| Feld        | Typ   | Standard  | Bedeutung                              |
|-------------|-------|-----------|----------------------------------------|
| `cols`      | Zahl  | Pflicht   | Felder in der Breite                   |
| `rows`      | Zahl  | Pflicht   | Felder in der Höhe                     |
| `color`     | Farbe | `#000000` | Linienfarbe                            |
| `opacity`   | 0–1   | `0.35`    | Deckkraft der Linien                   |
| `thickness` | 0.5–6 | `1`       | Linienstärke                           |
| `style`     | Text  | `solid`   | `solid`, `dashed` oder `dotted`        |

---

## 4. `settings`

| Feld          | Werte                                         | Bedeutung                                                                                                |
|---------------|-----------------------------------------------|----------------------------------------------------------------------------------------------------------|
| `light`       | `bright`, `dim`, `dark`                       | Grundhelligkeit draußen: Tag, Dämmerung, Nacht                                                           |
| `roomsDark`   | `true`/`false`                                | Geschlossene Räume sind innen dunkel, bis Licht hineinfällt (Lampen, offene Türen, Fenster)               |
| `fog`         | `dynamic`, `none`                             | Nebel des Krieges per Sichtlinie oder aus                                                                |
| `lighting`    | `true`/`false`                                | Licht-System der Karte an/aus                                                                            |
| `worldShadow` | `true`/`false`                                | Sonnenschatten: Wände werfen Schatten in eine Richtung                                                   |
| `sunFrom`     | `N` `NE` `E` `SE` `S` `SW` `W` `NW` oder Grad | Woher die Sonne scheint (oben auf dem Bild = Norden). Grad: 0 = von rechts, 90 = von unten, im Uhrzeigersinn |
| `shadowLength`| ft, `0` = bis zum Kartenrand                  | Schattenlänge einer **10 ft hohen Wand**. Kurz (10–20) = Mittagssonne, lang (40–80) = Abendsonne. Wände mit eigener `heightFt` werfen anteilig kürzere oder längere Schatten |
| `contrast`    | 0–1                                           | Licht-Kontrast                                                                                           |
| `softness`    | 0–12                                          | Weichzeichnung der Lichtkanten                                                                           |

Ohne `shadowLength` fallen Sonnenschatten bis zum Kartenrand. Für Karten mit
viel Fläche um ein Gebäude ist eine kurze Länge (z. B. `15`) meist schöner.

Ein Feld ist 5 × 5 × 5 ft, etwa so hoch wie eine Person. Eine Wand ohne
`heightFt` gilt beim Schatten als 10 ft hoch (zwei Felder). Bei
`"shadowLength": 20` wirft eine Gartenmauer mit `"heightFt": 5` also 10 ft
Schatten, ein Turm mit `"heightFt": 30` 60 ft.

Mit `roomsDark` fällt Tageslicht nur durch Öffnungen auf der **Sonnenseite**
(`sunFrom`) in einen Raum: offene Türen, offene Fenster und milchige oder farbige
Fenster (eine Stufe schwächer). Ein geschlossenes klares Fenster gilt als
Fensterladen und lässt nichts durch. Soll Licht durch geschlossene Fenster fallen,
setze `milky: true`.

---

## 5. `levels`

```json
{ "id": "og", "name": "Obergeschoss", "floor": 1, "image": "data:image/png;base64,…",
  "walls": [ … ], "lights": [ … ], "terrain": [ … ], "darkness": [ … ], "markers": [ … ] }
```

| Feld       | Bedeutung                                                                                                    |
|------------|--------------------------------------------------------------------------------------------------------------|
| `id`       | frei wählbar, eindeutig; damit verweisen Übergänge auf die Ebene                                             |
| `name`     | Anzeigename                                                                                                  |
| `floor`    | Stockwerk als ganze Zahl: 0 = Erdgeschoss, 1, 2 … darüber, -1, -2 … darunter                                 |
| `image`    | Kartenbild als Data-URL (`data:image/png;base64,…`, JPEG oder WebP) oder Verweis `nerdshelf:karte/<Karte>/<Ebene>` |
| `walls` …  | Inhalt dieser Ebene (Abschnitte 6–9, `markers` Abschnitt 11, `tokens` Abschnitt 12)                          |

- Die Ebene mit `floor: 0` ist die **Basis-Ebene** und **braucht ein Bild**.
  Gibt es keine, wird die erste Ebene zur Basis.
- Weitere Ebenen können ein eigenes Bild haben, das ist der Normalfall bei
  Stockwerken. Ohne Bild teilen sie das Bild der Basis-Ebene, etwa für eine
  Dachebene über demselben Grundriss.
- Alle Bilder sollten dasselbe Seitenverhältnis `cols : rows` haben. Am
  einfachsten sind gleich große Bilder für alle Ebenen.
- `nerdshelf:karte/<Karte>/<Ebene>` verweist auf ein Bild, das schon in der
  App liegt (`<Ebene>` ist die Ebenen-ID, `basis` für das Bild der Karte).
  So stehen die Bilder in Dateien, die **An Claude** erzeugt. Beim Einspielen
  wird nichts neu hochgeladen. Der Verweis funktioniert nur in der Kampagne,
  aus der die Karte stammt; ein neues Bild für eine Ebene ersetzt man durch
  eine Data-URL.
- Auf dem Bild eines Obergeschosses ist der Bereich außerhalb des Gebäudes
  am besten der abgedunkelte Boden darunter oder einfach dunkel.
- Das Bild ist eine Draufsicht ohne eingezeichnetes Raster (das zeichnet der
  Spieltisch). Texturen wie Holzdielen, Steinplatten, Gras oder Wasser und
  klare Konturen machen die Karte lesbar.
- Schatten und Licht gehören nicht ins Bild: keine Schlagschatten, keine
  Schatten an Mauern, kein Lichtschein um Kamine, Lampen oder Magie, kein
  Abdunkeln für Nacht oder Höhle. Das alles rechnet der Spieltisch aus den
  Wänden (`worldShadow`, `heightFt`), den Lichtern und `light`; gemalt würde
  es sich mit seinen Schatten und Lichtern beißen. Ein gleichmäßig
  ausgeleuchtetes Bild sieht dort am besten aus.

---

## 6. Wände (`walls`)

Eine Wand ist ein **Linienzug** über Feld-Koordinaten:

```json
{ "type": "wall", "points": [[12, 6], [28, 6], [28, 18], [12, 18]], "closed": true }
```

- `points`: zwei oder mehr Punkte; alternativ `"from": [x, y], "to": [x, y]`.
- `closed: true` verbindet den letzten Punkt wieder mit dem ersten.
- Gebäudewände liegen meist **auf Feldkanten** (ganze Zahlen). Kommazahlen
  sind erlaubt, für schräge und runde Wände, Säulen, Felsen oder alles, was
  frei zwischen den Rasterlinien steht. Siehe „Runde und schräge Wände“ unten.

### Typen

| `type`    | blockiert Bewegung | blockiert Licht | blockiert Sicht | typische Verwendung                                                       |
|-----------|:------------------:|:---------------:|:---------------:|---------------------------------------------------------------------------|
| `wall`    |         ja         |       ja        |       ja        | Mauern, Felswände                                                         |
| `door`    | ja, wenn zu        | ja, wenn zu     | ja, wenn zu     | Türen, Tore, Falltüren in Wänden                                          |
| `window`  |         ja         | ja, wenn zu und klar |  nein      | Fenster: Sicht geht immer durch, Licht nur offen oder durch Milch-/Buntglas |
| `fence`   |         ja         |      nein       |      nein       | Zäune, Geländer, Brunnenrand, Abgründe, Wasserkanten mit Durchsicht       |
| `cover`   |        nein        |       ja        | ja, von außen   | Büsche, Hecken, Vorhänge: man kann hinein, wer drinsteht, sieht hinaus     |
| `shadow`  |        nein        |       ja        |      nein       | Dinge, die nur Schatten werfen (Säulen, Baumkronen)                        |

`railing` ist ein Synonym für `fence`. Die internen Namen `both` (= `wall`)
und `movement` (= `fence`) werden ebenfalls angenommen.

### Türen und Fenster

```json
{ "type": "door",   "from": [18, 18], "to": [20, 18] }
{ "type": "door",   "from": [25, 13], "to": [26, 13], "locked": true }
{ "type": "window", "from": [14, 18], "to": [15, 18] }
```

- **Türen und Fenster liegen AUF einer durchgehenden Wand.** Die Wand wird
  ohne Lücke gezeichnet, die Tür liegt mit Anfang und Ende genau auf ihr. Der
  Spieltisch schneidet die Öffnung selbst heraus. Eine Lücke in der Wand ist
  nicht nötig und auch kein Fehler.
- Eine Tür ist meist 1 Feld breit, ein Haupteingang 2 Felder. Mehr als
  3 Felder ergibt eine Warnung.
- `open: true` heißt: anfangs offen. Eine offene Tür blockiert nichts.
- `locked: true` heißt verriegelt: Spieler können die Tür oder das Fenster
  nicht selbst öffnen, die Spielleitung schon.
- `widthCells` (optional, 0.2 bis 2): Breite des Tür- oder Fenstersymbols in
  Feldern, Standard 0.7.
- **Fenster und Licht:** Ein geschlossenes Fenster aus klarem Glas wirkt für
  Licht wie ein Fensterladen: Man sieht hindurch, aber Licht kommt nicht
  durch. Licht fällt durch
  - ein offenes Fenster (`open: true`) ungehindert,
  - Milchglas (`milky: true`) eine Stufe gedämpft,
  - Buntglas (`color: "#88ccff"`) gedämpft und eingefärbt.

  Soll ein beleuchtetes Haus nach außen leuchten oder Tageslicht in einen
  Raum fallen, braucht es also offene Fenster, Milchglas oder Buntglas.

### Weitere Eigenschaften (alle Typen, optional)

| Feld         | Bedeutung                                                                                                     |
|--------------|---------------------------------------------------------------------------------------------------------------|
| `heightFt`   | Wandhöhe in ft. Niedrige Wände (Mäuerchen) verdecken nur, wer tiefer steht; Lichter mit größerer Höhe scheinen darüber. Bestimmt auch die Länge des Sonnenschattens (ohne Angabe: 10 ft) |
| `noRoof`     | `true`: die geschlossene Form hat kein Dach. Sie gilt nicht als dunkler Raum, erhöhte Figuren sehen hinein. Siehe unten |
| `seeThrough` | `true`: das Innere einer geschlossenen Form ist von außen einsehbar, Schatten und Sichtschutz fallen nur dahinter. Pflicht für sichtbare Hindernisse, siehe unten |
| `seeOutFt`   | Durchsehen ab Nähe: Wer näher als so viele ft an der Wand steht, sieht hindurch (Busch, Hecke). 0 = nie       |
| `seeFarFt`   | nur mit `seeOutFt`: so weit (ft) sieht man beim Durchsehen hinter die Wand. Fehlt = unbegrenzt               |
| `blocks`     | Verhalten einzeln überschreiben: `{ "move": true, "light": false, "sight": false }`                           |

### Wichtig: `noRoof` bei geschlossenen Formen im Freien

Mit `roomsDark: true` gilt **jede geschlossene Fläche aus Wänden als Raum** und
ist innen dunkel. Bei Häusern ist das gewollt. Bei Büschen, einem Zaun um
einen Brunnen, einer Hecke um einen Garten oder einer Mauer um einen Hof ist
es falsch. Solche Formen bekommen `"noRoof": true`:

```json
{ "type": "fence", "points": [[7, 19], [9, 19], [9, 21], [7, 21]], "closed": true, "noRoof": true }
```

`nsmap.py` setzt `noRoof` bei geschlossenen `fence`-, `cover`- und
`shadow`-Zügen automatisch.

### Sichtbare Hindernisse: Bäume, Felsen, Wagen, Säulen

Ein Ding, das man **sehen** soll, das aber Bewegung blockt und **dahinter**
Schatten wirft, ist eine kleine geschlossene Form mit **beidem**:
`"seeThrough": true` und `"noRoof": true`.

```json
{ "type": "wall",  "points": [[20.1, 8.3], [22.3, 8.9], [22.0, 10.0], [19.8, 9.4]], "closed": true,
  "seeThrough": true, "noRoof": true }
{ "type": "cover", "points": [[9.5, 8], [10.5, 9], [9.5, 10], [8.5, 9]], "closed": true,
  "seeThrough": true, "noRoof": true }
```

- **Ohne `seeThrough`** verdeckt die Form ihr eigenes Inneres. Spieler sehen
  sie nie und haben im Nebel einen **schwarzen Fleck**, wo der Baum steht.
- **Ohne `noRoof`** gilt die Form mit `roomsDark` als dunkler Raum.
- `type: "wall"` für Dinge, die Bewegung blocken (Baumstamm, Felsen, Wagen,
  Säule, Statue, Kistenstapel). `type: "cover"` für Büsche und Hecken, durch
  die man hindurchgehen kann. `type: "shadow"` für Dinge, die nur Licht
  abhalten.
- Die Form möglichst **konvex** halten: Rechteck, Kreis, einfaches Vieleck.
  Ein Wagen ist ein gedrehtes Rechteck, ein Baumstamm ein kleiner Kreis.
- Bei Bäumen blockt meist nur der **Stamm** (Kreis von etwa 0,5–1 Feld), die
  Krone nicht. Soll ein dichter Baum auch Sicht nehmen, die ganze Krone als
  `cover` mit `seeThrough` anlegen.
- `nsmap.py` legt das mit `Level.obstacle(punkte, kind="wall")` an, und
  `check` warnt bei kleinen geschlossenen Formen ohne `seeThrough`.

### Runde und schräge Wände, frei platzierte Dinge

Der Spieltisch kennt nur gerade Wandstücke. **Rundungen entstehen aus vielen
Punkten:** Ein Kreis aus 12 bis 30 Punkten sieht rund aus und verhält sich
auch so. Faustregel: ein Punkt etwa pro Feld Bogenlänge, mindestens 12 für
einen ganzen Kreis.

```json
{ "type": "wall", "closed": true,
  "points": [[14, 10], [13.73, 11], [13, 11.73], [12, 12], [11, 11.73], [10.27, 11],
             [10, 10], [10.27, 9], [11, 8.27], [12, 8], [13, 8.27], [13.73, 9]] }
```

- **Ein Raum mit Rundung bleibt EIN Linienzug.** Ein Erker an einem
  rechteckigen Haus wird nicht als eigene Wand angesetzt, sondern als
  Bogenpunkte in den Linienzug der Außenwand eingefügt. Nur so entsteht eine
  geschlossene Fläche, die als Raum zählt.
- **Türen und Fenster in runden Wänden** liegen mit beiden Enden auf
  **einem** geraden Teilstück, also genau zwischen zwei benachbarten Punkten
  der Rundung oder auf einem Stück davon. Über einen Knick hinweg schneidet
  der Spieltisch keine Öffnung aus. `nsmap.py check` warnt in diesem Fall.
- **Schräge Wände** sind einfach Punkte mit Kommazahlen. Eine Tür darin liegt
  auf derselben Linie, etwa vom 40- bis zum 60-Prozent-Punkt der Wand.
- **Frei stehende Dinge** wie Säulen, Menhire, Felsen, umgestürzte Bäume oder
  große Möbel sind kleine geschlossene Linienzüge an beliebiger Stelle und in
  beliebiger Drehung, immer mit `seeThrough` und `noRoof` (siehe
  „Sichtbare Hindernisse“).
- Lichter, Dunkelflächen und Wandpunkte dürfen überall liegen.
  **Feldgenau** sind nur Gelände (`terrain`) und Übergangsfelder
  (`transitions`): Sie bestehen aus ganzen Feldern.

`nsmap.py` rechnet die Punkte aus, siehe Abschnitt 14 (`circle`, `arc`,
`ellipse`, `box`, `segment`).

### Wände schließen dicht an

Ein Wandende, das knapp **neben** einer anderen Wand aufhört statt auf ihr,
lässt eine Lücke: Licht und Sicht fallen hindurch, auch wenn man sie im Bild
nicht sieht. Wandenden liegen deshalb genau auf dem Punkt oder der Linie, an
die sie anschließen (am einfachsten: dieselben Koordinaten verwenden oder
einen Linienzug durchziehen). Der Import und `nsmap.py check` melden Enden,
die weniger als 0,75 Felder neben einer Wand aufhören, ohne sie zu berühren.

---

## 7. Lichter (`lights`)

```json
{ "at": [16.5, 14], "preset": "lantern" }
{ "at": [12.7, 15], "bright": 10, "dim": 25, "color": "#ff9a4d", "switchable": false }
{ "at": [19, 8], "preset": "candle", "on": false }
```

| Feld         | Bedeutung                                                                                     |
|--------------|-----------------------------------------------------------------------------------------------|
| `at`         | Position in Feldern; Feldmitte = `.5`                                                         |
| `preset`     | `torch` (20/40 ft), `lantern` (30/60 ft), `candle` (5/10 ft): Reichweiten, Farbe und Symbol    |
| `bright`     | Reichweite helles Licht in ft (überschreibt das Preset)                                       |
| `dim`        | Reichweite dämmriges Licht in ft, mindestens so groß wie `bright`                             |
| `color`      | Lichtfarbe, z. B. `#ffb866`                                                                   |
| `on`         | `false` = anfangs aus                                                                         |
| `switchable` | `true` = Spieler dürfen es an- und ausschalten                                                |
| `icon`       | Symbol auf der Karte: `torch`, `lantern`, `candle` oder `switch` (Lichtschalter)              |
| `heightFt`   | Höhe der Lichtquelle in ft (scheint über niedrigere Wände)                                    |

Ohne Preset und ohne Werte: 20/40 ft, warmweiß.

Ein Licht gehört zu der Ebene, in deren `lights` es steht. Damit Licht einen
Raum erhellt, sollte es **innerhalb** der Raumwände stehen, nicht genau auf
einer Wand. Eine Fackel an der Wand steht etwa 0,15 Felder vor der Wand; ein
Licht, das weniger als 0,12 Felder von einer Wand entfernt ist, meldet der
Import als „sitzt in einer Wand“.

---

## 8. Gelände (`terrain`)

```json
{ "kind": "difficult", "cells": [[28, 21], [29, 21], [30, 21]] }
{ "kind": "difficult", "rects": [[27, 20, 6, 5]] }
{ "kind": "climb", "heightFt": 10, "rects": [[5, 5, 3, 2]], "openEdges": [[5, 6, "W"], [5, 5, "W"]] }
```

| Feld       | Bedeutung                                                                                          |
|------------|----------------------------------------------------------------------------------------------------|
| `kind`     | `difficult` (schwieriges Gelände: Wasser, Gestrüpp, Geröll) oder `climb` (erhöhte Fläche zum Klettern) |
| `cells`    | einzelne Felder als `[Spalte, Zeile]`                                                              |
| `rects`    | Rechtecke als `[Spalte, Zeile, Breite, Höhe]` in Feldern                                           |
| `heightFt` | nur `climb`: Höhe in ft (Standard 5)                                                               |
| `openEdges`| nur `climb`: Kanten ohne Kletterkosten (Rampe, Treppe, Leiter) als `[Spalte, Zeile, "N"/"E"/"S"/"W"]`; das Feld gehört zur Fläche, die Richtung zeigt nach außen |
| `visible`  | `false` = für Spieler nicht markiert                                                               |

Eine Plattform mit `climb` kostet beim Hinauf- und Hinuntergehen
Kletterbewegung. Über eine offene Kante geht es ohne Aufpreis, im Beispiel
oben über die Westseite der beiden linken Felder.

---

## 9. Magische Dunkelheit (`darkness`)

```json
{ "at": [30.5, 8.5], "radius": 3 }
```

Kreisfläche, in der kein Licht wirkt. Der Radius steht in Feldern.

---

## 10. Übergänge (`transitions`)

Treppen, Leitern und Portale verbinden **Felder**, auf derselben oder auf
verschiedenen Ebenen.

```json
{ "kind": "stairs", "name": "Treppe",
  "from": { "level": "eg", "cell": [14, 8] }, "to": { "level": "og", "cell": [14, 8] } }
{ "kind": "ladder", "name": "Leiter zum Keller",
  "from": { "level": "eg", "cell": [26, 7] }, "to": { "level": "keller", "cell": [26, 7] } }
{ "kind": "portal", "name": "Feenring", "oneWay": true,
  "from": { "level": "eg", "cell": [24, 23] }, "to": { "level": "keller", "cell": [21, 12] } }
```

| Feld      | Bedeutung                                                                    |
|-----------|------------------------------------------------------------------------------|
| `kind`    | `stairs`, `ladder` oder `portal`                                             |
| `from/to` | `level` = `id` einer Ebene, `cell` = `[Spalte, Zeile]` (ganze Felder)        |
| `name`    | Anzeigename                                                                  |
| `oneWay`  | `true` = nur von `from` nach `to`; sonst in beide Richtungen                 |

- Die Verbindung gilt in beide Richtungen, es sei denn `oneWay: true`. Für
  den Rückweg also **keinen** zweiten Eintrag anlegen.
- Treppen und Leitern verbinden verschiedene Ebenen. Für Sprünge auf
  derselben Ebene ist `portal` gedacht.
- Ein Feld kann mehrere Verbindungen haben, zum Beispiel ein Treppenhaus mit
  Keller, Erdgeschoss und Obergeschoss. Wer das Feld betritt, wählt dann das
  Ziel. Alle Verbindungen eines Feldes müssen dieselbe `kind` haben.
- Bei Treppen über zwei Ebenen liegt das Feld meist an derselben Stelle,
  damit der Grundriss übereinanderpasst.

---

## 11. DM-Marker (`markers`) und mitgeliefertes Homebrew (`homebrew`)

Ein **DM-Marker** ist eine Sammlung an einem Ort der Karte: alles, was der DM
dort nicht vergessen will. Nur der DM sieht Marker. Er hakt Stichpunkte ab,
fordert Würfe an, zeigt Briefe und Items mit einem Klick und setzt NPCs als
Token. Marker stehen pro Ebene in `markers`:

```json
{ "at": [12.5, 8.5], "title": "Kammer des Wärters", "icon": "npc", "remindFt": 10,
  "entries": [
    "Geruch nach kaltem Rauch erwähnen",
    { "type": "text", "title": "Beim Betreten", "text": "Ein schmaler Raum, an der Wand hängen Ketten …" },
    { "type": "roll", "skill": "Perception", "dc": 14, "label": "Falltür unter dem Teppich" },
    { "type": "roll", "mode": "save", "ability": "dex", "dc": 12, "label": "Falle" },
    { "type": "roll", "formula": "2d6", "label": "Fallschaden" },
    { "type": "handout", "title": "Zerknüllter Brief", "body": "**Morgen um Mitternacht.** Bring das Gold.", "language": "elvish" },
    { "type": "creature", "ref": "Wärter Grimm", "note": "Redet nur gegen Gold" },
    { "type": "item", "ref": "Rostiger Zellenschlüssel", "note": "Am Gürtel des Wärters" }
  ] }
```

| Feld       | Bedeutung                                                                                       |
|------------|-------------------------------------------------------------------------------------------------|
| `at`       | Ort `[x, y]` in Feldern, meist eine Feldmitte wie `[12.5, 8.5]`                                 |
| `title`    | Name in der Marker-Liste des DM                                                                 |
| `icon`     | `event`, `note`, `letter`, `treasure`, `trap`, `npc`, `combat`, `secret`, `puzzle`               |
| `color`    | Farbe `#rrggbb` (optional)                                                                      |
| `remindFt` | Hinweis an den DM, sobald eine Spielerfigur so nah kommt (ft, Standard 10, `0` = aus)           |
| `pin`      | `{ "title": "…", "text": "…" }`: Spieler sehen an der Stelle eine Stecknadel mit genau diesem Text (z. B. ein Ladenschild). Ohne `pin` sehen Spieler nichts |
| `entries`  | Inhalt, siehe unten. Ein reiner Text ist ein Stichpunkt zum Abhaken                             |

Einträge (`type`):

| `type`     | Felder                                                                                   | Im Spieltisch                                  |
|------------|------------------------------------------------------------------------------------------|------------------------------------------------|
| `note`     | `text`                                                                                   | Stichpunkt zum Abhaken                         |
| `text`     | `title`, `text`                                                                          | Beschreibung, Vorlesetext                      |
| `roll`     | `skill` (z. B. `"Perception"`) **oder** `mode: "save"` + `ability` **oder** `formula`; dazu `dc`, `label` | Wurf bei Spielern anfordern bzw. würfeln. `label` sehen nur DMs |
| `handout`  | `title`, `body` (Markdown oder HTML), `language` (Ingame-Sprache), `image` (data:-Bild oder https) **oder** `ref` (Name eines vorbereiteten Handouts) | Brief/Bild, geheim bis „Zeigen"         |
| `item`     | `ref` (Name) **oder** `item` (5etools-Item), `note`                                      | Karte mit „Nehmen" für Spieler oder direkt geben |
| `creature` | `ref` (Name) **oder** `statblock` (5etools-Monster), `count`, `note`                     | Token setzen                                   |

`ability` ist `str`, `dex`, `con`, `int`, `wis` oder `cha`. Fertigkeiten mit
englischem Namen: Acrobatics, Animal Handling, Arcana, Athletics, Deception,
History, Insight, Intimidation, Investigation, Medicine, Nature, Perception,
Performance, Persuasion, Religion, Sleight of Hand, Stealth, Survival.
Ingame-Sprachen für `language`: `common`, `dwarvish`, `elvish`, `giant`,
`gnomish`, `goblin`, `halfling`, `orc`, `abyssal`, `celestial`, `draconic`,
`deepspeech`, `infernal`, `primordial`, `sylvan`, `undercommon`, `druidic`,
`thievescant`.

**Verweise per Name (`ref`)** werden beim Import in dieser Reihenfolge
gesucht: im `homebrew` der Datei, im eigenen Homebrew, im Kompendium. Mit
Quelle eindeutig machen: `"Goblin|XMM"`. Was nicht gefunden wird, wird als
Stichpunkt angelegt und beim Import gemeldet.

Ein `handout` mit `ref` übernimmt Titel, Text, Sprache und Bild eines
vorbereiteten Handouts, gesucht im `homebrew` der Datei und im Homebrew des DM.

**`homebrew`** hat denselben Aufbau wie eine
[Homebrew-Datei (.nsbrew)](../homebrew-format/README.md) (`monster`, `item`,
`handout`, `class`, `feat` …, `format` darf fehlen). Die Einträge landen beim
Import im Homebrew des DM und stehen danach auch im Kompendium bereit.

**Bilder** im mitgelieferten Homebrew (Porträt `token` bei Monstern, `image`
bei Items und Handouts) sind eine Data-URL, eine https-Adresse oder ein
Verweis `bild:<name>.jpg` auf ein Bild, das Claude bei der App bestellt hat
(siehe [Homebrew-Format](../homebrew-format/README.md#bilder)). Die App setzt
das fertige Bild beim Übernehmen ein; Dateien mit Verweisen auf Bilder, die
noch entstehen, warten im Eingang, bis die Bilder da sind.

---

## 12. Figuren (`tokens`)

Fertig aufgestellte NPCs und Monster, etwa Wachen am Tor oder der Wirt hinter
der Theke. Sie stehen pro Ebene in `tokens`:

```json
"tokens": [
  { "ref": "Goblin", "at": [12.5, 8.5], "name": "Goblin-Wache 1", "disposition": "hostile" },
  { "ref": "Wärter Grimm", "at": [14.5, 9.5], "hidden": true },
  { "statblock": { "name": "Ratte", "cr": "0", "hp": { "average": 1 }, "size": ["T"] }, "at": [3.5, 4.5] }
]
```

| Feld          | Bedeutung                                                                                   |
|---------------|---------------------------------------------------------------------------------------------|
| `at`          | Mitte der Figur in Feldern, meist eine Feldmitte wie `[12.5, 8.5]`                          |
| `ref`         | Name des NPCs/Monsters, gesucht wie bei Markern: `homebrew` der Datei, eigenes Homebrew, Kompendium |
| `statblock`   | statt `ref`: kompletter Statblock im 5etools-Format                                         |
| `name`        | Anzeigename auf der Karte (Standard: Name des Statblocks), z. B. „Goblin 2“                 |
| `hidden`      | `true`: nur der DM sieht die Figur, bis er sie aufdeckt                                     |
| `disposition` | `hostile`, `neutral` oder `friendly` (Farbe des Rings)                                      |

- Die Figur bekommt Werte, Trefferpunkte und Porträt aus dem Statblock. Ein
  NPC aus dem `homebrew` der Datei bringt sein Porträt (`token`) gleich mit.
- Spielerfiguren gehören nicht in die Datei; die stellen die Spieler selbst
  auf.
- Wird `ref` nicht gefunden, bleibt die Figur weg und der Import meldet es.
- **Beim Ersetzen einer Karte** (`ziel.karte`) bleiben Figuren, die es auf
  der Karte schon gibt, wo sie im Spiel hingezogen wurden. Gezählt wird nach
  Namen: Stehen zwei „Goblin-Wache“ in der Datei und eine schon auf der
  Karte, kommt nur eine dazu. Eine Figur, die im Spiel besiegt und entfernt
  wurde, kommt beim nächsten Ersetzen also wieder; dann den Eintrag aus der
  Datei nehmen.
- `nsmap.py preview` zeichnet Figuren als weiße Kreise mit Namen. In der
  Vorschau von **An Claude** sind NPCs weiß und Spielerfiguren blau.

---

## 13. Prüfliste

- [ ] `format` ist `"nerdshelf-map"`, `grid.cols`/`grid.rows` sind gesetzt.
- [ ] Jedes Bild hat das Seitenverhältnis `cols : rows`.
- [ ] Die Basis-Ebene (`floor: 0`) hat ein Bild.
- [ ] Wände liegen dort, wo im Bild Wände sind (gleiche Feld-Koordinaten).
- [ ] Türen und Fenster liegen **auf** einer durchgehenden Wand, bei runden
      Wänden auf genau einem geraden Teilstück.
- [ ] Rundungen bestehen aus genug Punkten (etwa einer pro Feld Bogenlänge).
- [ ] Geschlossene Formen im Freien haben `noRoof: true`.
- [ ] Bäume, Felsen, Wagen, Säulen und Büsche haben zusätzlich
      `seeThrough: true`, sonst sind sie für Spieler schwarze Flecken.
- [ ] Wandenden schließen dicht an die nächste Wand an (keine Lücke unter
      0,75 Feldern, durch die Licht fällt).
- [ ] Jeder Raum ist über mindestens eine Tür erreichbar; ein geschlossener
      Raum mit Lichtern, Markern oder Figuren hat eine Tür, ein Fenster oder
      eine Treppe.
- [ ] Lichter stehen innerhalb der Räume, die sie beleuchten sollen, und
      nicht in einer Wand.
- [ ] Übergänge verweisen auf vorhandene Ebenen-`id`s, das Feld ist im Bild
      als Treppe, Leiter oder Portal erkennbar.
- [ ] Marker und Figuren liegen auf der richtigen Ebene; jedes `ref` hat
      einen passenden Eintrag in `homebrew` oder ist ein offizieller Name.
- [ ] Bei einer geänderten Karte aus **An Claude**: `ziel` steht ganz oben,
      Ebenen-`id`s und `nerdshelf:karte/…`-Verweise sind unverändert.
- [ ] `python nsmap.py check karte.nsmap` meldet `OK` und keine Hinweise zu
      Wänden.

---

## 14. `nsmap.py`

Python 3, nur Standardbibliothek. Für Vorschaubilder und Bilder aus Pillow wird
[Pillow](https://pypi.org/project/pillow/) gebraucht (`pip install pillow`).

### Prüfen und ansehen

```
python nsmap.py check   karte.nsmap
python nsmap.py preview karte.nsmap -o vorschau.png
```

`check` wendet dieselben Regeln an wie der Import im Spieltisch und gibt eine
Übersicht aus. `preview` zeichnet alle Ebenen nebeneinander. Darauf sind
Wände rot, sichtbare Hindernisse orange, Türen gelb, Fenster türkis, Zäune
blau, Büsche grün und Schattenwände lila. Lichter erscheinen als Kreis mit ihrer dämmrigen
Reichweite, Übergänge als lila Feld mit Buchstabe, Gelände als Fläche, Figuren
als weiße Kreise.

`check` meldet außerdem typische Versehen beim Wändeziehen, dieselben wie der
Import: Wandenden knapp neben einer Wand (Lücke), Lichter in einer Wand und
geschlossene Räume mit Inhalt, aber ohne Tür, Fenster oder Treppe.

### Als Bibliothek

```python
from nsmap import NsMap, circle, box

m = NsMap("Wachturm", cols=20, rows=16, opacity=0.25)
m.settings(light="dark", roomsDark=True, fog="dynamic")

eg = m.level("eg", "Erdgeschoss", 0, image="eg.png")    # Pfad, Bytes oder PIL.Image
eg.room(5, 4, 10, 8)                                    # geschlossener Raum 10x8 Felder
eg.door((9, 12), (11, 12))                              # Tür auf der Südwand
eg.window((15, 7), (15, 8))
eg.obstacle(circle((2.5, 2.5), 0.8), kind="cover")    # Busch: sichtbar, dahinter blickdicht
eg.obstacle(box((16, 3), 2, 1, 20))                    # schräg stehender Wagen
eg.light((10, 8), preset="torch")
eg.terrain("difficult", rects=[[1, 12, 3, 3]])

og = m.level("og", "Turmzimmer", 1, image="og.png")
og.room(5, 4, 10, 8)
m.transition("stairs", ("eg", (6, 5)), ("og", (6, 5)), name="Wendeltreppe")

m.save("wachturm.nsmap")                                # prüft vorher, bricht bei Fehlern ab
```

PIL-Bilder ohne Transparenz werden als JPEG eingebettet, mit Transparenz als
PNG.

**Rundungen und freie Formen.** Winkel in Grad wie auf dem Bild: 0 = rechts
(Osten), 90 = unten (Süden), im Uhrzeigersinn. Alle Funktionen liefern
Punktlisten in Feldern.

| Funktion                         | Ergebnis                                                              |
|----------------------------------|-----------------------------------------------------------------------|
| `circle(mitte, r, n=None)`       | Kreis, ohne `n` etwa ein Punkt pro Feld Umfang (mindestens 12)        |
| `ellipse(mitte, rx, ry, n=None)` | Ellipse                                                               |
| `arc(mitte, r, a0, a1, n=None)`  | Bogen von `a0` nach `a1` im Uhrzeigersinn, beide Endpunkte enthalten  |
| `box(mitte, b, h, winkel=0)`     | gedrehtes Rechteck: Säulen, Steine, schräge Möbel                     |
| `segment(punkte, i, closed=True)`| das i-te gerade Teilstück als `(a, b)`, für Tür oder Fenster darauf   |
| `on_segment(a, b, p, q)`         | Stück der Linie a–b vom Anteil `p` bis `q`, etwa 0.4 bis 0.6          |

```python
from nsmap import NsMap, circle, arc, box, segment, on_segment

turm = circle((10, 10), 4)                        # runder Turm, 25 Punkte
eg.wall(turm, closed=True)
eg.door(*segment(turm, 6))                        # Tür auf dem 7. Teilstück
eg.window(*segment(turm, 18))

haus = [(12, 6), (28, 6), (28, 18), (12, 18)] + arc((12, 14.5), 2.5, 90, 270)
eg.wall(haus, closed=True)                        # Haus mit rundem Erker, EIN Linienzug

eg.obstacle(box((6.3, 12.1), 0.4, 0.4, 30))     # gedrehte Säule, sichtbar
schraeg = [(30, 4), (36.5, 9.2)]
eg.wall(schraeg)
eg.door(*on_segment(*schraeg, 0.45, 0.6))         # Tür mitten in der schrägen Wand
```

**DM-Marker und mitgelieferte NPCs/Items** (Abschnitt 11):

```python
from nsmap import NsMap, roll, text, handout, item, creature, to_data_url

m.homebrew(
    monster=[{"name": "Wärter Grimm", "cr": "1", "hp": {"average": 27}, "size": ["M"],
              "disposition": "hostile", "token": to_data_url("grimm.png")}],
    item=[{"name": "Rostiger Zellenschlüssel", "type": "G", "entries": ["Öffnet die Zellen."]}],
)
eg.marker((12.5, 8.5), "Kammer des Wärters", icon="npc", remind_ft=10, entries=[
    "Geruch nach kaltem Rauch erwähnen",                   # Stichpunkt zum Abhaken
    text("Ein schmaler Raum, an der Wand hängen Ketten …", title="Beim Betreten"),
    roll(skill="Perception", dc=14, label="Falltür"),
    roll(ability="dex", save=True, dc=12, label="Falle"),
    roll(formula="2d6", label="Fallschaden"),
    handout("Zerknüllter Brief", "**Morgen um Mitternacht.**", language="elvish"),
    creature("Wärter Grimm", note="Redet nur gegen Gold"),
    item("Rostiger Zellenschlüssel", note="Am Gürtel"),
])
eg.marker((5.5, 9.5), "Eingang", icon="note", pin=("Ladenschild", "Mira – Kräuter & Tränke"))
```

`check` meldet Verweise, die nicht im `homebrew` der Datei stehen (die müssen
dann beim DM im Homebrew oder Kompendium vorhanden sein). `preview` zeichnet
Marker als Punkte mit Titel.

**Figuren aufstellen** (Abschnitt 12):

```python
eg.token((12.5, 8.5), "Wärter Grimm", disposition="hostile")
eg.token((3.5, 4.5), "Goblin", name="Goblin-Wache 1", hidden=True)
eg.token((4.5, 4.5), "Goblin", name="Goblin-Wache 2", hidden=True)
```

**Ziel festlegen** (Abschnitt 2, `ziel`): `target` setzt `ziel` als erstes
Feld. Damit übernimmt NerdShelf die Karte in diese Kampagne, auch wenn die
Datei im Download-Ordner landet und dort abgeholt wird.

```python
m.target("8f3c…", name="Der alte Laden")                      # neue Karte in der Kampagne
m.target("8f3c…", karte="1b7e…", karte_name="Waldtaverne")     # vorhandene Karte ersetzen
```

### Aus anderen Formaten umwandeln

**Universal VTT** (`.uvtt`, `.dd2vtt`, `.df2vtt`, wie sie viele
Karten-Editoren exportieren). Jede Datei wird eine Ebene:

```
python nsmap.py from-uvtt erdgeschoss.dd2vtt obergeschoss.dd2vtt \
    --names "Erdgeschoss,Obergeschoss" --floors "0,1" --name "Gasthaus" -o gasthaus.nsmap
```

Übernommen werden Bild, Raster, Wände, Türen (offen oder zu), Lichter und die
Umgebungshelligkeit. Alle Dateien brauchen dieselbe Feldzahl.

**Foundry VTT** (exportierte Szene als JSON plus Hintergrundbild):

```
python nsmap.py from-foundry szene.json --image hintergrund.webp -o szene.nsmap
```

Übernommen werden Raster, der Rand um die Szene (padding) und die Verschiebung
des Hintergrunds. Wände werden nach ihren Bewegungs-, Sicht- und
Lichteinstellungen zu Wand, Tür (offen, zu, abgeschlossen), Fenster, Zaun,
Busch oder Schattenwand. Lichter werden mit Reichweite und Farbe übernommen.

Nach dem Umwandeln lohnt sich `preview`, danach können Ebenen, Fenster,
Übergänge oder Gelände mit der Bibliothek ergänzt werden:

```python
from nsmap import NsMap
m = NsMap.load("gasthaus.nsmap")
m.transition("stairs", ("l0", (4, 6)), ("l1", (4, 6)), name="Treppe")
m.save("gasthaus.nsmap")
```

Weitere Formate lassen sich nach demselben Muster anbinden: Bild einlesen,
Pixel durch Pixel-pro-Feld teilen und Feld-Koordinaten in `NsMap`/`Level`
schreiben.
