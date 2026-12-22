// foundry.js
//
// Foundry VTT (System dnd5e) → 5etools-Einträge. Liest Exporte einzelner
// Actors (NPCs) und Items („Export Data" im Kontextmenü), Listen davon und
// Kompendium-Dateien (eine JSON-Zeile pro Eintrag). Versteht die älteren
// Datenstände (data, system ohne activities) und die neueren (activities).
//
// Angriffe werden wie in offiziellen Statblöcken geschrieben, mit
// errechnetem Bonus und Schaden — würfelbar im Spieltisch.
// Rein: keine Netzwerk-/Store-Zugriffe.
import {
  ABILITIES, ABILITY_NAMES, abilityMod, signed, crString, profForCr, parseAlignment, creatureType,
  htmlToParagraphs, tidyFormula, averageOf, DMG_CODE, rarityOf, metersToFeet,
} from './common'
import { tagCreature, tagEntries } from '../statblockTags'

const ACTOR_TYPES = ['npc', 'character', 'vehicle', 'group']
const ITEM_TYPES = ['weapon', 'equipment', 'consumable', 'tool', 'loot', 'container', 'backpack', 'feat', 'spell']
const SIZE = { tiny: 'T', sm: 'S', med: 'M', lg: 'L', huge: 'H', grg: 'G' }
const SKILLS = { acr: 'acrobatics', ani: 'animal handling', arc: 'arcana', ath: 'athletics', dec: 'deception',
  his: 'history', ins: 'insight', itm: 'intimidation', inv: 'investigation', med: 'medicine', nat: 'nature',
  prc: 'perception', prf: 'performance', per: 'persuasion', rel: 'religion', slt: 'sleight of hand',
  ste: 'stealth', sur: 'survival' }
const SKILL_ABILITY = { acr: 'dex', ani: 'wis', arc: 'int', ath: 'str', dec: 'cha', his: 'int', ins: 'wis', itm: 'cha',
  inv: 'int', med: 'wis', nat: 'int', prc: 'wis', prf: 'cha', per: 'cha', rel: 'int', slt: 'dex', ste: 'dex', sur: 'wis' }
const LANGUAGES = { deep: 'Deep Speech', cant: "Thieves' cant", common: 'Common' }
const SECTION_BY_ACTIVATION = { action: 'action', bonus: 'bonus', reaction: 'reaction', legendary: 'legendary', lair: 'lair', mythic: 'mythic' }

const sysOf = (d) => d?.system || d?.data || {}
const num = (v) => (v == null || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null)
const titleCase = (s) => String(s || '').replace(/\b\w/g, (c) => c.toUpperCase())
const listOf = (v) => (Array.isArray(v) ? v : v instanceof Set ? [...v] : v && typeof v === 'object' ? Object.keys(v).filter((k) => v[k]) : [])
const traitValues = (t) => [...listOf(t?.value), ...String(t?.custom || '').split(/\s*;\s*/).filter(Boolean)].map((x) => String(x).toLowerCase())

export function isFoundryDoc(d) {
  return !!d && typeof d === 'object' && !Array.isArray(d) && typeof d.name === 'string'
    && typeof d.type === 'string' && [...ACTOR_TYPES, ...ITEM_TYPES].includes(d.type)
    && typeof (d.system || d.data) === 'object'
}
export const isFoundryExport = (data) => (Array.isArray(data) ? data.some(isFoundryDoc) : isFoundryDoc(data))

