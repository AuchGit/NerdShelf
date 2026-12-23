// rulesText.js
//
// Eingefügter Regeltext (aus PDF, Website, D&D Beyond, Homebrewery …) →
// Felder eines Homebrew-Eintrags. Für den „Text einfügen"-Kasten in den
// Editoren: Zauber, Talente, optionale Features, Klassen-Features,
// Hintergründe, Völker, Subklassen, Klassen (Grundwerte + Features) und
// Spell-Listen. Items und Kreaturen erkennt statblockText.js.
//
// Englisch und Deutsch, 2014- und 2024-Schreibweise. Was nicht sicher
// erkannt wird, bleibt im Beschreibungstext stehen — nichts geht verloren.
//
// Rein, ohne Abhängigkeiten außer den gemeinsamen Hilfen.

import { abilityKey, skillKey, metersToFeet, ABILITIES } from './common'

const SCHOOLS = {
  abjuration: 'A', bannmagie: 'A', bannzauber: 'A',
  conjuration: 'C', beschwörung: 'C', beschwörungsmagie: 'C',
  divination: 'D', erkenntnismagie: 'D', erkenntnis: 'D', erkenntniszauber: 'D', wahrsagung: 'D',
  enchantment: 'E', verzauberung: 'E',
  evocation: 'V', hervorrufung: 'V', hervorrufungsmagie: 'V',
  illusion: 'I', illusionsmagie: 'I',
  necromancy: 'N', nekromantie: 'N',
  transmutation: 'T', verwandlung: 'T', verwandlungsmagie: 'T',
}
const FEAT_CATEGORIES = [
  [/^origin\b|^herkunft/i, 'O'], [/^general\b|^allgemein/i, 'G'], [/^fighting style\b|^kampfstil/i, 'FS'],
  [/^epic boon\b|^epische gabe/i, 'EB'], [/^dragonmark/i, 'D'],
]
const OPTFEATURE_TYPES = [
  [/eldritch invocation|schauerliche anrufung/i, 'EI'], [/pact boon|paktgabe/i, 'PB'], [/maneuver|manöver/i, 'MV:B'],
  [/metamagic|metamagie/i, 'MM'], [/artificer infusion|infusion/i, 'AI'], [/arcane shot|arkaner schuss/i, 'AS'],
  [/elemental discipline/i, 'ED'], [/\brune\b|rune/i, 'RN'],
  [/fighting style \(paladin\)/i, 'FS:P'], [/fighting style \(ranger\)/i, 'FS:R'], [/fighting style \(bard\)/i, 'FS:B'],
  [/fighting style|kampfstil/i, 'FS:F'],
]

// ── Hilfen ────────────────────────────────────────────────────────────
const clean = (text) => String(text || '').replace(/\r/g, '').replace(/[\u00ad\u200b]/g, '')
  .replace(/[“”„]/g, '"').replace(/[‘’]/g, "'").replace(/\t/g, ' ')

/** Zeilen (getrimmt) und Absätze (Leerzeile oder Satzende + neue Zeile). */
function lines(text) {
  return clean(text).split('\n').map(l => l.trim())
}

// Zeilen zu Absätzen: harte Umbrüche aus PDFs werden zusammengezogen, ein
// Absatz endet an einer Leerzeile oder wenn die Zeile mit einem Satzende
// schließt und die nächste mit „Name." oder einem Großbuchstaben beginnt.
function paragraphs(ls) {
  const out = []
  let cur = ''
  for (const l of ls) {
    if (!l) { if (cur) out.push(cur); cur = ''; continue }
    if (!cur) { cur = l; continue }
    const ends = /[.!?:)"]$/.test(cur)
    if (ends && (/^[A-ZÄÖÜ•\-–*]/.test(l) || namedLead(l))) { out.push(cur); cur = l } else cur += (cur.endsWith('-') ? '' : ' ') + l
  }
  if (cur) out.push(cur)
  return out.map(p => p.replace(/\s{2,}/g, ' ').trim()).filter(Boolean)
}

// „Name. Text" am Absatzanfang (Merkmal, Nutzen eines Talents …)
function namedLead(p) {
  const m = String(p).match(/^(?:\*\*)?([A-ZÄÖÜ][\w'’()\-–/]*(?:[ ][A-Za-zÄÖÜäöüß0-9'’()\-–/]+){0,6})\.(?:\*\*)?\s+(\S.*)$/)
  if (!m) return null
  if (m[1].split(' ').length > 7 || /\d+d\d+/.test(m[1])) return null
  return { name: m[1].trim(), text: m[2].trim() }
}

