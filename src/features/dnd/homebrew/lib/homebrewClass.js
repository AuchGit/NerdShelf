// homebrewClass.js
//
// Umwandlung eines Homebrew-Klassen-Eintrags in die beiden Shapes, die der
// Rest der App von einer Klasse erwartet:
//
//   loadClassList(edition)          → Listen-Eintrag (Wizard-Klassenwahl,
//                                     Level-Up, Foundry-Export)
//   loadClassData(edition, classId) → volle Klassendaten (Hydration:
//                                     collectActiveClassFeatures, Subclass-
//                                     Features, Level-Tabellen)
//
// Gespeichertes Format (bewusst nah an 5etools, damit die Konvertierung
// trivial bleibt und ein Eintrag notfalls im JSON-Editor pflegbar ist):
//
//   {
//     name, source,
//     hd: { faces: 8 },
//     proficiency: ['con','int'],            // Saving Throws
//     spellcastingAbility: 'int' | null,
//     casterProgression: 'full'|'half'|'1/3'|'pact'|'artificer'|null,
//     subclassTitle: 'Pfad', subclassLevel: 3,
//     startingProficiencies: { armor, weapons, tools, skills },
//     classFeatures: [{ name, level, entries }],
//     subclasses: [{ name, shortName, entries, features: [{name, level, entries}] }],
//     entries: [...]
//   }
//
// Eigene SUBKLASSEN (Homebrew-Art 'subclasses') hängen an einer offiziellen
// oder eigenen Klasse:
//
//   { name, shortName, className, classSource?, source, entries,
//     features: [{ name, level, entries }],
//     spellcastingAbility?, casterProgression?, additionalSpells?, … }
//
// subclassToListEntry / subclassToClassData bringen sie in dieselben Shapes
// wie offizielle Subklassen; der dataLoader hängt sie an die passende Klasse.
//
// Alle Konverter sind rein — keine IO, damit sie testbar bleiben.

import { homebrewTagFields } from './homebrewTags'

const num = (v, dflt) => {
  const n = parseInt(v, 10)
  return Number.isFinite(n) ? n : dflt
}

// Felder offizieller Klassen-/Subklassen-Daten, die die Zauber-Logik liest.
// Nur durchreichen, wenn gesetzt — fehlend bleibt fehlend.
const SPELL_EXTRAS = ['cantripProgression', 'spellsKnownProgression', 'spellsKnownProgressionFixed',
  'spellcastingType', 'spellListClass', 'spellbook',
  'preparedSpells', 'preparedSpellsProgression', 'additionalSpells']
function extras(src) {
  const out = {}
  for (const k of SPELL_EXTRAS) if (src?.[k] != null) out[k] = src[k]
  return out
}

/** Flache Feature-Liste → { [level]: [{name, entries}] } */
function perLevel(features) {
  const map = {}
  for (const f of (features || [])) {
    if (!f?.name) continue
    const lvl = num(f.level, 1)
    if (!map[lvl]) map[lvl] = []
    if (!map[lvl].some(x => x.name === f.name)) {
      map[lvl].push({ name: f.name, entries: f.entries || [] })
    }
  }
  return map
}

/** Homebrew-Klasse → Eintrag im Format von loadClassList. */
export function homebrewClassToListEntry(hb) {
  if (!hb?.name) return null
  return {
    id: hb.name,
    name: hb.name,
    source: hb.source || 'HB',
    proficiency: hb.proficiency || [],
    hitDie: num(hb.hd?.faces, 8),
    spellcastingAbility: hb.spellcastingAbility || null,
    casterProgression: hb.casterProgression === '1/2' ? 'half' : (hb.casterProgression || null),
    subclassTitle: hb.subclassTitle || 'Subclass',
    subclassLevel: num(hb.subclassLevel, 3),
    entries: hb.entries || [],
    classFeatures: [],
    featuresPerLevel: perLevel(hb.classFeatures),
    subclasses: (hb.subclasses || []).filter(s => s?.name).map(s => ({
      name: s.name,
      source: hb.source || 'HB',
      shortName: s.shortName || s.name,
      entries: s.entries || [],
      featuresPerLevel: perLevel(s.features),
      spellcastingAbility: s.spellcastingAbility || null,
      casterProgression: s.casterProgression === '1/2' ? 'half' : (s.casterProgression || null),
      optionalfeatureProgression: s.optionalfeatureProgression || [],
      ...extras(s),
    })),
    startingProficiencies: hb.startingProficiencies || {},
    startingEquipment: hb.startingEquipment || {},
    optionalfeatureProgression: hb.optionalfeatureProgression || [],
    featProgression: hb.featProgression || [],
    classTableGroups: hb.classTableGroups || [],
    multiclassing: hb.multiclassing || null,
    ...extras(hb),
    ...homebrewTagFields(hb),
    _isHomebrew: true,
  }
}