// Foundry-Verweise im Beschreibungstext auflösen. Platzhalter, die erst
// Foundry ausrechnet ([[/attack]], [[/damage extended]]), markieren den
// Absatz als unvollständig (null) — dann schreiben wir die Zeile selbst.
function resolveEnrichers(p, ctx) {
  let broken = false
  const out = p
    .replace(/\[\[\/(?:r|roll)\s+([^\]]+)\]\]/gi, (m, f) => f.replace(/[#{].*$/, '').trim())
    .replace(/\[\[\/damage\s*([^\]]*)\]\]/gi, (m, inner) => {
      const f = /(\d+d\d+(?:\s*[+-]\s*\d+)?)/.exec(inner)?.[1]
      if (!f) { broken = true; return '' }
      return f
    })
    .replace(/\[\[\/(?:attack|item)\s*([^\]]*)\]\]/gi, (m, inner) => {
      const b = /([+-]\d+)/.exec(inner)?.[1]
      if (!b) { broken = true; return '' }
      return `${b} to hit`
    })
    .replace(/\[\[\/(save|check)\s*([^\]]*)\]\]/gi, (m, kind, inner) => {
      const ab = /\b(str|dex|con|int|wis|cha)\b/i.exec(inner)?.[1]?.toLowerCase()
      const dc = /\b(\d{1,2})\b/.exec(inner)?.[1] || /dc=(\d+)/i.exec(inner)?.[1]
      if (!ab) { broken = true; return '' }
      return `${dc ? `DC ${dc} ` : ''}${ABILITY_NAMES[ab]} ${kind.toLowerCase() === 'save' ? 'saving throw' : 'check'}`
    })
    .replace(/\[\[lookup\s+@name[^\]]*\]\]/gi, ctx.name)
    .replace(/\[\[[^\]]*\]\]/g, '')
    .replace(/@\w+\[[^\]]*\]\{([^}]*)\}/g, '$1')
    .replace(/@\w+\[([^\]]*)\]/g, (m, inner) => inner.split(/[.|]/).pop())
    .replace(/&Reference\[([^\]\s|]+)[^\]]*\]/g, '$1')
    .replace(/\s{2,}/g, ' ').trim()
  return broken ? null : out
}

function describe(it, ctx) {
  const paras = htmlToParagraphs(sysOf(it).description?.value)
  const ok = []
  let broken = false
  for (const p of paras) {
    const r = resolveEnrichers(p, ctx)
    if (r == null) broken = true
    else if (r) ok.push(r)
  }
  return { paras: ok, broken }
}

// ── Angriff aus den Feldern ──────────────────────────────────

function activitiesOf(is) {
  const a = is.activities
  if (!a || typeof a !== 'object') return []
  return Array.isArray(a) ? a : Object.values(a)
}

function attackInfo(it, ctx) {
  const is = sysOf(it)
  const acts = activitiesOf(is)
  const atkAct = acts.find((a) => a?.type === 'attack')
  let kind = null // { ranged, spell }
  if (atkAct) {
    const t = atkAct.attack?.type || {}
    kind = { ranged: t.value === 'ranged', spell: t.classification === 'spell' }
  } else if (['mwak', 'rwak', 'msak', 'rsak'].includes(is.actionType)) {
    kind = { ranged: is.actionType[0] === 'r', spell: is.actionType[1] === 's' }
  } else if (it.type === 'weapon') {
    const wt = String(is.type?.value || is.weaponType || '')
    kind = { ranged: /R$/.test(wt), spell: false }
  }
  if (!kind) return null
  const props = listOf(is.properties)
  const finesse = props.includes('fin')
  let ab = atkAct?.attack?.ability || is.ability || ''
  if (!ab || ab === 'none') {
    if (kind.spell) ab = ctx.spellAbility
    else if (kind.ranged) ab = 'dex'
    else ab = finesse && ctx.mods.dex > ctx.mods.str ? 'dex' : 'str'
  }
  if (ab === 'spellcasting') ab = ctx.spellAbility
  const mod = ctx.mods[ab] ?? 0
  const proficient = is.proficient == null || is.proficient === true || Number(is.proficient) > 0
  const magic = num(is.magicalBonus) || 0
  const extra = num(atkAct?.attack?.bonus ?? is.attackBonus) || 0
  const bonus = mod + (proficient ? ctx.prof : 0) + magic + extra
  const vars = { mod, prof: ctx.prof, [`abilities.${ab}.mod`]: mod }
  // Schaden
  const parts = []
  if (Array.isArray(is.damage?.parts)) {
    for (const [f, type] of is.damage.parts) parts.push({ formula: tidyFormula(f, vars), type })
  } else {
    const base = is.damage?.base
    if (base?.denomination && atkAct?.damage?.includeBase !== false) {
      parts.push({ formula: tidyFormula(`${base.number || 1}d${base.denomination}${base.bonus ? `+${base.bonus}` : ''}+@mod${magic ? `+${magic}` : ''}`, vars), type: listOf(base.types)[0] })
    }
    for (const p of atkAct?.damage?.parts || []) {
      const f = p.custom?.enabled ? p.custom.formula : `${p.number || 1}d${p.denomination}${p.bonus ? `+${p.bonus}` : ''}`
      if (p.denomination || p.custom?.enabled) parts.push({ formula: tidyFormula(f, vars), type: listOf(p.types)[0] })
    }
  }
  let versatile = null
  if (typeof is.damage?.versatile === 'string' && is.damage.versatile) versatile = tidyFormula(is.damage.versatile, vars)
  else if (is.damage?.versatile?.denomination) versatile = tidyFormula(`${is.damage.versatile.number || 1}d${is.damage.versatile.denomination}+@mod`, vars)
  const range = is.range || {}
  const units = String(range.units || 'ft')
  const toFt = (v) => (units === 'm' ? metersToFeet(v) : Number(v))
  const thrown = props.includes('thr')
  let reach
  if (kind.ranged) reach = `range ${toFt(range.value || 30)}${range.long ? `/${toFt(range.long)}` : ''} ft.`
  else {
    const r = range.reach || (units !== 'touch' && range.value && !range.long ? range.value : null) || (props.includes('rch') ? 10 : 5)
    reach = `reach ${toFt(r)} ft.`
    if (thrown && range.long) reach += ` or range ${toFt(range.value || 20)}/${toFt(range.long)} ft.`
  }
  const tag = kind.spell ? (kind.ranged ? '{@atk rs}' : '{@atk ms}') : (thrown && !kind.ranged && range.long ? '{@atk mw,rw}' : kind.ranged ? '{@atk rw}' : '{@atk mw}')
  return { tag, bonus, reach, parts: parts.filter((p) => p.formula), versatile }
}

