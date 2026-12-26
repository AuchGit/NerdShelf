// homebrewFile.js
//
// NerdShelf-Homebrew-Datei (.nsbrew): alles Homebrew in EINER JSON-Datei — im
// Aufbau einer 5etools-Homebrew-Datei (Wurzelschlüssel monster, item, spell,
// class, feat, …). Damit lassen sich auch fertige 5etools-Homebrew-Dateien
// direkt importieren. Beschreibung: docs/homebrew-format.
//
//   {
//     "format": "nerdshelf-homebrew", "version": 2, "name": "…",
//     "_meta": { "sources": [{ "json": "MEINABENTEUER", "full": "…" }] },
//     "monster": [ … ], "item": [ … ], "spell": [ … ], "spellList": [ … ],
//     "background": [ … ], "race": [ … ], "class": [ … ], "subclass": [ … ],
//     "classFeature": [ … ], "feat": [ … ], "optionalfeature": [ … ], "handout": [ … ]
//   }
//
// NerdShelf-Zusätze (5etools ignoriert sie):
//   monster.token        Bild als data:-URL (wird beim Import hochgeladen) oder https-URL;
//                        dient als Token und als Porträt
//   item.image           Bild des Gegenstands, wie monster.token
//   monster.disposition  'hostile' | 'neutral' | 'friendly' → Token-Farbe beim Setzen
//   *.spellLists         Namen von Spell-Listen, die der Eintrag freischaltet
//   spellList            { name, spells: [Zaubernamen], classes? }
//   handout              { name, body (Markdown), image?, language?, category?, notes? } — geheim,
//                        bis die Spielleitung es im Spieltisch zeigt
//   class                NerdShelf-Aufbau (Features direkt an der Klasse) oder 5etools-
//                        Aufbau mit Verweisen (convert/fivetoolsClass.js)
//
// Rein: keine Netzwerk-/Store-Zugriffe (siehe homebrewImport.js).
import { validateHomebrew } from './homebrewValidate'
import { tagCreature, tagSpell } from './statblockTags'
import { resolveClassLists } from './convert/fivetoolsClass'
import { INGAME_LANGUAGES, normLang } from '../../vtt/lib/fantasyLanguage'
import { categoryOf, mergeAdventures, normalizeAdventures, withTags } from './homebrewTags'

export const HOMEBREW_FILE_FORMAT = 'nerdshelf-homebrew'
export const HOMEBREW_FILE_VERSION = 2
export const HOMEBREW_FILE_EXT = 'nsbrew'