// Listen („• a", „- a") werden zu 5etools-Listen; „Name. Text" zu benannten Blöcken.
function toEntries(paras, { named = true } = {}) {
  const out = []
  for (const p of paras) {
    const bullet = p.match(/^[•\-–*]\s+(.*)$/)
    if (bullet) {
      const last = out[out.length - 1]
      if (last && typeof last === 'object' && last.type === 'list') last.items.push(bullet[1])
      else out.push({ type: 'list', items: [bullet[1]] })
      continue
    }
    const n = named ? namedLead(p) : null
    if (n) out.push({ type: 'entries', name: n.name, entries: [n.text] })
    else out.push(p)
  }
  return out
}

const ORD = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9 }
function levelFrom(text) {
  const t = String(text || '')
  let m = t.match(/(\d+)\s*(?:st|nd|rd|th)[-\s]level/i) || t.match(/\blevel\s*(\d+)/i)
    || t.match(/(\d+)\.\s*(?:grad|stufe)/i) || t.match(/\b(?:grad|stufe)\s*(\d+)/i)
  if (m) return parseInt(m[1], 10)
  m = t.match(/\b(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth)\b/i)
  return m ? ORD[m[1].toLowerCase()] : null
}

const feet = (n, unit) => (/^m|meter/i.test(unit || '') ? metersToFeet(n) : parseInt(n, 10))

// „Name: Wert" am Zeilenanfang (Casting Time: …, Voraussetzung: …)
function field(ls, re) {
  for (let i = 0; i < ls.length; i++) {
    const m = ls[i].match(re)
    if (m) return { value: m[m.length - 1].trim(), index: i }
  }
  return null
}

function splitNames(text) {
  return String(text || '').replace(/\(.*?\)/g, '').split(/,|\bor\b|\band\b|\boder\b|\bund\b|;/i)
    .map(s => s.trim()).filter(Boolean)
}

