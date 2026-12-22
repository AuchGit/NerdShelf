// homebrewFile.js
//
// NerdShelf-Homebrew-Datei: NPCs/Monster, Items, Zauber, Hintergründe und
// Völker in EINER JSON-Datei — im Aufbau einer 5etools-Homebrew-Datei
// (Wurzelschlüssel monster, item, spell, …). Damit lassen sich auch fertige
// 5etools-Homebrew-Dateien direkt importieren. Beschreibung: docs/homebrew-format.
//
//   {
//     "format": "nerdshelf-homebrew", "version": 1, "name": "…",
//     "_meta": { "sources": [{ "json": "MEINABENTEUER", "full": "…" }] },
//     "monster": [ … ], "item": [ … ], "spell": [ … ], "background": [ … ], "race": [ … ]
//   }
//
// NerdShelf-Zusätze (5etools ignoriert sie):
//   monster.token        Bild als data:-URL (wird beim Import hochgeladen) oder https-URL
//   monster.disposition  'hostile' | 'neutral' | 'friendly' → Token-Farbe beim Setzen
//
// Rein: keine Netzwerk-/Store-Zugriffe (siehe homebrewImport.js).
import { validateHomebrew } from './homebrewValidate'
import { tagCreature, tagSpell } from './statblockTags'

export const HOMEBREW_FILE_FORMAT = 'nerdshelf-homebrew'
export const HOMEBREW_FILE_VERSION = 1

// Wurzelschlüssel der Datei → Homebrew-Art im Store (homebrewStore KINDS).
export const FILE_KINDS = {
  monster: 'creatures',
  item: 'items',
  spell: 'spells',
  background: 'backgrounds',
  race: 'races',
}
export const KIND_LABELS = {
  creatures: 'NPCs/Monster',
  items: 'Items',
  spells: 'Zauber',
  backgrounds: 'Hintergründe',
  races: 'Völker',
}
const DISPOSITION_IDS = ['hostile', 'neutral', 'friendly']
// 5etools-Schlüssel, die es gibt, die wir aber (noch) nicht aus Dateien lesen.
const KNOWN_UNSUPPORTED = ['class', 'subclass', 'classFeature', 'subclassFeature', 'feat', 'optionalfeature',
  'deity', 'object', 'vehicle', 'trap', 'hazard', 'condition', 'disease', 'reward', 'psionic', 'language',
  'table', 'variantrule', 'cult', 'boon', 'charoption', 'recipe', 'deck', 'card', 'itemGroup', 'baseitem',
  'magicvariant', 'itemProperty', 'itemType', 'adventure', 'adventureData', 'book', 'bookData', 'legendaryGroup',
  'monsterFluff', 'itemFluff', 'spellFluff', 'raceFluff', 'backgroundFluff', 'subrace']

export class HomebrewFileError extends Error {
  constructor(problems) {
    super(problems.join('\n'))
    this.name = 'HomebrewFileError'
    this.problems = problems
  }
}

/** Sieht nach Homebrew-Datei aus (NerdShelf oder 5etools)? */
export function isHomebrewFile(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false
  if (data.format === HOMEBREW_FILE_FORMAT) return true
  if (data.format) return false // z. B. nerdshelf-map
  return Object.keys(FILE_KINDS).some((k) => Array.isArray(data[k]))
}

const str = (v) => (typeof v === 'string' ? v.trim() : '')

/**
 * Datei prüfen und in Einträge zerlegen.
 * @returns {{ name, source, entries: [{kind, entry}], warnings: string[], counts: {kind: n} }}
 * @throws HomebrewFileError wenn gar nichts Brauchbares drin ist
 */
