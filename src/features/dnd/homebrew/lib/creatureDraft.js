// creatureDraft.js
//
// Kreatur-Editor: gespeicherter 5etools-Eintrag ↔ Formular-Entwurf.
//
// Der Entwurf zeigt Angriffe als lesbaren Text; beim Speichern bekommen sie
// die 5etools-Tags ({@hit}, {@damage} …, siehe statblockTags.js), damit sie
// im Spieltisch würfelbar sind wie bei offiziellen Monstern. Was das Formular
// nicht kennt (Zauberblöcke, Listen in Texten, bedingte Resistenzen,
// Mehrfach-AC …), bleibt erhalten; Bereiche, die im Formular nicht geändert
// wurden, werden unverändert zurückgeschrieben.
//
// Rein: keine Abhängigkeiten außer statblockTags.
import { tagText, untagText } from './statblockTags'

export const ABILITY_KEYS = ['str','dex','con','int','wis','cha']
export const CREATURE_LISTS = ['trait','action','bonus','reaction','legendary','lair']
const LISTS = CREATURE_LISTS
// Felder, die der Editor selbst schreibt — alles andere am Eintrag bleibt.
const MANAGED = ['name','source','size','type','alignment','ac','hp','speed', ...ABILITY_KEYS,
  'save','skill','senses','passive','languages','cr','resist','immune','vulnerable','conditionImmune',
  ...LISTS, 'entries','tokenUrl','token','disposition']
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const listSig = (arr) => (arr || []).map(t => [t.name, t.text])

export function blankCreatureDraft() {
  return {
    name: '',
    source: 'HB',
    size: 'M',
    type: 'humanoid',
    typeTags: [],
    alignment: ['N'],
    ac: 12,
    acFrom: '',
    hpAvg: 10,
    hpFormula: '2d8 + 2',
    speed: { walk: 30, fly: 0, swim: 0, climb: 0, burrow: 0 },
    abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
    save: {},     // { dex: '+4', con: '+5' }
    skill: {},    // { stealth: '+6' }
    senses: { darkvision: 0, blindsight: 0, tremorsense: 0, truesight: 0, passivePerception: 10 },
    languages: [],
    cr: '1/4',
    resist: [],
    immune: [],
    vulnerable: [],
    conditionImmune: [],
    trait: [],
    action: [],
    bonus: [],
    reaction: [],
    legendary: [],
    lair: [],
    description: '',
    tokenUrl: '',
    disposition: 'hostile',
    _localMeta: {},
  }
}

export function creatureDraftFromEntry(entry) {
  if (!entry) return blankCreatureDraft()
  const out = blankCreatureDraft()
  out.name = entry.name || ''
  out.source = entry.source || 'HB'
  out._localMeta = entry._localMeta || {}
  if (Array.isArray(entry.size)) out.size = entry.size[0] || 'M'
  if (typeof entry.type === 'string') out.type = entry.type
  else if (entry.type?.type) {
    out.type = entry.type.type
    out.typeTags = (entry.type.tags || []).map(t => typeof t === 'string' ? t : t.tag).filter(Boolean)
  }
  if (Array.isArray(entry.alignment)) out.alignment = entry.alignment
  // AC
  if (Array.isArray(entry.ac)) {
    const first = entry.ac[0]
    if (typeof first === 'number') { out.ac = first; out.acFrom = '' }
    else if (first?.ac) {
      out.ac = first.ac
      out.acFrom = (first.from || []).join(', ')
    }
  }
  if (entry.hp?.average) out.hpAvg = entry.hp.average
  if (entry.hp?.formula) out.hpFormula = entry.hp.formula
  if (entry.speed) out.speed = { ...out.speed, ...entry.speed }
  for (const k of ABILITY_KEYS) {
    if (typeof entry[k] === 'number') out.abilities[k] = entry[k]
  }
  if (entry.save) out.save = entry.save
  if (entry.skill) out.skill = entry.skill
  if (Array.isArray(entry.senses)) {
    for (const s of entry.senses) {
      const m = String(s).match(/(\w+)\s+(\d+)/)
      if (m) out.senses[m[1].toLowerCase()] = parseInt(m[2], 10)
    }
  }
  if (typeof entry.passive === 'number') out.senses.passivePerception = entry.passive
  if (Array.isArray(entry.languages)) out.languages = entry.languages
  if (entry.cr) out.cr = String(entry.cr?.cr ?? entry.cr)
  for (const k of ['resist','immune','vulnerable','conditionImmune']) {
    if (Array.isArray(entry[k])) {
      // Bedingte Einträge ({ resist: [...], note }) als ihre Schadensarten zeigen.
      out[k] = entry[k].flatMap(x => typeof x === 'string' ? [x]
        : x?.special ? [x.special]
        : (x?.[k] || x?.resist || x?.immune || x?.vulnerable || x?.conditionImmune || []))
        .filter(x => typeof x === 'string' && x)
    }
  }
  for (const k of LISTS) {
    if (Array.isArray(entry[k])) {
      out[k] = entry[k].map(t => ({
        id: `e-${Math.random().toString(36).slice(2, 8)}`,
        name: untagText(t.name || ''),
        text: Array.isArray(t.entries) ? t.entries.filter(x => typeof x === 'string').map(untagText).join('\n\n') : '',
        // Listen/Tabellen im Text kann das Textfeld nicht zeigen — sie bleiben erhalten.
        extra: Array.isArray(t.entries) ? t.entries.filter(x => typeof x !== 'string') : [],
      }))
    }
  }
  out.tokenUrl = entry.tokenUrl || (/^https?:/i.test(entry.token || '') ? entry.token : '')
  out.disposition = entry.disposition || 'hostile'
  if (Array.isArray(entry.entries)) {
    const strings = entry.entries.filter(e => typeof e === 'string')
    out.description = strings.join('\n\n')
  }
  return out
}

