// statblockText.js
//
// Statblock oder magisches Item als kopierter Text → 5etools-Eintrag, so wie
// offizielle Einträge aussehen (würfelbare Angriffe, strukturierte Zauber).
// Versteht den klassischen Aufbau (2014), den neuen (2024), D&D-Beyond- und
// PDF-Kopien (Zeilenumbrüche), Homebrewery-Markdown und deutsche Statblöcke.
// Mehrere Statblöcke hintereinander werden getrennt erkannt.
//
// Rein: keine Netzwerk-/Store-Zugriffe.
import {
  abilityKey, skillKey, sizeCode, creatureType, parseAlignment, damageType, crString,
  parseSpeed, metersToFeet, signed, appendLine, rarityOf, ABILITIES, CREATURE_TYPES,
} from './common'
import { tagCreature, tagEntries } from '../statblockTags'

const SIZE_SRC = '(?:Tiny|Small|Medium|Large|Huge|Gargantuan|Winzig\\w*|Klein\\w*|Mittelgro(?:ß|ss)\\w*|Gro(?:ß|ss)\\w*|Riesig\\w*|Gigantisch\\w*)'
const TYPE_LINE = new RegExp(`^(${SIZE_SRC})(?:\\s+(?:or|oder)\\s+\\S+)?\\s+([^,(]+?)\\s*(?:\\(([^)]*)\\))?\\s*(?:,\\s*(.+))?$`, 'i')

const HEAD = [
  ['ac', /^(?:armou?r class|ac|rüstungsklasse|rk)\b\s*:?\s*(\d+)\s*(.*)$/i],
  ['hp', /^(?:hit points|hp|trefferpunkte|tp)\b\s*:?\s*(\d+)\s*(?:\(([^)]*)\))?/i],
  ['speed', /^(?:speed|bewegungsrate|geschwindigkeit)\b\s*:?\s*(.+)$/i],
  ['save', /^(?:saving throws|saves|rettungswürfe)\b\s*:?\s*(.+)$/i],
  ['skill', /^(?:skills|fertigkeiten)\b\s*:?\s*(.+)$/i],
  ['vulnerable', /^(?:damage vulnerabilities|vulnerabilities|schadensanfälligkeiten|anfälligkeiten)\b\s*:?\s*(.+)$/i],
  ['resist', /^(?:damage resistances|resistances|schadensresistenzen|resistenzen)\b\s*:?\s*(.+)$/i],
  ['immune', /^(?:damage immunities|schadensimmunitäten)\b\s*:?\s*(.+)$/i],
  ['conditionImmune', /^(?:condition immunities|zustandsimmunitäten)\b\s*:?\s*(.+)$/i],
  ['immunities', /^(?:immunities|immunitäten)\b\s*:?\s*(.+)$/i],
  ['senses', /^(?:senses|sinne)\b\s*:?\s*(.+)$/i],
  ['languages', /^(?:languages|sprachen)\b\s*:?\s*(.+)$/i],
  ['cr', /^(?:challenge|cr|herausforderung(?:sgrad)?|hg)\b\s*:?\s*(\d+(?:\/\d+)?)/i],
  ['ignore', /^(?:proficiency bonus|übungsbonus|gear|ausrüstung|initiative)\b/i],
]
// Nur das Etikett in der Zeile (D&D Beyond kopiert Etikett und Wert getrennt).
const LABEL_ONLY = /^(?:armou?r class|hit points|speed|saving throws|skills|senses|languages|challenge|damage (?:vulnerabilities|resistances|immunities)|condition immunities|immunities|rüstungsklasse|trefferpunkte|bewegungsrate|rettungswürfe|fertigkeiten|sinne|sprachen|herausforderung(?:sgrad)?)$/i
const ABILITY_LABELS = /\b(?:STR|DEX|CON|INT|WIS|CHA|ST|GE|KO|IN|WE|CH|Str|Dex|Con|Int|Wis|Cha|Mod|MOD|Save|SAVE|RW)\b/g
// Zeile nur aus Attributs-Etiketten und Zahlen: STR DEX …, 8 (-1) 14 (+2), Str 8 -1 -1, Mod Save.
const isAbilityLine = (l) => l.trim() !== '' && l.replace(ABILITY_LABELS, '').replace(/[\d\s()+\-−–]/g, '') === ''