export function parseHomebrewFile(data) {
  if (!isHomebrewFile(data)) {
    throw new HomebrewFileError(['Keine Homebrew-Datei: erwartet "format": "nerdshelf-homebrew" oder 5etools-Listen wie "monster" und "item".'])
  }
  const warnings = []
  if ((data.version ?? 1) > HOMEBREW_FILE_VERSION) {
    warnings.push(`Dateiversion ${data.version} ist neuer als diese App (${HOMEBREW_FILE_VERSION}) — unbekannte Felder werden ignoriert.`)
  }
  const metaSource = str(data._meta?.sources?.[0]?.json)
  const source = metaSource || 'HB'
  const entries = []
  const counts = {}
  const seen = new Set()

  for (const [root, kind] of Object.entries(FILE_KINDS)) {
    const list = data[root]
    if (list == null) continue
    if (!Array.isArray(list)) { warnings.push(`„${root}" ist keine Liste — übersprungen.`); continue }
    list.forEach((raw, i) => {
      const where = `${root}[${i}]${raw?.name ? ` „${raw.name}"` : ''}`
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) { warnings.push(`${where}: kein Objekt — übersprungen.`); return }
      if (!str(raw.name)) { warnings.push(`${where}: ohne Namen — übersprungen.`); return }
      // 5etools-Kopien („_copy") brauchen das Original — können wir nicht auflösen.
      if (raw._copy) { warnings.push(`${where}: „_copy" (Kopie eines anderen Eintrags) wird nicht unterstützt — übersprungen.`); return }
      // Würfelbare Werte in 5etools-Schreibweise, wie bei offiziellen Einträgen.
      let entry = { ...raw, name: str(raw.name), source: str(raw.source) || source }
      if (kind === 'creatures') entry = tagCreature(entry)
      if (kind === 'spells') entry = tagSpell(entry)
      delete entry._localMeta
      if (kind === 'creatures') normalizeCreatureExtras(entry, where, warnings)
      if (kind === 'spells') normalizeSpellClasses(entry)
      const key = `${kind}|${entry.name.toLowerCase()}|${entry.source.toLowerCase()}`
      if (seen.has(key)) { warnings.push(`${where}: doppelt (gleicher Name und Quelle) — nur der erste zählt.`); return }
      seen.add(key)
      for (const v of validateHomebrew(kind, entry)) {
        if (v.level === 'error') warnings.push(`${where}: ${v.msg}`)
      }
      entries.push({ kind, entry })
      counts[kind] = (counts[kind] || 0) + 1
    })
  }

  const ignored = Object.keys(data).filter((k) => KNOWN_UNSUPPORTED.includes(k) && Array.isArray(data[k]) && data[k].length)
  if (ignored.length) warnings.push(`Nicht importiert (wird hier nicht unterstützt): ${ignored.join(', ')}.`)
  if (!entries.length) throw new HomebrewFileError(['Die Datei enthält keine importierbaren Einträge.', ...warnings])

  return { name: str(data.name) || str(data._meta?.sources?.[0]?.full) || 'Homebrew', source, entries, warnings, counts }
}

// NerdShelf-Zusätze am Monster prüfen und in die gespeicherte Form bringen.
function normalizeCreatureExtras(entry, where, warnings) {
  if (entry.token != null) {
    const t = str(entry.token)
    if (/^data:image\//i.test(t) || /^https?:\/\//i.test(t)) entry.token = t
    else { warnings.push(`${where}: token muss eine data:image-URL oder https-Adresse sein — ignoriert.`); delete entry.token }
  }
  if (entry.disposition != null) {
    const d = str(entry.disposition).toLowerCase()
    if (DISPOSITION_IDS.includes(d)) entry.disposition = d
    else { warnings.push(`${where}: disposition „${entry.disposition}" unbekannt (hostile, neutral, friendly) — ignoriert.`); delete entry.disposition }
  }
}

// Zauber: NerdShelf liest die Klassen als Namensliste (["Wizard", "Bard"]);
// 5etools-Dateien liefern { fromClassList: [{ name, source }] } — umwandeln.
function normalizeSpellClasses(entry) {
  const c = entry.classes
  if (!c || Array.isArray(c) || typeof c !== 'object') return
  const names = [...(c.fromClassList || []), ...(c.fromClassListVariant || [])]
    .map((x) => (typeof x === 'string' ? x : x?.name))
    .filter((x) => typeof x === 'string' && x.trim())
  entry.classes = [...new Set(names)]
}

/** Zusammenfassung für die Rückfrage vor dem Import: „3 NPCs/Monster, 2 Items". */
export function describeCounts(counts) {
  return Object.entries(counts || {})
    .filter(([, n]) => n > 0)
    .map(([k, n]) => `${n} ${KIND_LABELS[k] || k}`)
    .join(', ')
}

/**
 * Eigene Homebrew-Einträge als Datei (zum Weitergeben / Sichern).
 * @param byKind { creatures: [...], items: [...], … } (Einträge aus homebrewStore)
 */
export function buildHomebrewFile(byKind, { name = 'Homebrew', source = null } = {}) {
  const out = { format: HOMEBREW_FILE_FORMAT, version: HOMEBREW_FILE_VERSION, name }
  if (source) out._meta = { sources: [{ json: source, full: name }] }
  for (const [root, kind] of Object.entries(FILE_KINDS)) {
    const list = (byKind?.[kind] || []).filter((e) => e?.name).map((e) => {
      const { _localMeta, ...rest } = e
      void _localMeta
      return rest
    })
    if (list.length) out[root] = list
  }
  return out
}

/**
 * Verweis auf einen Eintrag per Name auflösen („Wärter Grimm" oder
 * „Goblin|XMM" mit Quelle). Groß-/Kleinschreibung egal.
 */
export function findByRef(ref, list) {
  const raw = str(ref)
  if (!raw || !Array.isArray(list)) return null
  const [name, src] = raw.split('|').map((s) => s.trim().toLowerCase())
  const hits = list.filter((e) => String(e?.name || '').toLowerCase() === name)
  if (!hits.length) return null
  if (src) return hits.find((e) => String(e.source || '').toLowerCase() === src) || null
  return hits[0]
}
