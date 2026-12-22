// statblockTags.js
//
// NerdShelf würfelt Angriffe, Schaden und DCs — im Statblock des Spieltischs
// wie im Charakterbogen — aus den 5etools-Tags: {@hit 4}, {@damage 1d6 + 2},
// {@dc 13}, {@recharge 5} … Offizielle Daten haben sie, selbst geschriebener
// oder kopierter Text nicht. Damit Homebrew sich genauso verhält wie
// offizielle Einträge, setzt tagText() die Tags in lesbaren Text;
// untagText() macht für die Editoren wieder lesbaren Text daraus.
//
// Hin und zurück verlustfrei: untagText() löst nur Tags auf, die tagText()
// wieder erzeugt, alles andere bleibt unverändert. tagText() fasst bereits
// getaggte Stellen nicht an (mehrfach anwenden ändert nichts).
//
// Rein: keine Abhängigkeiten.

// [lesbar, Tag] — längere Formen zuerst, damit „Melee or Ranged …" nicht als
// „Ranged …" erkannt wird.
const ATTACKS = [
  ['Melee or Ranged Weapon Attack:', '{@atk mw,rw}'],
  ['Melee or Ranged Spell Attack:', '{@atk ms,rs}'],
  ['Melee or Ranged Attack Roll:', '{@atkr m,r}'],
  ['Melee Weapon Attack:', '{@atk mw}'],
  ['Ranged Weapon Attack:', '{@atk rw}'],
  ['Melee Spell Attack:', '{@atk ms}'],
  ['Ranged Spell Attack:', '{@atk rs}'],
  ['Melee Attack Roll:', '{@atkr m}'],
  ['Ranged Attack Roll:', '{@atkr r}'],
]
// Deutsche Statblöcke (Übersetzungen der Grundregelwerke) — nur Richtung Tag.
const ATTACKS_DE = [
  [/Nah-\s*oder\s+Fernkampf-?\s*Waffenangriff:/gi, '{@atk mw,rw}'],
  [/Nah-\s*oder\s+Fernkampf-?\s*Zauberangriff:/gi, '{@atk ms,rs}'],
  [/Nahkampf-?\s*Waffenangriff:/gi, '{@atk mw}'],
  [/Fernkampf-?\s*Waffenangriff:/gi, '{@atk rw}'],
  [/Nahkampf-?\s*Zauberangriff:/gi, '{@atk ms}'],
  [/Fernkampf-?\s*Zauberangriff:/gi, '{@atk rs}'],
  [/Nahkampf-?\s*Angriffswurf:/gi, '{@atkr m}'],
  [/Fernkampf-?\s*Angriffswurf:/gi, '{@atkr r}'],
]
const ATK_TO_PLAIN = new Map(ATTACKS.map(([plain, tag]) => [tag, plain]))

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const ATK_RE = new RegExp(`(${ATTACKS.map(([p]) => esc(p)).join('|')})`, 'gi')
const ATK_BY_LOWER = new Map(ATTACKS.map(([p, t]) => [p.toLowerCase(), t]))

const TAG_SPLIT = /(\{@[^{}]*\})/
const MINUS = /[−–]/g

// fn(segment, vorheriger Tag) nur auf die Teile ohne Tag anwenden.
function onPlain(str, fn) {
  const parts = str.split(TAG_SPLIT)
  for (let i = 0; i < parts.length; i += 2) {
    if (parts[i]) parts[i] = fn(parts[i], i > 0 ? parts[i - 1] : '')
  }
  return parts.join('')
}