const SECTIONS = [
  [/^(traits|merkmale|eigenschaften)$/i, 'trait'],
  [/^(actions|aktionen)$/i, 'action'],
  [/^(bonus actions|bonusaktionen)$/i, 'bonus'],
  [/^(reactions|reaktionen)$/i, 'reaction'],
  [/^(legendary actions|legendäre aktionen)$/i, 'legendary'],
  [/^(mythic actions|mythische aktionen)$/i, 'mythic'],
  [/^(lair actions|hortaktionen|versteckaktionen)$/i, 'lair'],
]
const ENTRY_RE = /^([A-ZÄÖÜ0-9][^.!?]{0,70}?(?:\([^)]*\))?)\.\s+(\S.*)$/
const NAME_STOP = new Set(['the', 'it', 'its', 'this', 'if', 'when', 'while', 'a', 'an', 'each', 'as', 'on', 'in', 'at',
  'after', 'until', 'once', 'der', 'die', 'das', 'es', 'er', 'sie', 'wenn', 'falls', 'jede', 'jeder', 'jedes', 'ein',
  'eine', 'solange', 'nachdem', 'bis'])
function looksLikeName(name) {
  const bare = name.replace(/\([^)]*\)/g, '').trim()
  if (!bare || /[:,;]/.test(bare)) return false
  const words = bare.split(/\s+/)
  return words.length <= 7 && !NAME_STOP.has(words[0].toLowerCase())
}

const CONDITIONS_DE = {
  geblendet: 'blinded', bezaubert: 'charmed', taub: 'deafened', 'erschöpft': 'exhaustion', 'erschöpfung': 'exhaustion',
  'verängstigt': 'frightened', gepackt: 'grappled', 'kampfunfähig': 'incapacitated', unsichtbar: 'invisible',
  'gelähmt': 'paralyzed', versteinert: 'petrified', vergiftet: 'poisoned', liegend: 'prone', festgesetzt: 'restrained',
  'betäubt': 'stunned', bewusstlos: 'unconscious',
}
const CONDITIONS = ['blinded', 'charmed', 'deafened', 'exhaustion', 'frightened', 'grappled', 'incapacitated',
  'invisible', 'paralyzed', 'petrified', 'poisoned', 'prone', 'restrained', 'stunned', 'unconscious']
const conditionKey = (w) => {
  const s = String(w || '').trim().toLowerCase()
  return CONDITIONS.includes(s) ? s : (CONDITIONS_DE[s] || null)
}
const SENSES_DE = { dunkelsicht: 'darkvision', blindsicht: 'blindsight', 'erschütterungssinn': 'tremorsense', wahrsicht: 'truesight' }

// ── Vorbereitung ─────────────────────────────────────────────