// Erste nichtleere Zeile = Name (ohne Markdown-Überschrift).
function takeName(ls) {
  const i = ls.findIndex(Boolean)
  if (i < 0) return { name: '', rest: [] }
  return { name: ls[i].replace(/^#+\s*/, '').replace(/\*\*/g, '').trim(), rest: ls.slice(i + 1) }
}

// ── Zauber ────────────────────────────────────────────────────────────
function parseTime(v) {
  const t = v.toLowerCase()
  const n = parseInt(t, 10) || 1
  const unit = /bonus/.test(t) ? 'bonus' : /reaction|reaktion/.test(t) ? 'reaction'
    : /minute/.test(t) ? 'minute' : /hour|stunde/.test(t) ? 'hour' : /action|aktion/.test(t) ? 'action' : 'action'
  const out = { number: n, unit }
  const cond = v.match(/,\s*(?:which you take|die du ausführst)\s+(.*)$/i)
  if (cond) out.condition = cond[1].replace(/\.$/, '')
  return { time: [out], ritual: /ritual/i.test(v) }
}

function parseRange(v) {
  const t = v.toLowerCase()
  const shape = t.match(/(\d+(?:[.,]\d+)?)[-\s]*(foot|feet|ft|meter|m)\b[-\s]*(radius|cone|line|cube|sphere|emanation|kegel|linie|würfel|kugel)/)
  if (/^self|^selbst/.test(t)) {
    if (shape) {
      const map = { kegel: 'cone', linie: 'line', würfel: 'cube', kugel: 'sphere', emanation: 'radius' }
      return { type: map[shape[3]] || shape[3], distance: { type: 'feet', amount: feet(shape[1], shape[2]) } }
    }
    return { type: 'point', distance: { type: 'self' } }
  }
  if (/^touch|^berührung/.test(t)) return { type: 'point', distance: { type: 'touch' } }
  if (/^sight|^sicht/.test(t)) return { type: 'point', distance: { type: 'sight' } }
  if (/^unlimited|^unbegrenzt/.test(t)) return { type: 'point', distance: { type: 'unlimited' } }
  if (/^special|^speziell/.test(t)) return { type: 'special' }
  const m = t.match(/(\d+(?:[.,]\d+)?)\s*(feet|foot|ft|meter|m|miles?|meilen?)/)
  if (m) {
    if (/mile|meile/.test(m[2])) return { type: 'point', distance: { type: 'miles', amount: parseInt(m[1], 10) } }
    return { type: 'point', distance: { type: 'feet', amount: feet(m[1], m[2]) } }
  }
  return { type: 'special' }
}

function parseComponents(v) {
  const out = {}
  const head = v.replace(/\(.*$/, '')
  if (/\bV\b/.test(head)) out.v = true
  if (/\b[SG]\b/.test(head)) out.s = true
  const m = v.match(/\bM\b\s*\((.*)\)\s*$/)
  if (m) out.m = m[1].trim()
  else if (/\bM\b/.test(head)) out.m = true
  return out
}

function parseDuration(v) {
  const t = v.toLowerCase()
  const conc = /concentration|konzentration/.test(t)
  if (/instant|unmittelbar|sofort/.test(t)) return [{ type: 'instant' }]
  if (/until dispelled|bis .*gebannt|permanent/.test(t)) return [{ type: 'permanent', ends: ['dispel'] }]
  if (/^special|^speziell/.test(t)) return [{ type: 'special' }]
  const m = t.match(/(\d+)\s*(round|runde|minute|hour|stunde|day|tag)/)
  if (m) {
    const unit = /round|runde/.test(m[2]) ? 'round' : /hour|stunde/.test(m[2]) ? 'hour' : /day|tag/.test(m[2]) ? 'day' : 'minute'
    return [{ type: 'timed', duration: { type: unit, amount: parseInt(m[1], 10), ...(/up to|bis zu/.test(t) ? { upTo: true } : {}) }, ...(conc ? { concentration: true } : {}) }]
  }
  return [{ type: 'special' }]
}

const HIGHER_RE = /^(?:\*\*)?(at higher levels|using a higher-level spell slot|cantrip upgrade|auf höheren graden|auf höheren stufen|zaubertrick-verbesserung|mit einem zauberplatz höheren grades)\.?(?:\*\*)?\s*(.*)$/i

export function parseSpellText(text) {
  const { name, rest } = takeName(lines(text))
  const entry = { name }
  const warnings = []
  // Kopfzeile: „3rd-level evocation", „Level 3 Evocation (Wizard)", „Zaubertrick der Bannmagie"
  const headIdx = rest.findIndex(l => l && (/cantrip|zaubertrick/i.test(l) || levelFrom(l) != null) && Object.keys(SCHOOLS).some(k => l.toLowerCase().includes(k)))
  if (headIdx >= 0) {
    const h = rest[headIdx]
    entry.level = /cantrip|zaubertrick/i.test(h) ? 0 : (levelFrom(h) ?? 1)
    const school = Object.keys(SCHOOLS).find(k => h.toLowerCase().includes(k))
    if (school) entry.school = SCHOOLS[school]
    if (/ritual/i.test(h)) entry.meta = { ritual: true }
    const cls = h.match(/\(([^)]+)\)/)
    if (cls) entry.classes = splitNames(cls[1])
  } else warnings.push('Grad und Schule nicht erkannt.')
  const used = new Set(headIdx >= 0 ? [headIdx] : [])
  const f = (re) => { const r = field(rest, re); if (r) used.add(r.index); return r?.value }
  const time = f(/^(casting time|zeitaufwand|zauberzeit)\s*:\s*(.*)$/i)
  if (time) { const t = parseTime(time); entry.time = t.time; if (t.ritual) entry.meta = { ...(entry.meta || {}), ritual: true } }
  const range = f(/^(range|reichweite)\s*:\s*(.*)$/i)
  if (range) entry.range = parseRange(range)
  const comps = f(/^(components|komponenten|bestandteile)\s*:\s*(.*)$/i)
  if (comps) entry.components = parseComponents(comps)
  const dur = f(/^(duration|wirkungsdauer|dauer)\s*:\s*(.*)$/i)
  if (dur) entry.duration = parseDuration(dur)
  const classes = f(/^(classes|klassen)\s*:\s*(.*)$/i)
  if (classes) entry.classes = splitNames(classes)
  const body = paragraphs(rest.filter((_, i) => !used.has(i)))
  const main = []
  let higher = null
  for (const p of body) {
    const h = p.match(HIGHER_RE)
    if (h) { higher = { type: 'entries', name: /cantrip|zaubertrick/i.test(h[1]) ? 'Cantrip Upgrade' : (/at higher/i.test(h[1]) ? 'At Higher Levels' : 'Using a Higher-Level Spell Slot'), entries: [h[2]] }; continue }
    if (higher) higher.entries.push(p)
    else main.push(p)
  }
  entry.entries = toEntries(main, { named: false })
  if (higher) entry.entriesHigherLevel = [higher]
  return { entry, warnings }
}

// ── Voraussetzungen ───────────────────────────────────────────────────
function parsePrerequisite(v) {
  const out = {}
  const lvl = String(v).match(/level\s*(\d+)\+?|(\d+)\s*(?:st|nd|rd|th)[-\s]level|stufe\s*(\d+)|(\d+)\.\s*stufe/i)
  if (lvl) out.level = parseInt(lvl[1] || lvl[2] || lvl[3] || lvl[4], 10)
  const abil = [...String(v).matchAll(/(strength|dexterity|constitution|intelligence|wisdom|charisma|stärke|geschicklichkeit|konstitution|intelligenz|weisheit|charisma)\s*(?:score\s*(?:of\s*)?)?(\d+)/gi)]
  if (abil.length) out.ability = [Object.fromEntries(abil.map(a => [abilityKey(a[1]), parseInt(a[2], 10)]).filter(([k]) => k))]
  const cls = String(v).match(/\b(barbarian|bard|cleric|druid|fighter|monk|paladin|ranger|rogue|sorcerer|warlock|wizard|artificer)\b/i)
  const rest = String(v).replace(/level\s*\d+\+?|\d+\s*(?:st|nd|rd|th)[-\s]level|stufe\s*\d+|\d+\.\s*stufe/gi, '')
    .replace(/(strength|dexterity|constitution|intelligence|wisdom|charisma|stärke|geschicklichkeit|konstitution|intelligenz|weisheit)\s*(?:score\s*(?:of\s*)?)?\d+\+?(?:\s*or higher)?/gi, '')
    .replace(/\b(or|oder|and|und)\b/gi, ' ').replace(/[,;+]/g, ' ').replace(/\s{2,}/g, ' ').trim()
  return { out, className: cls ? cls[1].charAt(0).toUpperCase() + cls[1].slice(1).toLowerCase() : null, rest }
}

// „Increase your Strength or Dexterity score by 1" → 5etools ability
function abilityIncrease(text) {
  const m = String(text).match(/increase (?:your |one )?(?:ability score of your choice|([a-z ,]+?)) (?:score )?by (\d)/i)
    || String(text).match(/(?:erhöhe|erhöht)\s+(?:deinen\s+)?(?:wert\s+(?:in\s+)?)?([a-zäöü ,]+?)\s+um\s+(\d)/i)
  if (!m) return null
  const amount = parseInt(m[2], 10) || 1
  if (!m[1]) return [{ choose: { from: [...ABILITIES], ...(amount !== 1 ? { amount } : {}) } }]
  const keys = splitNames(m[1]).map(abilityKey).filter(Boolean)
  if (!keys.length) return null
  if (keys.length === 1) return [{ [keys[0]]: amount }]
  return [{ choose: { from: keys, ...(amount !== 1 ? { amount } : {}) } }]
}

// ── Talente ───────────────────────────────────────────────────────────
export function parseFeatText(text) {
  const { name, rest } = takeName(lines(text))
  const entry = { name }
  const warnings = []
  const used = new Set()
  const catIdx = rest.findIndex(l => l && /feat\b|talent/i.test(l) && FEAT_CATEGORIES.some(([re]) => re.test(l)))
  if (catIdx >= 0) {
    used.add(catIdx)
    entry.category = FEAT_CATEGORIES.find(([re]) => re.test(rest[catIdx]))[1]
    const pre = rest[catIdx].match(/\((?:prerequisite|voraussetzung)s?\s*:\s*(.*)\)/i)
    if (pre) applyPrereq(entry, pre[1])
  }
  const pre = field(rest, /^(?:\*\*)?(prerequisites?|voraussetzungen?)\s*:?(?:\*\*)?\s*:?\s*(.*)$/i)
  if (pre) { used.add(pre.index); applyPrereq(entry, pre.value) }
  if (rest.some(l => /^repeatable\b|^wiederholbar/i.test(l))) {
    entry.repeatable = true
    rest.forEach((l, i) => { if (/^repeatable\b|^wiederholbar/i.test(l)) used.add(i) })
  }
  const paras = paragraphs(rest.filter((_, i) => !used.has(i)))
  const ab = paras.map(abilityIncrease).find(Boolean)
  if (ab) entry.ability = ab
  entry.entries = toEntries(paras)
  if (!entry.entries.length) warnings.push('Kein Regeltext erkannt.')
  return { entry, warnings }
}

function applyPrereq(entry, value) {
  const { out, rest } = parsePrerequisite(value)
  const block = { ...out }
  if (rest && rest.length > 2) block.other = rest
  if (Object.keys(block).length) entry.prerequisite = [block]
}

// ── Optionale Features ────────────────────────────────────────────────
export function parseOptionalFeatureText(text) {
  const { name, rest } = takeName(lines(text))
  const entry = { name, featureType: [] }
  const warnings = []
  const used = new Set()
  const typeIdx = rest.findIndex(l => l && l.length < 60 && OPTFEATURE_TYPES.some(([re]) => re.test(l)))
  if (typeIdx >= 0) { used.add(typeIdx); entry.featureType = [OPTFEATURE_TYPES.find(([re]) => re.test(rest[typeIdx]))[1]] }
  const pre = field(rest, /^(?:\*\*)?(prerequisites?|voraussetzungen?)\s*:?(?:\*\*)?\s*:?\s*(.*)$/i)
  if (pre) {
    used.add(pre.index)
    const { out, className, rest: other } = parsePrerequisite(pre.value)
    const block = {}
    if (out.level) block.level = className ? { level: out.level, class: { name: className } } : out.level
    if (other && other.length > 2 && !(className && other.toLowerCase() === className.toLowerCase())) block.otherSummary = { entry: other }
    if (Object.keys(block).length) entry.prerequisite = [block]
    if (!typeIdx && /warlock|hexenmeister/i.test(pre.value) && !entry.featureType.length) entry.featureType = ['EI']
  }
  if (!entry.featureType.length) warnings.push('Art (Invocation, Manöver …) nicht erkannt — bitte wählen.')
  entry.entries = toEntries(paragraphs(rest.filter((_, i) => !used.has(i))))
  return { entry, warnings }
}

// ── Klassen-Features ──────────────────────────────────────────────────
const CLASS_RE = /\b(barbarian|bard|cleric|druid|fighter|monk|paladin|ranger|rogue|sorcerer|warlock|wizard|artificer|barbar|barde|kleriker|druide|kämpfer|mönch|waldläufer|schurke|zauberer|hexenmeister|magier|magieschmied)\b/i
const CLASS_DE = { barbar: 'Barbarian', barde: 'Bard', kleriker: 'Cleric', druide: 'Druid', kämpfer: 'Fighter', mönch: 'Monk',
  waldläufer: 'Ranger', schurke: 'Rogue', zauberer: 'Sorcerer', hexenmeister: 'Warlock', magier: 'Wizard', magieschmied: 'Artificer' }
const className = (w) => { const l = String(w || '').toLowerCase(); return CLASS_DE[l] || (l ? l.charAt(0).toUpperCase() + l.slice(1) : '') }

export function parseFeatureText(text) {
  const { name, rest } = takeName(lines(text))
  const entry = { name, level: 1 }
  const used = new Set()
  const headIdx = rest.findIndex(l => l && l.length < 70 && levelFrom(l) != null && /feature|merkmal|klassenmerkmal/i.test(l))
  if (headIdx >= 0) {
    used.add(headIdx)
    entry.level = levelFrom(rest[headIdx])
    const c = rest[headIdx].match(CLASS_RE)
    if (c) entry.className = className(c[1])
  }
  const paras = paragraphs(rest.filter((_, i) => !used.has(i)))
  if (headIdx < 0) {
    const lv = paras[0]?.match(/(?:starting at|beginning at|when you reach|ab der)\s+(\d+)/i)
    if (lv) entry.level = parseInt(lv[1], 10)
  }
  entry.entries = toEntries(paras, { named: false })
  return { entry, warnings: [] }
}

// ── Hintergründe ──────────────────────────────────────────────────────
function profBlock(value, keyFn) {
  const v = String(value || '')
  const choose = v.match(/(?:choose|pick|wähle)\s+(\w+)\s+(?:from|of|aus)\s+(.*)$/i)
  const word = { one: 1, two: 2, three: 3, four: 4, eins: 1, zwei: 2, drei: 3, vier: 4 }
  if (choose) {
    const n = parseInt(choose[1], 10) || word[choose[1].toLowerCase()] || 1
    return [{ choose: { from: splitNames(choose[2]).map(keyFn).filter(Boolean), count: n } }]
  }
  const fixed = splitNames(v).map(keyFn).filter(Boolean)
  return fixed.length ? [Object.fromEntries(fixed.map(k => [k, true]))] : null
}

function languageBlock(value) {
  const v = String(value || '').toLowerCase()
  const n = v.match(/\b(one|two|three|eine|zwei|drei|\d+)\b[^,]*(?:of your choice|deiner wahl|beliebige)/)
  if (n) return [{ anyStandard: { one: 1, two: 2, three: 3, eine: 1, zwei: 2, drei: 3 }[n[1]] || parseInt(n[1], 10) || 1 }]
  const names = splitNames(value).map(s => s.toLowerCase().replace(/\s+/g, ' ')).filter(s => s && !/choice|wahl/.test(s))
  return names.length ? [Object.fromEntries(names.map(k => [k, true]))] : null
}

const toolKey = (s) => String(s || '').trim().toLowerCase().replace(/\.$/, '')

export function parseBackgroundText(text) {
  const { name, rest } = takeName(lines(text))
  const entry = { name }
  const used = new Set()
  const f = (re) => { const r = field(rest, re); if (r) used.add(r.index); return r?.value }
  const abil = f(/^(ability scores|attributswerte)\s*:\s*(.*)$/i)
  if (abil) {
    const from = splitNames(abil).map(abilityKey).filter(Boolean)
    if (from.length) entry.ability = [{ choose: { weighted: { from, weights: [2, 1] } } }, { choose: { weighted: { from, weights: [1, 1, 1] } } }]
  }
  const feat = f(/^(feat|talent)\s*:\s*(.*)$/i)
  if (feat) entry.feats = [{ [feat.replace(/\(.*?\)/g, '').trim().toLowerCase()]: true }]
  const skills = f(/^(skill proficienc(?:y|ies)|fertigkeiten|fertigkeitsübung(?:en)?)\s*:\s*(.*)$/i)
  if (skills) { const b = profBlock(skills, skillKey); if (b) entry.skillProficiencies = b }
  const tools = f(/^(tool proficienc(?:y|ies)|werkzeug(?:übung(?:en)?)?)\s*:\s*(.*)$/i)
  if (tools) { const b = profBlock(tools, toolKey); if (b) entry.toolProficiencies = b }
  const langs = f(/^(languages?|sprachen?)\s*:\s*(.*)$/i)
  if (langs) { const b = languageBlock(langs); if (b) entry.languageProficiencies = b }
  const equip = f(/^(equipment|ausrüstung)\s*:\s*(.*)$/i)
  const paras = paragraphs(rest.filter((_, i) => !used.has(i)))
  // „Feature: Name" + Text (2014) wird ein benannter Block.
  const out = []
  for (let i = 0; i < paras.length; i++) {
    const m = paras[i].match(/^(?:feature|merkmal)\s*:\s*(.*)$/i)
    if (m) { out.push({ type: 'entries', name: `Feature: ${m[1].trim()}`, entries: paras[i + 1] ? [paras[++i]] : [] }); continue }
    out.push(paras[i])
  }
  entry.entries = toEntries(out.filter(x => typeof x === 'string')).concat(out.filter(x => typeof x !== 'string'))
  if (equip) entry.entries.push({ type: 'entries', name: 'Equipment', entries: [equip] })
  return { entry, warnings: [] }
}

// ── Völker ────────────────────────────────────────────────────────────
export function parseRaceText(text) {
  const { name, rest } = takeName(lines(text))
  const entry = { name }
  const used = new Set()
  const f = (re) => { const r = field(rest, re); if (r) used.add(r.index); return r?.value }
  const size = f(/^(size|größe)\s*:\s*(.*)$/i)
  const speed = f(/^(speed|bewegungsrate|geschwindigkeit)\s*:\s*(.*)$/i)
  f(/^(creature type|kreaturentyp)\s*:\s*(.*)$/i)
  const paras = paragraphs(rest.filter((_, i) => !used.has(i)))
  const all = paras.join(' ')
  const sizeText = size || (paras.find(p => /^size\.|^größe\./i.test(p)) || '')
  const sizes = []
  if (/\bsmall\b|\bklein\b/i.test(sizeText)) sizes.push('S')
  if (/\bmedium\b|\bmittelgroß/i.test(sizeText)) sizes.push('M')
  if (/\blarge\b|\bgroß\b/i.test(sizeText) && !sizes.length) sizes.push('L')
  entry.size = sizes.length ? sizes : ['M']
  const sp = (speed || all).match(/(\d+)\s*(feet|foot|ft|meter|m)\b/i)
  entry.speed = { walk: sp ? feet(sp[1], sp[2]) : 30 }
  const fly = all.match(/flying speed (?:of |equal to )?(\d+)/i); if (fly) entry.speed.fly = parseInt(fly[1], 10)
  const swim = all.match(/swimming speed (?:of |equal to )?(\d+)/i); if (swim) entry.speed.swim = parseInt(swim[1], 10)
  const climb = all.match(/climbing speed (?:of |equal to )?(\d+)/i); if (climb) entry.speed.climb = parseInt(climb[1], 10)
  const dv = all.match(/darkvision\b.{0,140}?(\d+)\s*(feet|foot|ft|meter|m)\b/i) || all.match(/dunkelsicht\b.{0,140}?(\d+(?:[.,]\d+)?)\s*(meter|m|fuß)\b/i)
  if (dv) entry.darkvision = feet(dv[1], dv[2])
  const res = [...all.matchAll(/resistance to (\w+) damage|resistenz gegen (\w+)schaden/gi)].map(m => (m[1] || m[2]).toLowerCase())
  const deRes = { feuer: 'fire', kälte: 'cold', blitz: 'lightning', gift: 'poison', säure: 'acid', donner: 'thunder', nekrotischen: 'necrotic', strahlenden: 'radiant', psychischen: 'psychic' }
  if (res.length) entry.resist = [...new Set(res.map(r => deRes[r] || r))]
  const ab = all.match(/your (\w+) score increases by (\d)(?:,? and your (\w+) score increases by (\d))?/i)
  if (ab) {
    const o = {}
    if (abilityKey(ab[1])) o[abilityKey(ab[1])] = parseInt(ab[2], 10)
    if (ab[3] && abilityKey(ab[3])) o[abilityKey(ab[3])] = parseInt(ab[4], 10)
    if (Object.keys(o).length) entry.ability = [o]
  }
  const langP = paras.find(p => /^languages?\.|^sprachen\./i.test(p))
  if (langP) {
    const known = langP.match(/speak, read, and write ([^.]+)/i)
    if (known) entry.languageProficiencies = [Object.fromEntries(splitNames(known[1]).map(l => [l.toLowerCase(), true]))]
  }
  entry.entries = toEntries(paras.filter(p => !/^(size|speed|creature type|größe|bewegungsrate)\./i.test(p)))
  return { entry, warnings: [] }
}

// ── Subklassen und Klassen ────────────────────────────────────────────
// Feature-Überschriften: „Level 3: Chain Strike", „3rd-Level Feature: X",
// „Chain Strike (3rd level)", „Stufe 3: X"
const FEATURE_HEAD = [
  /^(?:level|stufe)\s*(\d+)\s*[:.–-]\s*(.+)$/i,
  /^(\d+)\s*(?:st|nd|rd|th)[-\s]level\s*(?:feature)?\s*[:.–-]\s*(.+)$/i,
  /^(.+?)\s*\((?:level\s*(\d+)|(\d+)\s*(?:st|nd|rd|th)[-\s]level|stufe\s*(\d+))\)$/i,
]
function featureHead(l) {
  if (!l || l.length > 80 || /[.!?]$/.test(l)) return null
  for (const re of FEATURE_HEAD) {
    const m = l.match(re)
    if (!m) continue
    if (re === FEATURE_HEAD[2]) return { name: m[1].trim(), level: parseInt(m[2] || m[3] || m[4], 10) }
    return { name: m[2].replace(/\*\*/g, '').trim(), level: parseInt(m[1], 10) }
  }
  return null
}

function splitFeatures(ls) {
  const intro = []
  const features = []
  let cur = null
  for (const l of ls) {
    const h = featureHead(l)
    if (h) { cur = { name: h.name, level: h.level, lines: [] }; features.push(cur); continue }
    if (cur) cur.lines.push(l)
    else intro.push(l)
  }
  return {
    intro,
    features: features.map(f => ({ name: f.name, level: f.level, entries: toEntries(paragraphs(f.lines)) })),
  }
}

export function parseSubclassText(text) {
  const { name, rest } = takeName(lines(text))
  const entry = { name }
  const warnings = []
  const used = new Set()
  const headIdx = rest.findIndex(l => l && l.length < 80 && /subclass|unterklasse|archetyp/i.test(l))
  const c = (headIdx >= 0 ? rest[headIdx] : name).match(CLASS_RE)
  if (headIdx >= 0) used.add(headIdx)
  if (c) entry.className = className(c[1])
  else warnings.push('Klasse nicht erkannt — bitte wählen.')
  const { intro, features } = splitFeatures(rest.filter((_, i) => !used.has(i)))
  entry.entries = toEntries(paragraphs(intro), { named: false })
  entry.features = features
  if (!features.length) warnings.push('Keine Features mit Stufe erkannt (erwartet z. B. „Level 3: Name").')
  return { entry, warnings }
}

export function parseClassText(text) {
  const { name, rest } = takeName(lines(text))
  const entry = { name }
  const used = new Set()
  const f = (re) => { const r = field(rest, re); if (r) used.add(r.index); return r?.value }
  const hd = f(/^(hit (?:point )?die|trefferwürfel)\s*:\s*(.*)$/i)
  const hdm = hd?.match(/d(\d+)/i) || hd?.match(/W(\d+)/)
  if (hdm) entry.hd = { faces: parseInt(hdm[1], 10) }
  const saves = f(/^(saving throw proficienc(?:y|ies)|saving throws|rettungswürfe)\s*:\s*(.*)$/i)
  if (saves) entry.proficiency = splitNames(saves).map(abilityKey).filter(Boolean)
  const armor = f(/^(armor (?:training|proficienc(?:y|ies))|rüstung(?:en)?)\s*:\s*(.*)$/i)
  const weapons = f(/^(weapon proficienc(?:y|ies)|waffen)\s*:\s*(.*)$/i)
  const skills = f(/^(skill proficienc(?:y|ies)|skills|fertigkeiten)\s*:\s*(.*)$/i)
  const sp = {}
  if (armor) sp.armor = splitNames(armor).map(a => a.toLowerCase().replace(/\s*armor$/, '').replace(/^shields?$/, 'shield')).filter(Boolean)
  if (weapons) sp.weapons = splitNames(weapons).map(w => w.toLowerCase().replace(/\s*weapons?$/, '')).filter(Boolean)
  if (skills) { const b = profBlock(skills, skillKey); if (b) sp.skills = b }
  if (Object.keys(sp).length) entry.startingProficiencies = { armor: [], weapons: [], tools: [], skills: [], ...sp }
  const { intro, features } = splitFeatures(rest.filter((_, i) => !used.has(i)))
  entry.entries = toEntries(paragraphs(intro), { named: false })
  entry.classFeatures = features
  return { entry, warnings: features.length ? [] : ['Keine Features mit Stufe erkannt (erwartet z. B. „Level 1: Name").'] }
}

// ── Spell-Listen ──────────────────────────────────────────────────────
export function parseSpellListText(text) {
  const ls = lines(text).filter(Boolean)
  let name = ''
  // Erste Zeile ohne Komma und ohne Grad-Überschrift = Listenname.
  if (ls[0] && !/,/.test(ls[0]) && ls.length > 1 && !/^(cantrips?|zaubertricks?|\d|level|grad)/i.test(ls[0])) name = ls.shift().replace(/^#+\s*/, '')
  const spells = []
  for (const l of ls) {
    if (/^(cantrips?|zaubertricks?|level \d|grad \d|\d+(?:st|nd|rd|th)[- ]level|\d+\.\s*grad)[^,]*:?$/i.test(l)) continue
    const body = l.replace(/^(cantrips?|zaubertricks?|level \d+|grad \d+|\d+(?:st|nd|rd|th)[- ]level|\d+\.\s*grad)\s*(?:\([^)]*\))?\s*:\s*/i, '')
    for (const s of body.split(/,|;|•/)) {
      const n = s.replace(/[*_]/g, '').replace(/\(.*?\)/g, '').trim()
      if (n && !spells.some(x => x.toLowerCase() === n.toLowerCase())) spells.push(n)
    }
  }
  return { entry: { ...(name ? { name } : {}), spells }, warnings: spells.length ? [] : ['Keine Zaubernamen erkannt.'] }
}

// ── Verteiler ─────────────────────────────────────────────────────────
const PARSERS = {
  spells: parseSpellText,
  feats: parseFeatText,
  optionalfeatures: parseOptionalFeatureText,
  features: parseFeatureText,
  backgrounds: parseBackgroundText,
  races: parseRaceText,
  subclasses: parseSubclassText,
  classes: parseClassText,
  spelllists: parseSpellListText,
}
export const RULES_TEXT_KINDS = Object.keys(PARSERS)

/** @returns {{ entry: object, warnings: string[] }} */
export function parseRulesText(kind, text) {
  const fn = PARSERS[kind]
  if (!fn) return { entry: {}, warnings: ['Für diese Art gibt es keine Text-Erkennung.'] }
  if (!String(text || '').trim()) return { entry: {}, warnings: ['Kein Text.'] }
  const res = fn(text)
  // Leere Felder nicht mitschicken — sie würden Vorhandenes überschreiben.
  const entry = Object.fromEntries(Object.entries(res.entry).filter(([, v]) => v != null && v !== '' && !(Array.isArray(v) && !v.length)))
  return { entry, warnings: res.warnings || [] }
}