function damageText(parts) {
  return parts.map((p, i) => `${i ? ' plus ' : ''}${averageOf(p.formula)} ({@damage ${p.formula}})${p.type ? ` ${p.type}` : ''} damage`).join('')
}

function attackLine(info) {
  let s = `${info.tag} {@hit ${info.bonus}} to hit, ${info.reach}, one target.`
  if (info.parts.length) {
    s += ` {@h}${damageText(info.parts)}`
    if (info.versatile) s += `, or ${averageOf(info.versatile)} ({@damage ${info.versatile}})${info.parts[0].type ? ` ${info.parts[0].type}` : ''} damage if used with two hands`
    s += '.'
  }
  return s
}

function saveLine(it, ctx) {
  const is = sysOf(it)
  const act = activitiesOf(is).find((a) => a?.type === 'save')
  let ability = act ? listOf(act.save?.ability)[0] : is.save?.ability
  if (!ability) return null
  let dc
  if (act) {
    const calc = act.save?.dc?.calculation
    dc = num(act.save?.dc?.formula) ?? num(act.save?.dc?.value)
    if (dc == null) dc = 8 + ctx.prof + (ctx.mods[calc === 'spellcasting' || !calc ? ctx.spellAbility : calc] ?? 0)
  } else {
    const sc = is.save?.scaling
    dc = sc === 'flat' ? num(is.save?.dc) : 8 + ctx.prof + (ctx.mods[sc === 'spell' || !sc ? ctx.spellAbility : sc] ?? 0)
  }
  ability = String(ability).toLowerCase()
  const parts = act ? (act.damage?.parts || []).map((p) => ({ formula: tidyFormula(p.custom?.enabled ? p.custom.formula : `${p.number || 1}d${p.denomination}${p.bonus ? `+${p.bonus}` : ''}`, { mod: 0 }), type: listOf(p.types)[0] }))
    : (is.damage?.parts || []).map(([f, type]) => ({ formula: tidyFormula(f, { mod: 0, prof: ctx.prof }), type }))
  let s = `Each creature in the area must make a {@dc ${dc}} ${ABILITY_NAMES[ability] || ability} saving throw`
  const dmg = parts.filter((p) => p.formula)
  s += dmg.length ? `, taking ${damageText(dmg)} on a failed save, or half as much damage on a successful one.` : '.'
  return s
}