// Würfel: „2d6", „1d8 + 3", „1W6+2" — der Bonus darf kein weiterer Würfel sein
// („2d6 + 1d4" → zwei Würfel).
const DICE_RE = /(^|[^\w{@])(\d+)[dW](\d+)((?:\s*[+\-−–]\s*\d+(?![\dWd]))?)/g
const DAMAGE_AFTER = /^[^.;\n]*?(damage|schaden)/i

function tagDice(seg) {
  return seg.replace(DICE_RE, (m, pre, n, die, mod, offset, whole) => {
    const rest = whole.slice(offset + m.length)
    const isDamage = DAMAGE_AFTER.test(rest)
    // Ein einzelner W20 („roll a d20") ist kein Schaden — nicht anfassen.
    if (die === '20' && !isDamage) return m
    const formula = `${n}d${die}${mod.replace(MINUS, '-')}`
    return `${pre}{@${isDamage ? 'damage' : 'dice'} ${formula}}`
  })
}

/**
 * Lesbaren Statblock-Text mit 5etools-Tags versehen.
 * @param {string} str
 * @param {{ attacks?: boolean }} opts  attacks=false: nur Würfel (für Zauber)
 */
export function tagText(str, { attacks = true } = {}) {
  if (typeof str !== 'string' || !str) return str
  let s = str
  if (attacks) {
    s = onPlain(s, (seg) => {
      let t = seg.replace(ATK_RE, (m) => ATK_BY_LOWER.get(m.toLowerCase()) || m)
      for (const [re, tag] of ATTACKS_DE) t = t.replace(re, tag)
      return t
    })
    s = onPlain(s, (seg, prev) => {
      let t = seg
      // 2024: „{@atkr m} +4, reach 5 ft." — der erste Bonus nach dem Angriffs-Tag.
      if (/^\{@atkr? /.test(prev)) t = t.replace(/^(\s*)([+\-−–]\d+)\b(?!\s*to hit)/, (m, sp, n) => `${sp}{@hit ${n.replace(MINUS, '-').replace('+', '')}}`)
      t = t
        .replace(/([+\-−–]\d+)(\s+(?:to hit|zum Treffen|auf Treffer))/gi, (m, n, rest) => `{@hit ${n.replace(MINUS, '-').replace('+', '')}}${rest}`)
        .replace(/\bHit or Miss:\s*/g, '{@hom}')
        .replace(/\bHit:\s*/g, '{@h}')
        .replace(/\bMiss:\s*/g, '{@m}')
        .replace(/\bTreffer:\s*/g, '{@h}')
        .replace(/\b(?:DC|SG)\s?(\d+)\b/g, '{@dc $1}')
        .replace(/\((?:Recharge|Aufladung)\s+(\d)(?:\s*[–\-−]\s*6)?\)/gi, (m, n) => (n === '6' ? '{@recharge}' : `{@recharge ${n}}`))
      return t
    })
  }
  return onPlain(s, tagDice)
}

/** Tags, die tagText() setzt, wieder in lesbaren Text verwandeln (für Editoren). */
export function untagText(str) {
  if (typeof str !== 'string' || !str.includes('{@')) return str
  return str
    .replace(/\{@atkr? [^}]*\}/g, (m) => ATK_TO_PLAIN.get(m) ?? m)
    .replace(/\{@hom\}\s*/g, 'Hit or Miss: ')
    .replace(/\{@h\}\s*/g, 'Hit: ')
    .replace(/\{@m\}\s*/g, 'Miss: ')
    .replace(/\{@hit (-?\d+)\}/g, (m, n) => (n.startsWith('-') ? n : `+${n}`))
    .replace(/\{@dc (\d+)\}/g, 'DC $1')
    .replace(/\{@recharge(?: (\d))?\}/g, (m, n) => (!n || n === '6' ? '(Recharge 6)' : `(Recharge ${n}–6)`))
    .replace(/\{@(?:damage|dice) (\d+d\d+(?:\s*[+-]\s*\d+)?)\}/g, '$1')
}

/** Rekursiv über 5etools-Entries (Strings, Listen, verschachtelte entries/items). */
export function tagEntries(entries, opts) {
  if (typeof entries === 'string') return tagText(entries, opts)
  if (Array.isArray(entries)) return entries.map((e) => tagEntries(e, opts))
  if (entries && typeof entries === 'object') {
    const out = { ...entries }
    for (const k of ['entries', 'items', 'entry', 'headerEntries', 'footerEntries']) {
      if (out[k] != null) out[k] = tagEntries(out[k], opts)
    }
    return out
  }
  return entries
}

const CREATURE_LISTS = ['trait', 'action', 'bonus', 'reaction', 'legendary', 'mythic', 'lair']

/** Monster/NPC: Fähigkeiten, Zauber-Kopfzeilen und Namen (Aufladung) taggen. */
export function tagCreature(m) {
  if (!m || typeof m !== 'object') return m
  const out = { ...m }
  for (const k of CREATURE_LISTS) {
    if (!Array.isArray(out[k])) continue
    out[k] = out[k].map((t) => (t && typeof t === 'object'
      ? { ...t, ...(typeof t.name === 'string' ? { name: tagText(t.name) } : null), ...(t.entries ? { entries: tagEntries(t.entries) } : null) }
      : t))
  }
  if (Array.isArray(out.spellcasting)) out.spellcasting = out.spellcasting.map((sc) => tagEntries(sc))
  if (Array.isArray(out.legendaryHeader)) out.legendaryHeader = tagEntries(out.legendaryHeader)
  return out
}

/** Zauber: nur Würfel in Beschreibung und „Auf höheren Graden". */
export function tagSpell(sp) {
  if (!sp || typeof sp !== 'object') return sp
  const out = { ...sp }
  if (out.entries) out.entries = tagEntries(out.entries, { attacks: false })
  if (out.entriesHigherLevel) out.entriesHigherLevel = tagEntries(out.entriesHigherLevel, { attacks: false })
  return out
}
