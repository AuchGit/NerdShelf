# Claude-Kit

Alles, womit Claude Desktop für NerdShelf Abenteuer plant, Karten (`.nsmap`)
und Homebrew (`.nsbrew`) baut, prüft und an die App schickt. Für Benutzer
beschrieben im Handbuch unter „Mit Claude erstellen“.

## Aufbau

| Teil | Wo | Ändert sich |
| --- | --- | --- |
| **Erweiterung** (Lader) | `erweiterung/` — `manifest.json`, `server/index.mjs` | selten; Benutzer installieren sie einmal |
| **Kit** (Inhalt) | `server.mjs`, `anleitung.md`, Vorlagen, Beispiele, Vorschaubilder | mit jedem Release; kommt ohne Neuinstallation an |

Der Lader sucht das Kit im Arbeitsordner `Dokumente\NerdShelf\Claude\Kit`,
den die Desktop-App bei jedem Start neu schreibt, und startet dessen
`server.mjs`. Ist die App nicht installiert oder ihr Kit älter als das
mitgelieferte, nimmt er das Kit, das in der Erweiterung steckt.

## Arbeitsordner und App

`Dokumente\NerdShelf\Claude` ist die einzige Verbindung zwischen Claude und
der App. Beide Seiten schreiben Dateien atomar (temporäre Datei, dann
umbenennen).