// Markdown (Homebrewery), HTML-Reste, Tabellen-Striche entfernen.
function cleanLines(text) {
  const raw = String(text || '').replace(/\r/g, '').split('\n').map((l) => l
    .replace(/<[^>]+>/g, ' ')
    .replace(/^\s*(?:>\s*)+/, '')
    .replace(/^#+\s*/, '')
    .replace(/^[-•]\s+/, '')
    .replace(/\*\*\*|\*\*|__|\*/g, '')
    .replace(/::+/g, ' ')
    .replace(/\|/g, ' ')
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim())
    .filter((l) => l && !/^(?:[-_=]+|\{\{.*|\}\}|(?::?-{3,}:?\s*)+)$/.test(l))
  // Etikett allein in einer Zeile → mit der nächsten Zeile verbinden.
  const out = []
  for (let i = 0; i < raw.length; i++) {
    if (LABEL_ONLY.test(raw[i]) && raw[i + 1]) { out.push(`${raw[i]} ${raw[i + 1]}`); i++ } else out.push(raw[i])
  }
  return out
}

// Anfangszeilen der Statblöcke: Name, darunter Größe + Typ.
function findBlocks(lines) {
  const starts = []
  for (let i = 1; i < lines.length; i++) {
    const m = TYPE_LINE.exec(lines[i])
    if (!m) continue
    const t = creatureType(m[2].split(/\s+/)[0])
    if (!/swarm|schwarm/i.test(m[2]) && !CREATURE_TYPES.includes(t)) continue
    if (lines[i - 1].length > 60 || HEAD.some(([, re]) => re.test(lines[i - 1]))) continue
    const soon = lines.slice(i + 1, i + 7)
    if (!soon.some((l) => /^(?:armou?r class|ac|rüstungsklasse|rk|hit points|hp|trefferpunkte)\b/i.test(l))) continue
    starts.push(i - 1)
  }
  return starts.map((s, k) => lines.slice(s, starts[k + 1] ?? lines.length))
}

// ── Statblock ────────────────────────────────────────────────

const splitList = (s) => String(s || '').split(/\s*(?:,|;|\band\b|\bund\b)\s*/i).map((x) => x.trim()).filter(Boolean)

// Resistenzen usw.: reine Liste → Strings, mit Bedingung → 5etools-Objekt.
function parseDamageList(text, key) {
  const out = []
  for (const group of String(text).split(';')) {
    const types = []
    let rest = group
    for (const w of group.match(/[A-Za-zÄÖÜäöüß]+/g) || []) {
      const t = damageType(w)
      if (t && !types.includes(t)) { types.push(t); rest = rest.replace(w, '') }
    }
    rest = rest.replace(/\b(and|und|or|oder)\b/gi, '').replace(/[,\s]+/g, ' ').trim()
    if (!types.length) { if (rest) out.push({ special: group.trim() }); continue }
    if (!rest) out.push(...types)
    else out.push({ [key]: types, note: rest, cond: true })
  }
  return out
}

function parseSenses(text, m) {
  const senses = []
  for (const part of String(text).split(/[,;]/).map((x) => x.trim()).filter(Boolean)) {
    const pp = /passive\s+(?:perception|wahrnehmung)\s+(\d+)/i.exec(part)
    if (pp) { m.passive = Number(pp[1]); continue }
    const s = /^([A-Za-zÄÖÜäöüß]+)\s+(\d+(?:[.,]\d+)?)\s*(ft|fuß|m)\b\.?\s*(.*)$/i.exec(part)
    if (s) {
      const name = SENSES_DE[s[1].toLowerCase()] || s[1].toLowerCase()
      const ft = /^m$/i.test(s[3]) ? metersToFeet(s[2]) : Number(s[2])
      senses.push(`${name} ${ft} ft.${s[4] ? ` ${s[4]}` : ''}`)
    } else senses.push(part)
  }
  if (senses.length) m.senses = senses
}

function parseAbilities(text, m, warnings, label) {
  const t = text.replace(/[−–]/g, '-')
  const labels = { str: 'STR|Str|ST', dex: 'DEX|Dex|GE', con: 'CON|Con|KO', int: 'INT|Int|IN', wis: 'WIS|Wis|WE', cha: 'CHA|Cha|CH' }
  // 2024: „Str 8 -1 -1" (Wert, Modifikator, Rettungswurf)
  const modern = ABILITIES.map((k) => new RegExp(`\\b(?:${labels[k]})\\s+(\\d{1,2})\\s+([+-]?\\d+)\\s+([+-]?\\d+)`).exec(t))
  if (modern.every(Boolean)) {
    ABILITIES.forEach((k, i) => {
      const [, score, mod, save] = modern[i]
      m[k] = Number(score)
      if (Number(save) !== Number(mod)) (m.save ||= {})[k] = signed(Number(save))
    })
    return
  }
  const classic = [...t.matchAll(/(\d{1,2})\s*\(\s*([+-]?\d+)\s*\)/g)].slice(0, 6)
  if (classic.length === 6) { ABILITIES.forEach((k, i) => { m[k] = Number(classic[i][1]) }); return }
  const plain = ABILITIES.map((k) => new RegExp(`\\b(?:${labels[k]})\\s+(\\d{1,2})\\b`).exec(t))
  if (plain.every(Boolean)) { ABILITIES.forEach((k, i) => { m[k] = Number(plain[i][1]) }); return }
  warnings.push(`${label}: Attributswerte nicht erkannt — bitte im Editor eintragen.`)
}

function applyHead(key, mm, m) {
  switch (key) {
    case 'ac': {
      const rest = mm[2].trim()
      const from = /^\(([^)]*)\)/.exec(rest)?.[1]
      m.ac = [from ? { ac: Number(mm[1]), from: from.split(/\s*,\s*/).map((x) => x.toLowerCase()) } : Number(mm[1])]
      break
    }
    case 'hp':
      m.hp = { average: Number(mm[1]), ...(mm[2] ? { formula: mm[2].replace(/(\d)W(\d)/g, '$1d$2').replace(/[−–]/g, '-').trim() } : null) }
      break
    case 'speed': m.speed = parseSpeed(mm[1]); break
    case 'save':
      for (const p of splitList(mm[1])) {
        const s = /^([A-Za-zÄÖÜäöüß]+)\s*([+\-−–]\s*\d+)/.exec(p)
        const k = s && abilityKey(s[1])
        if (k) (m.save ||= {})[k] = s[2].replace(/[−–]/, '-').replace(/\s+/g, '')
      }
      break
    case 'skill':
      for (const p of String(mm[1]).split(/[,;]/)) {
        const s = /^(.+?)\s*([+\-−–]\s*\d+)\s*$/.exec(p.trim())
        if (s) (m.skill ||= {})[skillKey(s[1])] = s[2].replace(/[−–]/, '-').replace(/\s+/g, '')
      }
      break
    case 'vulnerable': case 'resist': case 'immune':
      m[key] = [...(m[key] || []), ...parseDamageList(mm[1], key)]
      break
    case 'conditionImmune':
      m.conditionImmune = [...(m.conditionImmune || []), ...splitList(mm[1]).map((w) => conditionKey(w) || w.toLowerCase())]
      break
    case 'immunities': { // 2024: „Poison; Poisoned"
      for (const group of String(mm[1]).split(';')) {
        const words = splitList(group)
        const conds = words.map(conditionKey).filter(Boolean)
        if (conds.length === words.length && conds.length) m.conditionImmune = [...(m.conditionImmune || []), ...conds]
        else m.immune = [...(m.immune || []), ...parseDamageList(group, 'immune')]
      }
      break
    }
    case 'senses': parseSenses(mm[1], m); break
    case 'languages':
      if (!/^[—–-]+$|^none$|^keine$/i.test(mm[1].trim())) m.languages = String(mm[1]).split(/\s*[,;]\s*/).filter(Boolean)
      break
    case 'cr': m.cr = crString(mm[1]); break
    default: break
  }
}

