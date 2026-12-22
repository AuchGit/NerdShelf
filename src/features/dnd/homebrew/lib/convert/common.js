// Gemeinsame Bausteine der Homebrew-Konverter (Statblock-Text, Foundry VTT).
// Rein: keine Netzwerk-/Store-Zugriffe.

export const ABILITIES = ['str', 'dex', 'con', 'int', 'wis', 'cha']
export const ABILITY_NAMES = { str: 'Strength', dex: 'Dexterity', con: 'Constitution', int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma' }
// Englische und deutsche Schreibweisen → Kürzel.
const ABILITY_WORDS = {
  str: 'str', strength: 'str', st: 'str', 'stärke': 'str',
  dex: 'dex', dexterity: 'dex', ge: 'dex', geschicklichkeit: 'dex',
  con: 'con', constitution: 'con', ko: 'con', konstitution: 'con',
  int: 'int', intelligence: 'int', in: 'int', intelligenz: 'int',
  wis: 'wis', wisdom: 'wis', we: 'wis', weisheit: 'wis',
  cha: 'cha', charisma: 'cha', ch: 'cha',
}
export const abilityKey = (w) => ABILITY_WORDS[String(w || '').trim().toLowerCase()] || null
export const abilityMod = (score) => Math.floor(((Number(score) || 10) - 10) / 2)
export const signed = (n) => (n < 0 ? `${n}` : `+${n}`)

export const SKILLS = ['acrobatics', 'animal handling', 'arcana', 'athletics', 'deception', 'history', 'insight',
  'intimidation', 'investigation', 'medicine', 'nature', 'perception', 'performance', 'persuasion', 'religion',
  'sleight of hand', 'stealth', 'survival']
const SKILLS_DE = {
  akrobatik: 'acrobatics', 'mit tieren umgehen': 'animal handling', 'arkane kunde': 'arcana', athletik: 'athletics',
  'täuschen': 'deception', geschichte: 'history', 'motiv erkennen': 'insight', 'einschüchtern': 'intimidation',
  nachforschungen: 'investigation', heilkunde: 'medicine', naturkunde: 'nature', wahrnehmung: 'perception',
  auftreten: 'performance', 'überzeugen': 'persuasion', religion: 'religion', fingerfertigkeit: 'sleight of hand',
  heimlichkeit: 'stealth', 'überlebenskunst': 'survival',
}
export const skillKey = (w) => {
  const s = String(w || '').trim().toLowerCase()
  return SKILLS.includes(s) ? s : (SKILLS_DE[s] || s)
}

export const SIZE_CODES = ['T', 'S', 'M', 'L', 'H', 'G']
const SIZE_WORDS = [
  [/^(tiny|winzig)/i, 'T'], [/^(small|klein)/i, 'S'], [/^(medium|mittelgro)/i, 'M'],
  [/^(large|gro(ß|ss))/i, 'L'], [/^(huge|riesig)/i, 'H'], [/^(gargantuan|gigantisch)/i, 'G'],
]
export const sizeCode = (w) => SIZE_WORDS.find(([re]) => re.test(String(w || '').trim()))?.[1] || null

export const CREATURE_TYPES = ['aberration', 'beast', 'celestial', 'construct', 'dragon', 'elemental', 'fey',
  'fiend', 'giant', 'humanoid', 'monstrosity', 'ooze', 'plant', 'undead']
const TYPES_DE = [
  [/^aberration/i, 'aberration'], [/^tier/i, 'beast'], [/^(himmlisch|celestisch|zölestisch)/i, 'celestial'],
  [/^konstrukt/i, 'construct'], [/^drache/i, 'dragon'], [/^elementar/i, 'elemental'], [/^fee/i, 'fey'],
  [/^unhold/i, 'fiend'], [/^riese/i, 'giant'], [/^humanoid/i, 'humanoid'], [/^monstrosit/i, 'monstrosity'],
  [/^(schlick|schleim)/i, 'ooze'], [/^pflanze/i, 'plant'], [/^untot/i, 'undead'],
]
export const creatureType = (w) => {
  const s = String(w || '').trim().toLowerCase().replace(/s$/, '')
  if (CREATURE_TYPES.includes(s)) return s
  return TYPES_DE.find(([re]) => re.test(s))?.[1] || s
}

// „neutral evil" → ['N', 'E']; „unaligned" → ['U']; „any alignment" → ['A'].
export function parseAlignment(text) {
  const s = String(text || '').toLowerCase()
  if (!s.trim()) return undefined
  if (/unaligned|gesinnungslos|ohne gesinnung/.test(s)) return ['U']
  if (/\bany\b|beliebig|jede/.test(s)) return ['A']
  const out = []
  for (const w of s.split(/[\s,/]+/)) {
    const code = /^(lawful|rechtschaffen)/.test(w) ? 'L' : /^(chaotic|chaotisch)/.test(w) ? 'C'
      : /^(good|gut)/.test(w) ? 'G' : /^(evil|böse|boese)/.test(w) ? 'E' : /^neutral/.test(w) ? 'N' : null
    if (code && !out.includes(code)) out.push(code)
  }
  return out.length ? out : undefined
}

export const DAMAGE_TYPES = ['acid', 'bludgeoning', 'cold', 'fire', 'force', 'lightning', 'necrotic', 'piercing',
  'poison', 'psychic', 'radiant', 'slashing', 'thunder']
// 5etools-Kürzel für dmgType bei Waffen.
export const DMG_CODE = { acid: 'A', bludgeoning: 'B', cold: 'C', fire: 'F', force: 'O', lightning: 'L', necrotic: 'N',
  piercing: 'P', poison: 'I', psychic: 'Y', radiant: 'R', slashing: 'S', thunder: 'T' }
const DAMAGE_DE = { säure: 'acid', wucht: 'bludgeoning', kälte: 'cold', feuer: 'fire', energie: 'force', blitz: 'lightning',
  nekrotisch: 'necrotic', stich: 'piercing', gift: 'poison', psychisch: 'psychic', 'gleißend': 'radiant', hieb: 'slashing', donner: 'thunder' }
export const damageType = (w) => {
  const s = String(w || '').trim().toLowerCase().replace(/schaden$/, '')
  return DAMAGE_TYPES.includes(s) ? s : (DAMAGE_DE[s] || null)
}

// CR als Zahl ↔ 5etools-Text.
export function crString(cr) {
  if (cr == null || cr === '') return undefined
  if (typeof cr === 'string') return cr.trim()
  const n = Number(cr)
  if (!Number.isFinite(n)) return undefined
  return n === 0.125 ? '1/8' : n === 0.25 ? '1/4' : n === 0.5 ? '1/2' : String(n)
}
export function crNumber(cr) {
  const s = String(cr?.cr ?? cr ?? '').trim()
  if (s.includes('/')) { const [a, b] = s.split('/').map(Number); return b ? a / b : 0 }
  return Number(s) || 0
}
export const profForCr = (cr) => Math.max(2, Math.floor((Math.max(crNumber(cr), 1) - 1) / 4) + 2)

// Fuß aus Metern (deutsche Regelwerke: 1,5 m = 5 ft).
export const metersToFeet = (m) => Math.round((parseFloat(String(m).replace(',', '.')) / 1.5) * 5)

// „30 ft., fly 60 ft. (hover), swim 30 ft." / „9 m, Fliegen 18 m" → { walk, fly, … }
export function parseSpeed(text) {
  const out = {}
  const s = String(text || '')
  for (const part of s.split(/[,;]/)) {
    const m = /(?:^|\s)([a-zäöü]+)?\s*(\d+(?:[.,]\d+)?)\s*(ft|fuß|m)\b/i.exec(part.trim())
    if (!m) continue
    const word = (m[1] || '').toLowerCase()
    const mode = /^(fly|flie)/.test(word) ? 'fly' : /^(swim|schwimm)/.test(word) ? 'swim' : /^(climb|kletter)/.test(word) ? 'climb'
      : /^(burrow|grab)/.test(word) ? 'burrow' : 'walk'
    const ft = /^m$/i.test(m[3]) ? metersToFeet(m[2]) : Math.round(parseFloat(m[2].replace(',', '.')))
    if (out[mode] == null) out[mode] = ft
    if (mode === 'fly' && /hover|schweb/i.test(part)) out.canHover = true
  }
  // 5etools: { fly: { number: 60, condition: "(hover)" }, canHover: true }
  if (out.canHover) out.fly = { number: out.fly, condition: '(hover)' }
  return out
}

// Durchschnitt einer Würfelformel („2d6 + 3" → 10).
export function averageOf(formula) {
  const f = String(formula || '').replace(/\s+/g, '').replace(/[−–]/g, '-')
  let sum = 0
  for (const m of f.matchAll(/([+-]?)(\d*)d(\d+)|([+-]?)(\d+)(?!d)/g)) {
    if (m[3]) sum += (m[1] === '-' ? -1 : 1) * (Number(m[2]) || 1) * (Number(m[3]) + 1) / 2
    else if (m[5]) sum += (m[4] === '-' ? -1 : 1) * Number(m[5])
  }
  return Math.max(0, Math.floor(sum))
}

// „1d6+@mod+2" mit Werten auflösen und schön schreiben: „1d6 + 4".
export function tidyFormula(formula, vars = {}) {
  let f = String(formula || '').replace(/@([\w.]+)/g, (m, k) => (vars[k] != null ? String(vars[k]) : '0'))
  f = f.replace(/\s+/g, '').replace(/[−–]/g, '-')
  const dice = []
  let flat = 0
  for (const m of f.matchAll(/([+-]?)(\d*)d(\d+)|([+-]?)(\d+)(?!\d*d)/g)) {
    if (m[3]) dice.push(`${m[1] === '-' ? '-' : ''}${Number(m[2]) || 1}d${m[3]}`)
    else if (m[5]) flat += (m[4] === '-' ? -1 : 1) * Number(m[5])
  }
  if (!dice.length) return flat ? String(flat) : ''
  let out = dice.map((d, i) => (i === 0 ? d : d.startsWith('-') ? ` - ${d.slice(1)}` : ` + ${d}`)).join('')
  if (flat) out += flat < 0 ? ` - ${-flat}` : ` + ${flat}`
  return out
}

// Rest aus HTML: Absätze als Strings, Einrückungen und Tags weg.
export function htmlToParagraphs(html) {
  if (!html) return []
  const text = String(html)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h\d|li|tr|section|blockquote)>/gi, '\n\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#0?39;|&rsquo;|&lsquo;/g, "'").replace(/&ndash;/g, '–').replace(/&mdash;/g, '—')
    .replace(/&#(\d+);/g, (m, n) => String.fromCharCode(Number(n)))
  return text.split(/\n\s*\n/).map((p) => p.replace(/[ \t]*\n[ \t]*/g, ' ').replace(/[ \t]+/g, ' ').trim()).filter(Boolean)
}

// Absätze aus mehrzeiligem Text: Zeilenumbrüche aus PDFs werden zusammengefügt,
// ein neuer Absatz beginnt nach einem Satzende mit großem Anfangsbuchstaben.
export function appendLine(paras, line) {
  const last = paras[paras.length - 1]
  if (last == null) { paras.push(line); return }
  if (/[.!?:]$/.test(last) && /^[A-ZÄÖÜ•]/.test(line)) paras.push(line)
  else if (/[a-zäöüß]-$/.test(last) && /^[a-zäöüß]/.test(line)) paras[paras.length - 1] = last.slice(0, -1) + line
  else paras[paras.length - 1] = `${last} ${line}`
}

// Seltenheit (englisch/deutsch) → 5etools.
export function rarityOf(text) {
  const s = String(text || '').toLowerCase()
  if (/very rare|sehr selten|veryrare/.test(s)) return 'very rare'
  if (/uncommon|ungewöhnlich/.test(s)) return 'uncommon'
  if (/common|gewöhnlich/.test(s)) return 'common'
  if (/rare|selten/.test(s)) return 'rare'
  if (/legendary|legendär/.test(s)) return 'legendary'
  if (/artifact|artefakt/.test(s)) return 'artifact'
  if (/varies|variiert/.test(s)) return 'varies'
  return 'none'
}
