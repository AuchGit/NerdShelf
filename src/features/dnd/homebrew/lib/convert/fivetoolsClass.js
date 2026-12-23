// fivetoolsClass.js
//
// 5etools verteilt Klassen auf vier Listen: class, subclass, classFeature und
// subclassFeature. Klasse und Subklasse nennen ihre Features nur per Verweis
//   "Name|Klasse|KlassenQuelle|Stufe|Quelle"                       (Klasse)
//   "Name|Klasse|KlassenQuelle|SubKurzname|SubQuelle|Stufe|Quelle" (Subklasse)
// NerdShelf speichert Features direkt an Klasse bzw. Subklasse (siehe
// homebrewClass.js). Hier werden die Verweise aufgelöst.
//
// NerdShelf-Einträge (Features schon als Objekte mit Text) bleiben, wie sie
// sind. Rein: keine IO.

const lower = (v) => String(v ?? '').trim().toLowerCase()
const num = (v) => { const n = parseInt(v, 10); return Number.isFinite(n) ? n : null }

// Verweis-Einträge im Text (refSubclassFeature …) zeigen auf Features, die wir
// ohnehin als eigene Features übernehmen — im Text weglassen.
const REF_TYPES = new Set(['refClassFeature', 'refSubclassFeature'])
function stripRefs(entries) {
  if (!Array.isArray(entries)) return []
  return entries
    .filter((e) => !(e && typeof e === 'object' && REF_TYPES.has(e.type)))
    .map((e) => (e && typeof e === 'object' && Array.isArray(e.entries) ? { ...e, entries: stripRefs(e.entries) } : e))
}

/** "Name|Klasse|…|Stufe" bzw. { classFeature: "…" } → { name, level } */
function parseClassRef(ref) {
  const raw = typeof ref === 'string' ? ref : ref?.classFeature
  if (typeof raw !== 'string') return null
  const p = raw.split('|')
  return { name: p[0]?.trim(), className: p[1]?.trim(), level: num(p[3]), gainSubclass: !!ref?.gainSubclassFeature }
}
function parseSubRef(ref) {
  const raw = typeof ref === 'string' ? ref : ref?.subclassFeature
  if (typeof raw !== 'string') return null
  const p = raw.split('|')
  return { name: p[0]?.trim(), className: p[1]?.trim(), shortName: p[3]?.trim(), level: num(p[5]) }
}

/** Ist die Klasse im 5etools-Aufbau (Features als Verweise)? */
export const isFivetoolsClass = (c) => Array.isArray(c?.classFeatures)
  && c.classFeatures.some((f) => typeof f === 'string' || (f && typeof f === 'object' && typeof f.classFeature === 'string'))
export const isFivetoolsSubclass = (s) => Array.isArray(s?.subclassFeatures) && !Array.isArray(s?.features)

/**
 * Listen einer Datei auflösen.
 * @returns {{ classes: [], subclasses: [], features: [], warnings: string[] }}
 *   features = Klassen-Features, die zu keiner Klasse der Datei gehören
 *   (eigene Features für offizielle Klassen).
 */
export function resolveClassLists(data) {
  const warnings = []
  const classFeatures = Array.isArray(data?.classFeature) ? data.classFeature.filter((f) => f?.name) : []
  const subFeatures = Array.isArray(data?.subclassFeature) ? data.subclassFeature.filter((f) => f?.name) : []
  const usedCf = new Set()
  const usedSf = new Set()

  const findCf = (r) => classFeatures.findIndex((f) => lower(f.name) === lower(r.name)
    && lower(f.className) === lower(r.className) && (r.level == null || num(f.level) === r.level))

  const classes = (Array.isArray(data?.class) ? data.class : []).filter((c) => c && typeof c === 'object').map((c) => {
    if (!isFivetoolsClass(c)) return { ...c }
    const feats = []
    let subclassLevel = num(c.subclassLevel)
    for (const ref of c.classFeatures) {
      const r = parseClassRef(ref)
      if (!r?.name) continue
      if (r.gainSubclass && subclassLevel == null && r.level) subclassLevel = r.level
      const i = findCf({ ...r, className: r.className || c.name })
      if (i < 0) { warnings.push(`Klasse „${c.name}": Feature „${r.name}" (Stufe ${r.level ?? '?'}) steht nicht in der Datei — ohne Text übernommen.`); feats.push({ name: r.name, level: r.level || 1, entries: [] }); continue }
      usedCf.add(i)
      const f = classFeatures[i]
      feats.push({ name: f.name, level: num(f.level) || r.level || 1, entries: stripRefs(f.entries) })
    }
    const out = { ...c, classFeatures: feats }
    if (subclassLevel != null) out.subclassLevel = subclassLevel
    return out
  })

  // Übrige Klassen-Features, die zu einer Klasse der Datei gehören (ohne Verweis), anhängen.
  classFeatures.forEach((f, i) => {
    if (usedCf.has(i)) return
    const cls = classes.find((c) => lower(c.name) === lower(f.className))
    if (!cls) return
    usedCf.add(i)
    cls.classFeatures = [...(cls.classFeatures || []), { name: f.name, level: num(f.level) || 1, entries: stripRefs(f.entries) }]
  })

  const subclasses = (Array.isArray(data?.subclass) ? data.subclass : []).filter((s) => s && typeof s === 'object' && s.name).map((s) => {
    if (Array.isArray(s.features)) return s
    const shortName = s.shortName || s.name
    const mine = []
    subFeatures.forEach((f, i) => {
      if (lower(f.className) !== lower(s.className) || lower(f.subclassShortName) !== lower(shortName)) return
      usedSf.add(i)
      if (mine.some((x) => lower(x.name) === lower(f.name) && x.level === (num(f.level) || 1))) return
      mine.push({ name: f.name, level: num(f.level) || 1, entries: stripRefs(f.entries) })
    })
    // Verweise auf Features, die nicht in der Datei stehen, melden.
    for (const ref of (s.subclassFeatures || [])) {
      const r = parseSubRef(ref)
      if (r?.name && !mine.some((x) => lower(x.name) === lower(r.name))) {
        warnings.push(`Subklasse „${s.name}": Feature „${r.name}" steht nicht in der Datei — übersprungen.`)
      }
    }
    mine.sort((a, b) => a.level - b.level)
    const { subclassFeatures, ...rest } = s
    void subclassFeatures
    return { ...rest, shortName, features: mine }
  })

  const leftoverSf = subFeatures.filter((_, i) => !usedSf.has(i))
  if (leftoverSf.length) {
    warnings.push(`${leftoverSf.length} Subklassen-Feature(s) ohne passende Subklasse in der Datei — übersprungen (${leftoverSf.slice(0, 3).map((f) => f.name).join(', ')}${leftoverSf.length > 3 ? ' …' : ''}).`)
  }

  // Klassen-Features ohne Klasse in der Datei = eigene Features für offizielle Klassen.
  const features = []
  classFeatures.forEach((f, i) => {
    if (usedCf.has(i)) return
    if (f.isClassFeatureVariant) { warnings.push(`Feature „${f.name}" ist eine optionale Variante einer offiziellen Klasse — übersprungen.`); return }
    const { className, classSource, level, ...rest } = f
    void classSource
    features.push({ ...rest, ...(className ? { className } : {}), level: num(level) || 1, entries: stripRefs(f.entries) })
  })

  return { classes, subclasses, features, warnings }
}