// „Spellcasting"-Merkmal → strukturierter 5etools-Zauberblock (Zauber anklickbar).
const SPELL_LINE = /^(?:(cantrips|zaubertricks)|(\d+)(?:st|nd|rd|th)?[-. ]\s*(?:level|grad)|(at will|beliebig oft)|(\d+)\s*(?:\/\s*day|-?mal (?:täglich|pro tag)|x\s*(?:täglich|pro tag))(\s*each|\s*\(?jeweils\)?)?)\s*(?:\(([^)]*)\))?\s*:\s*(.+)$/i
function toSpellcasting(trait, section) {
  if (!/spellcasting|zauberwirken/i.test(trait.name)) return null
  const all = trait.paras.join(' ')
  const pieces = all.split(/\s*(?<!\()(?=\b(?:Cantrips|Zaubertricks|\d+(?:st|nd|rd|th)[- ]level|\d+\.\s*Grad|At will|Beliebig oft|\d\s*\/\s*Day|\d-?mal täglich)\b[^:]{0,40}:)/i)
  const header = []
  const sc = { name: trait.name, type: 'spellcasting', headerEntries: header }
  let found = false
  for (const p of pieces) {
    const s = SPELL_LINE.exec(p.trim())
    if (!s) { header.push(p.trim()); continue }
    found = true
    const names = s[7].replace(/[.;,]\s*$/, '').split(/\s*,\s*/).map((x) => x.replace(/\*/g, '').trim()).filter(Boolean)
      .map((x) => `{@spell ${x.replace(/\s*\(.*\)$/, '').toLowerCase()}}${/\(.*\)$/.test(x) ? ` ${x.match(/\(.*\)$/)[0]}` : ''}`)
    if (s[1] || s[2]) {
      const lvl = s[1] ? 0 : Number(s[2])
      const slots = /(\d+)\s*(?:slots?|plätze?|zauberplätze?)/i.exec(s[6] || '')
      ;(sc.spells ||= {})[lvl] = { ...(slots ? { slots: Number(slots[1]) } : null), spells: names }
    } else if (s[3]) sc.will = [...(sc.will || []), ...names]
    else (sc.daily ||= {})[`${s[4]}${s[5] ? 'e' : ''}`] = names
  }
  if (!found) return null
  const ab = /spellcasting ability is (\w+)|using (\w+) as the spellcasting ability|zauberattribut ist (\w+)/i.exec(all)
  const key = ab && abilityKey(ab[1] || ab[2] || ab[3])
  if (key) sc.ability = key
  if (section === 'action') sc.displayAs = 'action'
  if (!header.length) delete sc.headerEntries
  return sc
}

function parseCreature(block, warnings) {
  const m = { name: block[0].replace(/[.:]$/, '').trim() }
  const label = `„${m.name}"`
  const tl = TYPE_LINE.exec(block[1])
  m.size = [sizeCode(tl[1]) || 'M']
  const swarm = /^(?:swarm|schwarm)\s+(?:of|aus)\s+(\S+)\s+(.+)$/i.exec(tl[2])
  if (swarm) m.type = { type: creatureType(swarm[2].split(/\s+/)[0]), swarmSize: sizeCode(swarm[1]) || 'T' }
  else {
    const type = creatureType(tl[2].split(/\s+/)[0])
    const tags = (tl[3] || '').split(/\s*,\s*/).map((x) => x.trim().toLowerCase()).filter(Boolean)
    m.type = tags.length ? { type, tags } : type
  }
  const al = parseAlignment(tl[4])
  if (al) m.alignment = al

  let i = 2
  const abilityText = []
  for (; i < block.length; i++) {
    const line = block[i]
    const hit = HEAD.find(([, re]) => re.test(line))
    if (hit) { applyHead(hit[0], hit[1].exec(line), m); continue }
    if (isAbilityLine(line)) { abilityText.push(line); continue }
    break
  }
  parseAbilities(abilityText.join(' '), m, warnings, label)

  const lists = {}
  const headers = { legendary: [], lair: [], mythic: [] }
  let section = 'trait'
  let cur = null
  const intro = []
  for (; i < block.length; i++) {
    const line = block[i]
    const sec = SECTIONS.find(([re]) => re.test(line.replace(/[:.]$/, '').trim()))
    if (sec) { section = sec[1]; cur = null; continue }
    const e = ENTRY_RE.exec(line)
    if (e && looksLikeName(e[1])) {
      cur = { name: e[1].trim(), paras: [e[2].trim()], section }
      ;(lists[section] ||= []).push(cur)
      continue
    }
    if (cur) appendLine(cur.paras, line)
    else if (headers[section]) appendLine(headers[section], line)
    else appendLine(intro, line)
  }

  const spellcasting = []
  for (const [key, items] of Object.entries(lists)) {
    const kept = []
    for (const it of items) {
      const sc = toSpellcasting(it, key)
      if (sc) spellcasting.push(sc)
      else kept.push({ name: it.name, entries: it.paras })
    }
    if (kept.length) m[key] = kept
  }
  if (spellcasting.length) m.spellcasting = spellcasting
  if (headers.legendary.length) {
    m.legendaryHeader = headers.legendary
    const n = /(\d+)\s+legendary actions|legendary action uses:?\s*(\d+)|(\d+)\s+legendäre aktionen/i.exec(headers.legendary.join(' '))
    if (n) m.legendaryActions = Number(n[1] || n[2] || n[3])
  }
  if (headers.lair.length && m.lair) m.lair.unshift({ name: 'Lair Actions', entries: headers.lair })
  if (intro.length) m.entries = intro

  if (!m.ac) warnings.push(`${label}: AC nicht erkannt.`)
  if (!m.hp) warnings.push(`${label}: HP nicht erkannt.`)
  if (!m.cr) warnings.push(`${label}: CR nicht erkannt.`)
  if (!m.speed) m.speed = { walk: 30 }
  return tagCreature(m)
}

// ── Item ─────────────────────────────────────────────────────

const ITEM_LINE = /^(wondrous item|weapon|armou?r|potion|ring|rod|scroll|staff|wand|shield|wundersamer gegenstand|waffe|rüstung|trank|zepter|schriftrolle|stab|zauberstab|schild)\b\s*(?:\(([^)]*)\))?\s*,?\s*(.*)$/i
const ITEM_TYPES = [
  [/^(wondrous|wundersam)/i, 'W'], [/^(weapon|waffe)/i, 'M'], [/^(armou?r|rüstung)/i, 'MA'], [/^(potion|trank)/i, 'P'],
  [/^ring/i, 'RG'], [/^(rod|zepter)/i, 'RD'], [/^(scroll|schriftrolle)/i, 'SC'], [/^(staff|stab)$/i, 'ST'],
  [/^(wand|zauberstab)/i, 'WD'], [/^(shield|schild)/i, 'S'],
]
const RANGED = /bow|crossbow|sling|dart|blowgun|net|bogen|armbrust|schleuder|wurfpfeil|blasrohr/i
const ARMOR_WEIGHT = [
  [/^(padded|leather|studded|gepolstert|leder|beschlagen)/i, 'LA'],
  [/^(hide|chain shirt|scale|breastplate|half plate|fell|kettenhemd|schuppen|brustplatte|halbplatte)/i, 'MA'],
  [/^(ring mail|chain mail|splint|plate|ringpanzer|kettenpanzer|schienenpanzer|plattenpanzer)/i, 'HA'],
]