/** Homebrew-Klasse → Shape von loadClassData (Hydration-Eingabe). */
export function homebrewClassToClassData(hb) {
  if (!hb?.name) return null
  const src = hb.source || 'HB'
  return {
    id: hb.name,
    name: hb.name,
    source: src,
    hd: hb.hd || { faces: 8 },
    proficiency: hb.proficiency || [],
    spellcastingAbility: hb.spellcastingAbility || null,
    casterProgression: hb.casterProgression === '1/2' ? 'half' : (hb.casterProgression || null),
    subclassTitle: hb.subclassTitle || 'Subclass',
    subclassLevel: num(hb.subclassLevel, 3),
    startingProficiencies: hb.startingProficiencies || {},
    startingEquipment: hb.startingEquipment || {},
    optionalfeatureProgression: hb.optionalfeatureProgression || [],
    featProgression: hb.featProgression || [],
    classTableGroups: hb.classTableGroups || [],
    entries: hb.entries || [],
    // collectActiveClassFeatures liest `features` (flach, mit level) und
    // `subclasses[].features`.
    features: (hb.classFeatures || []).filter(f => f?.name).map(f => ({
      name: f.name,
      level: num(f.level, 1),
      entries: f.entries || [],
      source: src,
      className: hb.name,
    })),
    subclasses: (hb.subclasses || []).filter(s => s?.name).map(s => ({
      id: s.name,
      name: s.name,
      source: src,
      shortName: s.shortName || s.name,
      entries: s.entries || [],
      spellcastingAbility: s.spellcastingAbility || null,
      casterProgression: s.casterProgression === '1/2' ? 'half' : (s.casterProgression || null),
      optionalfeatureProgression: s.optionalfeatureProgression || [],
      features: (s.features || []).filter(f => f?.name).map(f => ({
        name: f.name,
        level: num(f.level, 1),
        entries: f.entries || [],
        source: src,
        className: hb.name,
        subclassShortName: s.shortName || s.name,
      })),
      ...extras(s),
    })),
    ...(hb.multiclassing ? { multiclassing: hb.multiclassing } : {}),
    ...extras(hb),
    _isHomebrew: true,
  }
}

const lower = (v) => String(v ?? '').trim().toLowerCase()

/** Gehört die Homebrew-Subklasse zu dieser Klasse? (Name, Groß-/Kleinschreibung egal) */
export function subclassBelongsTo(sc, className) {
  return !!sc?.name && !!className && lower(sc.className) === lower(className)
}

/** Homebrew-Subklasse → Subklassen-Eintrag im Format von loadClassList. */
export function subclassToListEntry(sc) {
  if (!sc?.name) return null
  return {
    name: sc.name,
    source: sc.source || 'HB',
    shortName: sc.shortName || sc.name,
    entries: sc.entries || [],
    featuresPerLevel: perLevel(sc.features),
    spellcastingAbility: sc.spellcastingAbility || null,
    casterProgression: sc.casterProgression === '1/2' ? 'half' : (sc.casterProgression || null),
    optionalfeatureProgression: sc.optionalfeatureProgression || [],
    ...extras(sc),
    _isHomebrew: true,
  }
}

/** Homebrew-Subklasse → Subklassen-Eintrag im Format von loadClassData. */
export function subclassToClassData(sc, className) {
  if (!sc?.name) return null
  const src = sc.source || 'HB'
  const shortName = sc.shortName || sc.name
  return {
    id: sc.name,
    name: sc.name,
    source: src,
    shortName,
    entries: sc.entries || [],
    spellcastingAbility: sc.spellcastingAbility || null,
    casterProgression: sc.casterProgression === '1/2' ? 'half' : (sc.casterProgression || null),
    optionalfeatureProgression: sc.optionalfeatureProgression || [],
    features: (sc.features || []).filter(f => f?.name).map(f => ({
      name: f.name,
      level: num(f.level, 1),
      entries: f.entries || [],
      source: src,
      className,
      subclassShortName: shortName,
    })),
    ...extras(sc),
    _isHomebrew: true,
  }
}

/**
 * Homebrew-Subklassen an eine Liste vorhandener Subklassen anhängen.
 * Gleicher Name wie eine vorhandene → die vorhandene bleibt (kein Doppel).
 */
export function withHomebrewSubclasses(existing, homebrew, className, toEntry) {
  const out = [...(existing || [])]
  const names = new Set(out.map(s => lower(s?.name)))
  for (const sc of (homebrew || [])) {
    if (!subclassBelongsTo(sc, className) || names.has(lower(sc.name))) continue
    const e = toEntry(sc, className)
    if (!e) continue
    names.add(lower(sc.name))
    out.push(e)
  }
  return out
}

/** Leergerüst für einen neuen Eintrag. */
export function blankHomebrewClass(source = 'HB') {
  return {
    name: 'Neue Klasse',
    source,
    hd: { faces: 8 },
    proficiency: [],
    spellcastingAbility: null,
    casterProgression: null,
    subclassTitle: 'Subclass',
    subclassLevel: 3,
    startingProficiencies: { armor: [], weapons: [], tools: [], skills: [] },
    classFeatures: [],
    subclasses: [],
    entries: [],
  }
}

/** Leergerüst für eine neue Subklasse. */
export function blankHomebrewSubclass(source = 'HB') {
  return { name: 'Neue Subklasse', shortName: '', className: '', source, entries: [], features: [] }
}