// Wurzelschlüssel der Datei → Homebrew-Art im Store (homebrewStore KINDS).
export const FILE_KINDS = {
  monster: 'creatures',
  item: 'items',
  spell: 'spells',
  spellList: 'spelllists',
  background: 'backgrounds',
  race: 'races',
  class: 'classes',
  subclass: 'subclasses',
  classFeature: 'features',
  feat: 'feats',
  optionalfeature: 'optionalfeatures',
  handout: 'handouts',
}
// Schlüssel, die beim Auflösen in andere Listen aufgehen.
const HELPER_KEYS = ['subclassFeature']
export const KIND_LABELS = {
  creatures: 'NPCs/Monster',
  items: 'Items',
  spells: 'Zauber',
  spelllists: 'Spell-Listen',
  backgrounds: 'Hintergründe',
  races: 'Völker',
  classes: 'Klassen',
  subclasses: 'Subklassen',
  features: 'Features',
  feats: 'Talente',
  optionalfeatures: 'Optionale Features',
  handouts: 'Handouts',
}
const DISPOSITION_IDS = ['hostile', 'neutral', 'friendly']
// 5etools-Schlüssel, die es gibt, die wir aber (noch) nicht aus Dateien lesen.
const KNOWN_UNSUPPORTED = [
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
  return [...Object.keys(FILE_KINDS), ...HELPER_KEYS].some((k) => Array.isArray(data[k]))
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
  // „abenteuer" auf oberster Ebene gilt für alle Einträge der Datei.
  const fileAdventures = normalizeAdventures(data.abenteuer)
  const entries = []
  const counts = {}
  const seen = new Set()

  // Listen, die keine Listen sind, gleich melden — und nicht weiterreichen.
  const lists = {}
  for (const root of [...Object.keys(FILE_KINDS), ...HELPER_KEYS]) {
    const list = data[root]
    if (list == null) continue
    if (!Array.isArray(list)) { warnings.push(`„${root}" ist keine Liste — übersprungen.`); continue }
    lists[root] = list
  }
  // Klassen im 5etools-Aufbau: Feature-Verweise auflösen (NerdShelf-Aufbau bleibt).
  if (['class', 'subclass', 'classFeature', 'subclassFeature'].some((k) => lists[k])) {
    const res = resolveClassLists(lists)
    warnings.push(...res.warnings)
    if (lists.class) lists.class = res.classes
    if (lists.subclass) lists.subclass = res.subclasses
    if (lists.classFeature || res.features.length) lists.classFeature = res.features
  }

  for (const [root, kind] of Object.entries(FILE_KINDS)) {
    const list = lists[root]
    if (!list) continue
    list.forEach((raw, i) => {
      const label = raw?.name || raw?.title
      const where = `${root}[${i}]${label ? ` „${label}"` : ''}`
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) { warnings.push(`${where}: kein Objekt — übersprungen.`); return }
      // Handouts dürfen „title" statt „name" haben (wie im Spieltisch).
      const name = str(raw.name) || (kind === 'handouts' ? str(raw.title) : '')
      if (!name) { warnings.push(`${where}: ohne Namen — übersprungen.`); return }
      // 5etools-Kopien („_copy") brauchen das Original — können wir nicht auflösen.
      if (raw._copy) { warnings.push(`${where}: „_copy" (Kopie eines anderen Eintrags) wird nicht unterstützt — übersprungen.`); return }
      // Würfelbare Werte in 5etools-Schreibweise, wie bei offiziellen Einträgen.
      let entry = { ...raw, name, source: str(raw.source) || source }
      if (kind === 'creatures') entry = tagCreature(entry)
      if (kind === 'spells') entry = tagSpell(entry)
      delete entry._localMeta
      normalizeSpellListRefs(entry)
      if (kind === 'creatures') normalizeCreatureExtras(entry, where, warnings)
      if (kind === 'spells') normalizeSpellClasses(entry)
      if (NORMALIZE[kind] && NORMALIZE[kind](entry, where, warnings) === false) return
      // Ordnen: Abenteuer (auch aus der Datei) und Kategorie in die gespeicherte Form.
      entry = withTags(kind, entry, { abenteuer: mergeAdventures(entry.abenteuer, ...fileAdventures), kategorie: categoryOf(kind, entry) })
      const key = `${kind}|${entry.name.toLowerCase()}|${entry.source.toLowerCase()}`
        + (kind === 'subclasses' || kind === 'features' ? `|${String(entry.className || '').toLowerCase()}` : '')
        + (kind === 'features' ? `|${entry.level}` : '')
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

/**
 * Alle Einträge einer Homebrew-Datei (oder des „homebrew"-Blocks einer
 * Kartendatei) einem Abenteuer zuordnen.
 */
export function addAdventure(file, name) {
  const n = str(name)
  if (!n || !file || typeof file !== 'object') return file
  const out = { ...file }
  for (const k of [...Object.keys(FILE_KINDS), ...HELPER_KEYS]) {
    if (!Array.isArray(out[k])) continue
    out[k] = out[k].map((e) => (e && typeof e === 'object' && !Array.isArray(e) ? { ...e, abenteuer: mergeAdventures(e.abenteuer, n) } : e))
  }
  return out
}

// NerdShelf-Zusätze am Monster prüfen und in die gespeicherte Form bringen.
function normalizeCreatureExtras(entry, where, warnings) {
  imageField(entry, 'token', where, warnings)
  if (entry.disposition != null) {
    const d = str(entry.disposition).toLowerCase()
    if (DISPOSITION_IDS.includes(d)) entry.disposition = d
    else { warnings.push(`${where}: disposition „${entry.disposition}" unbekannt (hostile, neutral, friendly) — ignoriert.`); delete entry.disposition }
  }
}

// „spellLists": ["Name"] (lesbar für Autoren) → spellListIds, wie es die App
// liest; Namen statt interner IDs funktionieren dort ebenso.
function normalizeSpellListRefs(entry) {
  if (entry.spellLists == null) return
  const names = (Array.isArray(entry.spellLists) ? entry.spellLists : [entry.spellLists])
    .map((x) => (typeof x === 'string' ? x.trim() : str(x?.name))).filter(Boolean)
  const cur = Array.isArray(entry.spellListIds) ? entry.spellListIds : []
  const merged = [...new Set([...cur, ...names])]
  delete entry.spellLists
  if (merged.length) entry.spellListIds = merged
}

const toInt = (v, dflt) => { const n = parseInt(v, 10); return Number.isFinite(n) ? n : dflt }
const featureList = (list) => (Array.isArray(list) ? list : [])
  .filter((f) => f && typeof f === 'object' && str(f.name))
  .map((f) => ({ ...f, name: str(f.name), level: toInt(f.level, 1), entries: Array.isArray(f.entries) ? f.entries : (f.entries ? [f.entries] : []) }))
const LANGUAGE_IDS = INGAME_LANGUAGES.map((l) => l.id)

// data:image- oder https-Bild in e[key] behalten, sonst mit Hinweis weg.
function imageField(e, key, where, warnings) {
  if (e[key] == null) return
  const t = str(e[key])
  if (/^data:image\//i.test(t) || /^https?:\/\//i.test(t)) e[key] = t
  else {
    warnings.push(/^bild:/i.test(t)
      ? `${where}: ${key} „${t}" — das Bild fehlt (noch). Ohne Bild übernommen.`
      : `${where}: ${key} muss eine data:image-URL oder https-Adresse sein — ignoriert.`)
    delete e[key]
  }
}

// Prüfen und in die gespeicherte Form bringen; false = Eintrag überspringen.
const NORMALIZE = {
  items(e, where, warnings) {
    imageField(e, 'image', where, warnings)
  },
  classes(e) {
    if (typeof e.hd === 'number') e.hd = { faces: e.hd }
    e.classFeatures = featureList(e.classFeatures)
    if (Array.isArray(e.subclasses)) {
      e.subclasses = e.subclasses.filter((x) => x && str(x.name))
        .map((x) => ({ ...x, name: str(x.name), shortName: str(x.shortName) || str(x.name), features: featureList(x.features) }))
    }
  },
  subclasses(e, where, warnings) {
    if (!str(e.className)) { warnings.push(`${where}: „className" fehlt — zu welcher Klasse gehört die Subklasse? Übersprungen.`); return false }
    e.className = str(e.className)
    e.shortName = str(e.shortName) || e.name
    e.features = featureList(e.features)
  },
  features(e) {
    e.level = toInt(e.level, 1)
    if (!Array.isArray(e.entries)) e.entries = e.entries ? [e.entries] : []
  },
  spelllists(e) {
    // Zaubernamen ohne Quellenzusatz („fireball|xphb" → „fireball").
    e.spells = (Array.isArray(e.spells) ? e.spells : [])
      .map((x) => (typeof x === 'string' ? x : str(x?.name)).split('|')[0].trim()).filter(Boolean)
  },
  optionalfeatures(e) {
    // Fehlt featureType, meldet das die Prüfung (homebrewValidate).
    if (typeof e.featureType === 'string') e.featureType = [e.featureType]
  },
  handouts(e, where, warnings) {
    delete e.title
    if (e.body == null && typeof e.text === 'string') e.body = e.text
    delete e.text
    if (e.body != null && typeof e.body !== 'string') {
      e.body = Array.isArray(e.body) ? e.body.filter((x) => typeof x === 'string').join('\n\n') : ''
    }
    imageField(e, 'image', where, warnings)
    if (e.language != null) {
      const l = normLang(e.language)
      if (!l || l === 'common') delete e.language
      else if (LANGUAGE_IDS.includes(l)) e.language = l
      else { warnings.push(`${where}: language „${e.language}" unbekannt (${LANGUAGE_IDS.join(', ')}) — ignoriert.`); delete e.language }
    }
    if (e.notes != null && typeof e.notes !== 'string') delete e.notes
    if (e.category != null) {
      const c = typeof e.category === 'string' ? e.category.trim() : ''
      if (c) e.category = c
      else delete e.category
    }
    if (!str(e.body) && !e.image) warnings.push(`${where}: weder Text noch Bild.`)
  },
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
  // Spell-Listen-Verweise zeigen intern auf IDs — in der Datei stehen Namen.
  const listNames = new Map((byKind?.spelllists || [])
    .filter((l) => l?._localMeta?.id && l.name).map((l) => [String(l._localMeta.id), l.name]))
  for (const [root, kind] of Object.entries(FILE_KINDS)) {
    const list = (byKind?.[kind] || []).filter((e) => e?.name).map((e) => {
      const { _localMeta, _fileImage, ...rest } = e
      void _localMeta
      void _fileImage
      if (Array.isArray(rest.spellListIds)) {
        const names = rest.spellListIds.map((id) => listNames.get(String(id)) || id)
        delete rest.spellListIds
        if (names.length) rest.spellLists = names
      }
      if ((kind === 'handouts' || kind === 'items') && rest.imageUrl && !rest.image) {
        rest.image = rest.imageUrl
        delete rest.imageUrl
      }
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