| Ordner / Datei | Schreibt | Inhalt |
| --- | --- | --- |
| `Kit\` | App | Kit, bei jedem Start neu |
| `Abenteuer\` | Claude / Benutzer | pro Abenteuer `bibel.md` (vorige Fassungen in `frueher\`) und `abenteuer.json`: Anzeigename und Kampagne in NerdShelf |
| `Bilder\` | Claude, Benutzer, App | Kartenbilder; Bilder, die die App für Claude erzeugt; `.warteschlange.json` (nur die App schreibt sie) |
| `Eingang\` | Claude | fertige `.nsmap`/`.nsbrew`; übernommen nach `erledigt\` oder `fehler\`, dazu `<Datei>.ergebnis.json` |
| `Kampagnen\` | App | `kampagnen.json` (Spiegel der Kampagnen, die der Benutzer leitet), pro Kampagne exportierte Karten, `vorschau\`, Sicherungen in `frueher\` |
| `Anfragen\` | Claude, App | `<id>.json` als Frage an die laufende App, `<id>.antwort.json` als Antwort |
| `verbindung.json` | Server | Lebenszeichen des Servers |
| `nerdshelf.json` | App | Lebenszeichen der App: läuft, angemeldet, offener Spieltisch, Zeit, ob ein Bilddienst-Schlüssel gesetzt ist, ob Karten ohne offenen Spieltisch übernommen werden (`kartenOhneSpieltisch`, falsch im LAN-Modus) |
| `downloads.json` | App | Abholen aus dem Download-Ordner: ein/aus, seit wann, schon abgeholte Dateien |

- Eine Datei mit `ziel` als erstem Schlüssel gehört zu einer Kampagne. Rust
  liest nur den Anfang (`peek_ziel` in `src-tauri/src/claude.rs`).
  Homebrew übernimmt die App sofort (`src/features/dnd/claude/claudeAgent.js`).
  Karten übernimmt der offene Spieltisch dieser Kampagne
  (`src/features/dnd/vtt/lib/claudeMaps.js`). Ist kein Spieltisch offen,
  lädt die App die Kampagne kurz im Hintergrund
  (`src/features/dnd/vtt/lib/backgroundTable.js`): Spieltisch-Zustand
  belegen (`state/storeLock.js`), Stand laden, Karte einspielen, warten, bis
  alles gespeichert ist (`drain()` der Sync-Klassen), wieder abbauen. Öffnet
  der Benutzer währenddessen einen Spieltisch, wartet der kurz. Im LAN-Modus
  liegt der Kartenstand nur beim offenen Spieltisch vor; dort bleibt es beim
  Warten.
- Anfragen (`kampagnen`, `kampagne_anlegen`, `karte_holen`) beantwortet
  `claudeAgent.js` (`karte_holen` ebenfalls über den Hintergrund-Spieltisch).
  Der Server wartet nur, wenn `nerdshelf.json` frisch ist, sonst nimmt er
  `kampagnen.json` oder meldet, dass die App nicht läuft.
- **Abenteuer und Kampagne.** `abenteuer_bibel_speichern` mit `kampagne`
  merkt sich die Kampagne in `abenteuer.json`. `nerdshelf_senden` mit
  `abenteuer` schickt an diese Kampagne und trägt das Abenteuer bei jedem
  Eintrag ein (`addAdventure` aus `homebrewFile.js`, auch im `homebrew`-Block
  von Karten). Karten und Abenteuer-Dateien ohne Kampagne lehnt der Server ab,
  damit Claude einmal nachfragt (`ohne_kampagne` nur auf ausdrücklichen
  Wunsch).
- Die App bemerkt Änderungen über einen Beobachter in `claude.rs`
  (Ereignis `claude-changed`), nicht per Abfrage aus dem Fenster.
- **Bilder.** `nerdshelf_bilder_erzeugen` schreibt eine Anfrage `art: "bilder"`.
  Die App (`src/shared/claude/claudeImages.js`) reiht sie ein, erzeugt die
  Bilder nacheinander über den Bilddienst (`src/shared/images/imageGen.js`,
  ohne Schlüssel etwa ein Bild pro 46 s) und speichert sie als JPEG in
  `Bilder\`. Den Stand schreibt sie nach `Bilder\.warteschlange.json`; die
  offenen Aufträge stehen ebenfalls dort, damit nach einem Neustart nichts
  verloren geht. Der Schlüssel bleibt in der App. Die Prüfung meldet eigene
  NSCs, Monster und Items ohne Bild als Hinweis (`missingImageHints`), damit
  Claude die Bilder nicht aufschiebt.
- **`bild:`-Verweise.** `nerdshelf_senden` bettet fertige Bilder ein und
  lässt Verweise auf Bilder, die noch entstehen, als `bild:<name>.jpg` stehen.
  Der Beobachter meldet pro Eingangsdatei die fehlenden Bilder (`bilder`);
  die App übernimmt sie erst, wenn alle da sind. `claude_inbox_read` setzt
  die Bilder beim Lesen als Data-URL ein.
- **SVG-Ersatz.** Kann kein Bild erzeugt werden, zeichnet Claude ein SVG und
  legt es mit `nerdshelf_svg_speichern` als `Bilder\<name>.svg` ab (Prüfung in
  `checkSvg`: viewBox, keine Skripte, kein `foreignObject`, keine Verweise
  nach außen). Ein Verweis `bild:<name>.jpg`, dessen JPG fehlt und nicht
  bestellt ist, nimmt das gleichnamige SVG; als Bild einer Kartenebene ist
  SVG nicht erlaubt. Beim Import rastert die App SVG-Bilder vor dem Hochladen
  (`src/shared/images/svgImage.js`), weil der Spieltisch SVG-Quellen in WebGL
  nicht zuverlässig zeichnet.
- **Download-Ordner.** Ist das Abholen an (Standard, sobald die
  Erweiterung einmal lief), kopiert der Beobachter neue `.nsmap`/`.nsbrew`
  (auch `.json`/`.txt` mit passendem `format`) aus dem Download-Ordner in
  `Eingang\` und meldet sie mit `claude-downloads`. Die Datei im
  Download-Ordner bleibt.

## Bauen

`npm run claude:kit` (läuft auch vor `dev`, `build` und `build:web`) erzeugt
in `public/claude/`:

- `kit/` — die Kit-Dateien plus `index.json` und `validate.mjs`. `validate.mjs`
  bündelt die echten Parser der App (`nsMap.js`, `homebrewFile.js`), damit
  Claude mit denselben Regeln prüft wie der Import.
  Die Formatbeschreibungen und Vorlagen kommen aus `docs/kartenformat` und
  `docs/homebrew-format`.
- `nerdshelf.mcpb` — die Erweiterung mit dem aktuellen Kit darin.
- `erweiterung.json` — Lader-Version, damit die App erkennt, wenn eine
  Neuinstallation nötig ist.

`public/claude/` ist nicht eingecheckt.

## Beim Ändern

- **Anleitung, Formate, Werkzeuge** (`anleitung.md`, `server.mjs`, Vorlagen):
  einfach ändern — das nächste Release bringt es zu allen.
- **Lader** (`erweiterung/server/index.mjs`, `manifest.json`): nur wenn es
  nicht anders geht. Dann `LOADER_VERSION` in `index.mjs` und `version` im
  Manifest hochzählen; die App zeigt daraufhin in den Einstellungen
  „Bitte einmal neu installieren“.
- Neue Werkzeuge in `server.mjs` zusätzlich in der Liste `tools` im Manifest
  eintragen (dort steht nur, was vor der Installation angezeigt wird; ein
  Test prüft, dass beide Listen gleich sind).
- Der laufende Server schaut alle 5 Sekunden, ob die App ein neueres Kit
  geschrieben hat, lädt dann `server.mjs` neu und meldet Claude geänderte
  Werkzeuge und Vorlagen. Nach einem Update muss Claude Desktop deshalb nicht
  neu gestartet werden, sofern der laufende Server dieses Nachladen schon
  kennt (ab Kit 1.1.57).
- Tests: `npx vitest run src/shared/claude` baut das Kit, entpackt die
  Erweiterung und spricht Server und Lader über stdio an.
