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
  eintragen (dort steht nur, was vor der Installation angezeigt wird).
- Tests: `npx vitest run src/shared/claude` baut das Kit, entpackt die
  Erweiterung und spricht Server und Lader über stdio an.