function parseItem(block, warnings) {
  const name = block[0].replace(/[.:]$/, '').trim()
  const it = { name, rarity: 'none' }
  const tl = ITEM_LINE.exec(block[1] || '')
  let textStart = 1
  if (tl) {
    textStart = 2
    const kind = tl[1].toLowerCase()
    const sub = (tl[2] || '').trim()
    it.type = ITEM_TYPES.find(([re]) => re.test(kind))?.[1] || 'G'
    if (it.type === 'W') it.wondrous = true
    if (it.type === 'M' && RANGED.test(sub)) it.type = 'R'
    if (it.type === 'MA') it.type = /^(shield|schild)/i.test(sub) ? 'S' : (ARMOR_WEIGHT.find(([re]) => re.test(sub))?.[1] || 'MA')
    if (sub && !/\bany\b|beliebig|jede/i.test(sub) && (/^(weapon|waffe|armou?r|rüstung)/i.test(kind))) it._base = sub
    it.rarity = rarityOf(tl[3])
    const att = /\((requires attunement|erfordert einstimmung)([^)]*)\)/i.exec(tl[3])
    if (att) it.reqAttune = att[2].trim() ? att[2].trim().replace(/^durch\s+/i, 'by ') : true
  } else {
    it.type = 'G'
    warnings.push(`„${name}": Item-Art und Seltenheit nicht erkannt (zweite Zeile wie „Wondrous item, rare").`)
  }
  const paras = []
  for (const line of block.slice(textStart)) appendLine(paras, line)
  if (paras.length) it.entries = tagEntries(paras, { attacks: false })
  const text = paras.join(' ')
  const wb = /\+(\d)\s+bonus to attack and damage rolls|\+(\d)\s+Bonus auf Angriffs- und Schadenswürfe/i.exec(text) || (/^(M|R)$/.test(it.type) && /^\+(\d)\s/.exec(name))
  if (wb) it.bonusWeapon = `+${wb[1] || wb[2]}`
  const ab = /\+(\d)\s+bonus to (?:your )?AC|\+(\d)\s+Bonus auf (?:die |deine )?RK/i.exec(text) || (/^(LA|MA|HA|S)$/.test(it.type) && /^\+(\d)\s/.exec(name))
  if (ab) it.bonusAc = `+${ab[1] || ab[2]}`
  return it
}

