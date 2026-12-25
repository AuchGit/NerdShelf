// Ordnen von Homebrew: Abenteuer und Kategorie.
//
//   entry.abenteuer  Liste der Abenteuer, zu denen der Eintrag gehört
//                    (in Dateien auch ein einzelner Text), z. B. ["Der dreizehnte Schlag"]
//   entry.kategorie  frei benannte Kategorie, z. B. "Akt 1", "Bosse", "Taverne".
//                    Handouts haben dafür schon immer "category" — das bleibt ihr Feld.
//
// 5etools kennt beide Felder nicht und ignoriert sie.

export const MAX_ADVENTURES = 12
const MAX_NAME = 80
const MAX_CATEGORY = 60

const clean = (v, max) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')
const low = (v) => clean(v, MAX_NAME).toLowerCase()

/** Abenteuer-Angabe (Text oder Liste) → bereinigte Liste ohne Doppelte. */
export function normalizeAdventures(v) {
  const list = Array.isArray(v) ? v : (v == null ? [] : [v])
  const out = []
  for (const x of list) {
    const n = clean(x, MAX_NAME)
    if (n && !out.some((o) => o.toLowerCase() === n.toLowerCase())) out.push(n)
    if (out.length >= MAX_ADVENTURES) break
  }
  return out
}

export const adventuresOf = (entry) => normalizeAdventures(entry?.abenteuer)

/** Abenteuer hinzufügen (ohne Doppelte). */
export function mergeAdventures(v, ...names) {
  return normalizeAdventures([...normalizeAdventures(v), ...names])
}

export const normalizeCategory = (v) => clean(v, MAX_CATEGORY)

/** Kategorie eines Eintrags (Handouts: ihr Feld „category"). */
export function categoryOf(kind, entry) {
  if (!entry) return ''
  if (kind === 'handouts') return normalizeCategory(entry.category) || normalizeCategory(entry.kategorie)
  return normalizeCategory(entry.kategorie)
}

/** Feldname der Kategorie je Art. */
export const categoryField = (kind) => (kind === 'handouts' ? 'category' : 'kategorie')

/** Abenteuer und Kategorie in einen Eintrag schreiben (leere Felder fallen weg). */
export function withTags(kind, entry, { abenteuer, kategorie } = {}) {
  const out = { ...entry }
  if (abenteuer !== undefined) {
    const list = normalizeAdventures(abenteuer)
    if (list.length) out.abenteuer = list
    else delete out.abenteuer
  }
  if (kategorie !== undefined) {
    const field = categoryField(kind)
    const c = normalizeCategory(kategorie)
    if (c) out[field] = c
    else delete out[field]
    if (field !== 'kategorie') delete out.kategorie
  }
  return out
}

/** Alle vorkommenden Werte mit Anzahl, sortiert (für Filter und Vorschläge). */
export function tagCounts(list, pick) {
  const m = new Map()
  for (const e of list || []) {
    for (const v of pick(e)) {
      const k = v.toLowerCase()
      const cur = m.get(k)
      if (cur) cur.count++
      else m.set(k, { value: v, count: 1 })
    }
  }
  return [...m.values()].sort((a, b) => a.value.localeCompare(b.value, 'de'))
}

/** Passt der Eintrag zum Filter? '' = alle, NONE = ohne. */
export const NONE = '__ohne__'
export function matchesAdventure(entry, filter) {
  if (!filter) return true
  const list = adventuresOf(entry)
  if (filter === NONE) return list.length === 0
  return list.some((a) => a.toLowerCase() === low(filter))
}
export function matchesCategory(kind, entry, filter) {
  if (!filter) return true
  const c = categoryOf(kind, entry)
  if (filter === NONE) return !c
  return c.toLowerCase() === normalizeCategory(filter).toLowerCase()
}

/** Nur die Ordnen-Felder, für Listen, die Einträge in eine eigene Form bringen. */
export function homebrewTagFields(entry) {
  const out = {}
  const a = adventuresOf(entry)
  if (a.length) out.abenteuer = a
  const k = normalizeCategory(entry?.kategorie)
  if (k) out.kategorie = k
  return out
}