// Name mit Aufladung, Nutzungen und Kosten wie in offiziellen Statblöcken.
function displayName(it, section) {
  const is = sysOf(it)
  let name = it.name
  const rc = num(is.recharge?.value) ?? num(is.uses?.recovery?.find?.((r) => r.period === 'recharge')?.formula)
  if (rc) name += ` (Recharge ${rc >= 6 ? '6' : `${rc}–6`})`
  else {
    const max = num(is.uses?.max)
    const per = is.uses?.per || is.uses?.recovery?.[0]?.period
    if (max && per && /day|lr|sr|dawn/i.test(per)) name += ` (${max}/Day)`
  }
  const cost = num(is.activation?.cost) ?? num(activitiesOf(is)[0]?.activation?.value)
  if (section === 'legendary' && cost > 1) name += ` (Costs ${cost} Actions)`
  return name
}

function sectionOf(it) {
  const is = sysOf(it)
  const type = is.activation?.type || activitiesOf(is)[0]?.activation?.type || (it.type === 'weapon' ? 'action' : '')
  return SECTION_BY_ACTIVATION[type] || 'trait'
}

// ── NPC ──────────────────────────────────────────────────────

function convertActor(d, warnings) {
  const s = sysOf(d)
  const label = `„${d.name}"`
  const m = { name: d.name.trim() }
  const scores = Object.fromEntries(ABILITIES.map((k) => [k, num(s.abilities?.[k]?.value) ?? 10]))
  const mods = Object.fromEntries(ABILITIES.map((k) => [k, abilityMod(scores[k])]))
  const cr = crString(s.details?.cr)
  const prof = num(s.attributes?.prof) || profForCr(cr ?? 0)
  const spellAbility = s.attributes?.spellcasting || 'int'
  const ctx = { name: m.name, mods, prof, spellAbility }

  m.size = [SIZE[s.traits?.size] || 'M']
  const t = s.details?.type
  if (t && typeof t === 'object') {
    const type = creatureType(t.value === 'custom' ? t.custom : t.value)
    const tags = String(t.subtype || '').split(/\s*,\s*/).filter(Boolean).map((x) => x.toLowerCase())
    m.type = t.swarm ? { type, swarmSize: SIZE[t.swarm] || 'T' } : tags.length ? { type, tags } : type
  } else if (t) m.type = creatureType(String(t).split(/[\s(]/)[0])
  else m.type = 'humanoid'
  const al = parseAlignment(s.details?.alignment)
  if (al) m.alignment = al

  // AC: fester Wert, natürliche Rüstung oder aus angelegter Rüstung errechnet.
  const ac = s.attributes?.ac || {}
  const armor = (d.items || []).filter((it) => it.type === 'equipment' && sysOf(it).equipped !== false)
  const body = armor.find((it) => ['light', 'medium', 'heavy'].includes(sysOf(it).type?.value || sysOf(it).armor?.type))
  const shield = armor.find((it) => (sysOf(it).type?.value || sysOf(it).armor?.type) === 'shield')
  if (num(ac.flat) != null && ac.calc !== 'default') {
    m.ac = [ac.calc === 'natural' ? { ac: num(ac.flat), from: ['natural armor'] } : num(ac.flat)]
  } else if (num(ac.value) != null) {
    m.ac = [num(ac.value)]
  } else {
    let val = 10 + mods.dex
    const from = []
    if (body) {
      const a = sysOf(body).armor || {}
      const w = sysOf(body).type?.value || a.type
      const cap = num(a.dex) ?? (w === 'heavy' ? 0 : w === 'medium' ? 2 : 99)
      val = (num(a.value) || 10) + Math.min(mods.dex, cap) + (num(a.magicalBonus) || 0)
      from.push(body.name.toLowerCase())
    }
    if (shield) { val += (num(sysOf(shield).armor?.value) || 2) + (num(sysOf(shield).armor?.magicalBonus) || 0); from.push('shield') }
    m.ac = [from.length ? { ac: val, from } : val]
  }
  const hp = s.attributes?.hp || {}
  m.hp = { average: num(hp.max) ?? num(hp.value) ?? 1, ...(hp.formula ? { formula: tidyFormula(hp.formula) || hp.formula } : null) }
  const mv = s.attributes?.movement || {}
  const toFt = (v) => (mv.units === 'm' || mv.units === 'meter' ? metersToFeet(v) : Number(v))
  m.speed = {}
  for (const k of ['walk', 'fly', 'swim', 'climb', 'burrow']) if (num(mv[k])) m.speed[k] = toFt(mv[k])
  if (!m.speed.walk && !Object.keys(m.speed).length) m.speed.walk = 30
  if (mv.hover && m.speed.fly) { m.speed.fly = { number: m.speed.fly, condition: '(hover)' }; m.speed.canHover = true }
  Object.assign(m, scores)

  for (const k of ABILITIES) {
    if (Number(s.abilities?.[k]?.proficient) > 0) (m.save ||= {})[k] = signed(mods[k] + prof)
  }
  let perception = null
  for (const [k, v] of Object.entries(s.skills || {})) {
    const p = num(v?.value) ?? num(v?.proficient) ?? 0
    if (!p || !SKILLS[k]) continue
    const bonus = mods[v.ability || SKILL_ABILITY[k]] + Math.floor(prof * p)
    ;(m.skill ||= {})[SKILLS[k]] = signed(bonus)
    if (k === 'prc') perception = bonus
  }
  const senses = s.attributes?.senses || {}
  const ranges = senses.ranges || senses
  const sl = []
  for (const k of ['darkvision', 'blindsight', 'tremorsense', 'truesight']) {
    if (num(ranges[k])) sl.push(`${k} ${senses.units === 'm' ? metersToFeet(ranges[k]) : num(ranges[k])} ft.`)
  }
  if (senses.special) sl.push(...String(senses.special).split(/\s*;\s*/).filter(Boolean))
  if (sl.length) m.senses = sl
  m.passive = 10 + (perception ?? mods.wis)
  const langs = traitValues(s.traits?.languages).map((l) => LANGUAGES[l] || titleCase(l))
  if (langs.length) m.languages = langs
  if (cr) m.cr = cr
  for (const [key, fk] of [['resist', 'dr'], ['immune', 'di'], ['vulnerable', 'dv'], ['conditionImmune', 'ci']]) {
    const v = traitValues(s.traits?.[fk])
    if (v.length) m[key] = v
  }

  // Fähigkeiten, Angriffe, Zauber
  const lists = {}
  const spells = []
  let spellTrait = null
  for (const it of d.items || []) {
    if (it.type === 'spell') { spells.push(it); continue }
    if (!['feat', 'weapon'].includes(it.type)) continue
    const section = sectionOf(it)
    const { paras, broken } = describe(it, ctx)
    let entries = paras
    const atk = attackInfo(it, ctx)
    const hasAttackText = /to hit|attack roll|zum treffen/i.test(paras.join(' '))
    if (atk && (broken || !hasAttackText)) entries = [attackLine(atk), ...paras.filter((p) => !/^(?:Melee|Ranged)\b/i.test(p))]
    else if (!atk && (broken || !paras.length)) {
      const sv = saveLine(it, ctx)
      if (sv) entries = [sv, ...paras]
    }
    if (/^(innate )?spellcasting/i.test(it.name)) { spellTrait = { it, entries, section }; continue }
    if (!entries.length) continue
    ;(lists[section] ||= []).push({ name: displayName(it, section), entries })
  }
  Object.assign(m, lists)
  const legact = num(s.resources?.legact?.max)
  if (legact && m.legendary) m.legendaryActions = legact

  if (spells.length) m.spellcasting = buildSpellcasting(spells, s, ctx, spellTrait)
  else if (spellTrait?.entries.length) (m.trait ||= []).push({ name: spellTrait.it.name, entries: spellTrait.entries })

  const bio = htmlToParagraphs(s.details?.biography?.value).map((p) => resolveEnrichers(p, ctx)).filter(Boolean)
  if (bio.length) m.entries = bio

  const tok = d.prototypeToken?.texture?.src || d.token?.img || ''
  if (/^(https?:|data:image\/)/i.test(tok)) m.token = tok
  else if (tok && !/^(icons|systems|modules)\//.test(tok)) warnings.push(`${label}: Token-Bild liegt in deiner Foundry-Welt (${tok}) — bitte im Editor hochladen.`)
  const disp = num(d.prototypeToken?.disposition ?? d.token?.disposition)
  if (disp != null) m.disposition = disp > 0 ? 'friendly' : disp === 0 ? 'neutral' : 'hostile'
  return tagCreature(m)
}

function buildSpellcasting(spells, s, ctx, spellTrait) {
  const ab = ctx.spellAbility
  const dc = 8 + ctx.prof + (ctx.mods[ab] ?? 0)
  const atk = ctx.prof + (ctx.mods[ab] ?? 0)
  const tagOf = (it) => `{@spell ${it.name.toLowerCase()}}`
  const innate = { will: [], daily: {} }
  const prepared = {}
  for (const it of spells) {
    const is = sysOf(it)
    const mode = is.preparation?.mode || is.method || 'prepared'
    const lvl = num(is.level) ?? 0
    if (mode === 'atwill') innate.will.push(tagOf(it))
    else if (mode === 'innate') {
      const max = num(is.uses?.max)
      if (max) (innate.daily[`${max}e`] ||= []).push(tagOf(it))
      else innate.will.push(tagOf(it))
    } else {
      prepared[lvl] ||= { spells: [] }
      prepared[lvl].spells.push(tagOf(it))
    }
  }
  for (const [lvl, v] of Object.entries(prepared)) {
    if (Number(lvl) === 0) continue
    const slots = num(s.spells?.[`spell${lvl}`]?.override) ?? num(s.spells?.[`spell${lvl}`]?.max) ?? num(s.spells?.[`spell${lvl}`]?.value)
    if (slots) v.slots = slots
  }
  const out = []
  const abName = ABILITY_NAMES[ab] || ab
  if (Object.keys(prepared).length) {
    out.push({
      name: 'Spellcasting', type: 'spellcasting', ability: ab, spells: prepared,
      headerEntries: spellTrait?.entries.length ? [spellTrait.entries[0]]
        : [`The ${ctx.name} is a spellcaster. Its spellcasting ability is ${abName} (spell save {@dc ${dc}}, {@hit ${atk}} to hit with spell attacks). It has the following spells prepared:`],
      ...(spellTrait?.section === 'action' ? { displayAs: 'action' } : null),
    })
  }
  if (innate.will.length || Object.keys(innate.daily).length) {
    out.push({
      name: 'Innate Spellcasting', type: 'spellcasting', ability: ab,
      headerEntries: [`The ${ctx.name}'s innate spellcasting ability is ${abName} (spell save {@dc ${dc}}). It can innately cast the following spells, requiring no material components:`],
      ...(innate.will.length ? { will: innate.will } : null),
      ...(Object.keys(innate.daily).length ? { daily: innate.daily } : null),
    })
  }
  return out
}

// ── Item ─────────────────────────────────────────────────────

const WEAPON_PROPS = { fin: 'F', lgt: 'L', hvy: 'H', two: '2H', ver: 'V', thr: 'T', amm: 'A', rch: 'R', lod: 'LD', spc: 'S' }
const EQUIP_TYPES = { light: 'LA', medium: 'MA', heavy: 'HA', shield: 'S', ring: 'RG', rod: 'RD', wand: 'WD', wondrous: 'W', trinket: 'W', clothing: 'G' }
const CONSUMABLE_TYPES = { potion: 'P', scroll: 'SC', wand: 'WD', rod: 'RD', ammo: 'A', food: 'G', poison: 'G', trinket: 'G' }
const DENOM_CP = { cp: 1, sp: 10, ep: 50, gp: 100, pp: 1000 }

function convertItem(d) {
  const is = sysOf(d)
  const it = { name: d.name.trim() }
  const sub = is.type?.value || is.weaponType || is.armor?.type || is.consumableType || ''
  if (d.type === 'weapon') {
    it.type = /R$/.test(sub) ? 'R' : 'M'
    it.weaponCategory = /^simple/.test(sub) ? 'simple' : 'martial'
    it.weapon = true
    const props = listOf(is.properties)
    const p5 = props.map((p) => WEAPON_PROPS[p]).filter(Boolean)
    if (p5.length) it.property = p5
    const base = is.damage?.base
    const part = Array.isArray(is.damage?.parts) ? is.damage.parts[0] : null
    if (base?.denomination) { it.dmg1 = `${base.number || 1}d${base.denomination}`; const t = listOf(base.types)[0]; if (DMG_CODE[t]) it.dmgType = DMG_CODE[t] }
    else if (part) { it.dmg1 = tidyFormula(String(part[0]).replace(/\+?\s*@mod/g, '')); if (DMG_CODE[part[1]]) it.dmgType = DMG_CODE[part[1]] }
    const vs = is.damage?.versatile
    if (vs?.denomination) it.dmg2 = `${vs.number || 1}d${vs.denomination}`
    else if (typeof vs === 'string' && vs) it.dmg2 = tidyFormula(vs.replace(/\+?\s*@mod/g, ''))
    if (is.range?.long) it.range = `${is.range.value}/${is.range.long}`
    const mb = num(is.magicalBonus) || num(is.attackBonus)
    if (mb) it.bonusWeapon = `+${mb}`
  } else if (d.type === 'equipment') {
    it.type = EQUIP_TYPES[sub] || 'G'
    if (it.type === 'W') it.wondrous = true
    if (['LA', 'MA', 'HA', 'S'].includes(it.type)) {
      if (num(is.armor?.value)) it.ac = num(is.armor.value)
      if (num(is.armor?.magicalBonus)) it.bonusAc = `+${num(is.armor.magicalBonus)}`
      if (num(is.strength)) it.strength = String(is.strength)
      if (is.stealth || listOf(is.properties).includes('stealthDisadvantage')) it.stealth = true
    }
  } else if (d.type === 'consumable') {
    it.type = CONSUMABLE_TYPES[sub] || 'G'
  } else if (d.type === 'loot') {
    it.type = ['gem', 'art', 'treasure'].includes(sub) ? '$' : 'G'
  } else it.type = d.type === 'tool' ? 'T' : 'G'
  it.rarity = rarityOf(String(is.rarity || '').replace(/([a-z])([A-Z])/g, '$1 $2'))
  const w = num(is.weight?.value ?? is.weight)
  if (w) it.weight = w
  const price = is.price
  const cp = typeof price === 'object' && price ? (num(price.value) || 0) * (DENOM_CP[price.denomination] || 100) : (num(price) || 0) * 100
  if (cp) it.value = cp
  const att = is.attunement
  if (att === 'required' || att === 1 || att === true) it.reqAttune = true
  const ctx = { name: it.name }
  const paras = htmlToParagraphs(is.description?.value).map((p) => resolveEnrichers(p, ctx)).filter(Boolean)
  if (paras.length) it.entries = tagEntries(paras, { attacks: false })
  return it
}

/**
 * @param data  ein Foundry-Dokument oder eine Liste davon
 * @returns {{ entries: [{kind, entry}], warnings: string[] }}
 */
export function convertFoundry(data) {
  const docs = (Array.isArray(data) ? data : [data]).filter(isFoundryDoc)
  const entries = []
  const warnings = []
  const skipped = {}
  for (const d of docs) {
    if (d.type === 'npc') entries.push({ kind: 'creatures', entry: convertActor(d, warnings) })
    else if (['weapon', 'equipment', 'consumable', 'tool', 'loot', 'container', 'backpack'].includes(d.type)) entries.push({ kind: 'items', entry: convertItem(d) })
    else skipped[d.type] = (skipped[d.type] || 0) + 1
  }
  if (skipped.character) warnings.push(`${skipped.character} Spielercharakter(e) übersprungen — Charaktere baust du im Character Creator.`)
  const other = Object.entries(skipped).filter(([k]) => k !== 'character')
  if (other.length) warnings.push(`Übersprungen (hier nicht unterstützt): ${other.map(([k, n]) => `${n}× ${k}`).join(', ')}.`)
  return { entries, warnings }
}