// ── Einstieg ─────────────────────────────────────────────────

/** Sieht der Text nach Statblock oder Item aus? */
export function looksLikeStatblockText(text) {
  const lines = cleanLines(text)
  return lines.length >= 2 && (findBlocks(lines).length > 0 || ITEM_LINE.test(lines[1]))
}

/**
 * @returns {{ entries: [{kind, entry}], warnings: string[] }}
 */
export function parseStatblockText(text) {
  const warnings = []
  const lines = cleanLines(text)
  if (!lines.length) return { entries: [], warnings: ['Kein Text.'] }
  const blocks = findBlocks(lines)
  if (blocks.length) {
    const before = lines.slice(0, lines.indexOf(blocks[0][0]))
    if (before.length > 2) warnings.push(`Text vor dem ersten Statblock ignoriert: „${before[0].slice(0, 40)}…"`)
    return { entries: blocks.map((b) => ({ kind: 'creatures', entry: parseCreature(b, warnings) })), warnings }
  }
  if (lines.length < 2) return { entries: [], warnings: ['Kein Statblock erkannt: erwartet Name, darunter Größe und Typ (z. B. „Medium humanoid, neutral evil"), dann AC und HP — oder ein Item mit „Wondrous item, rare" in der zweiten Zeile.'] }
  return { entries: [{ kind: 'items', entry: parseItem(lines, warnings) }], warnings }
}