export function creatureEntryFromDraft(draft, init, entry) {
  const fresh = {
    name: draft.name.trim() || 'Unbenannte Kreatur',
    source: draft.source.trim() || 'HB',
    size: [draft.size],
    type: draft.typeTags.length > 0 ? { type: draft.type, tags: draft.typeTags } : draft.type,
    alignment: draft.alignment,
    ac: [draft.acFrom ? { ac: draft.ac, from: draft.acFrom.split(',').map(s => s.trim()).filter(Boolean) } : draft.ac],
    hp: { average: draft.hpAvg, formula: draft.hpFormula },
    speed: Object.fromEntries(Object.entries(draft.speed).filter(([, v]) => v > 0)),
    str: draft.abilities.str, dex: draft.abilities.dex, con: draft.abilities.con,
    int: draft.abilities.int, wis: draft.abilities.wis, cha: draft.abilities.cha,
    cr: draft.cr,
    _localMeta: draft._localMeta,
  }
  const out = fresh
  if (draft.speed.walk === 0 && Object.values(draft.speed).every(v => v === 0)) out.speed = { walk: 0 }
  if (Object.keys(draft.save).length > 0) out.save = draft.save
  if (Object.keys(draft.skill).length > 0) out.skill = draft.skill
  // senses
  const senseStrings = []
  for (const k of ['darkvision','blindsight','tremorsense','truesight']) {
    if (draft.senses[k] > 0) senseStrings.push(`${k} ${draft.senses[k]} ft.`)
  }
  if (senseStrings.length) out.senses = senseStrings
  if (draft.senses.passivePerception) out.passive = draft.senses.passivePerception
  if (draft.languages.length > 0) out.languages = draft.languages
  for (const k of ['resist','immune','vulnerable','conditionImmune']) {
    if (draft[k].length > 0) out[k] = draft[k]
  }
  for (const k of LISTS) {
    const arr = draft[k].filter(t => t.name.trim() || t.text.trim() || t.extra?.length)
    if (arr.length > 0) {
      out[k] = arr.map(t => ({
        name: tagText(t.name || 'Unbenannt'),
        entries: [
          ...(t.text ? t.text.split(/\n\n+/).map(s => tagText(s.trim())).filter(Boolean) : []),
          ...(t.extra || []),
        ],
      }))
    }
  }
  if (draft.description.trim()) {
    out.entries = draft.description.split(/\n\n+/).map(s => s.trim()).filter(Boolean)
  }
  if (draft.tokenUrl) out.tokenUrl = draft.tokenUrl
  if (draft.disposition && draft.disposition !== 'hostile') out.disposition = draft.disposition

  // Alles, was der Editor nicht kennt, vom Original übernehmen; unveränderte
  // Bereiche original lassen (Zauberblöcke, bedingte Resistenzen, Mehrfach-AC …).
  const orig = entry || {}
  const result = { ...orig }
  for (const k of MANAGED) delete result[k]
  Object.assign(result, out)
  const groups = [
    [['size'], draft.size !== init.size],
    [['type'], draft.type !== init.type || !same(draft.typeTags, init.typeTags)],
    [['alignment'], !same(draft.alignment, init.alignment)],
    [['ac'], draft.ac !== init.ac || draft.acFrom !== init.acFrom],
    [['hp'], draft.hpAvg !== init.hpAvg || draft.hpFormula !== init.hpFormula],
    [['speed'], !same(draft.speed, init.speed)],
    [['save'], !same(draft.save, init.save)],
    [['skill'], !same(draft.skill, init.skill)],
    [['senses'], !same({ ...draft.senses, passivePerception: 0 }, { ...init.senses, passivePerception: 0 })],
    [['passive'], draft.senses.passivePerception !== init.senses.passivePerception],
    [['languages'], !same(draft.languages, init.languages)],
    [['cr'], draft.cr !== init.cr],
    ...['resist','immune','vulnerable','conditionImmune'].map(k => [[k], !same(draft[k], init[k])]),
    ...LISTS.map(k => [[k], !same(listSig(draft[k]), listSig(init[k]))]),
    [['entries'], draft.description !== init.description],
  ]
  for (const [keys, changed] of groups) {
    if (changed || !entry) continue
    for (const k of keys) {
      if (orig[k] !== undefined) result[k] = orig[k]
      else delete result[k]
    }
  }
  return result
}
