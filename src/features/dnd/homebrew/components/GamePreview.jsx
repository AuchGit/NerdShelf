// GamePreview — zeigt einen Homebrew-Eintrag so, wie er im Spiel erscheint:
// Kreaturen als VTT-Statblock, Zauber wie im Zauber-Tab des Sheets, alles
// andere als Feature-Karten des Sheets. Dieselben Bausteine wie dort, damit
// die Vorschau nicht von der echten Anzeige abweicht.
//
// Wird von EditorExtras bei Bedarf nachgeladen (zieht VTT- und Sheet-Code).
import { useState } from 'react'
import { NpcStatblock } from '../../vtt/components/StatblockOverlay'
import { SpellDetails } from '../../character-builder/components/sheet/SpellsTab'
import { ExpandableEntryCard } from '../../character-builder/components/sheet/FeaturesTab'
import EntryRenderer from '../../character-builder/components/ui/EntryRenderer'
import { formatCastingTime, formatRange, formatDuration } from '../../character-builder/lib/dataLoader'
import { itemTypeMeta } from '../../character-builder/lib/sheetUtils'
import { tagCreature, tagEntries } from '../lib/statblockTags'

const arr = (v) => (Array.isArray(v) ? v : [])
const cap = (s) => (s ? String(s).charAt(0).toUpperCase() + String(s).slice(1) : '')
const FEAT_CAT = { O: 'Origin Feat', G: 'General Feat', FS: 'Fighting Style', EB: 'Epic Boon', D: 'Dragonmark' }

// Feature-Karten offen anzeigen; ein Klick klappt zu wie im Sheet.
function Cards({ cards }) {
  const [closed, setClosed] = useState(() => new Set())
  const toggle = (k) => setClosed(prev => {
    const next = new Set(prev)
    if (next.has(k)) next.delete(k); else next.add(k)
    return next
  })
  if (!cards.length) return <div style={P.empty}>Noch kein Text — die Karte bleibt leer.</div>
  return cards.map((c, i) => {
    const key = `c${i}`
    return (
      <ExpandableEntryCard key={key} title={c.title || '(ohne Namen)'} badge={c.badge} entries={c.entries}
        character={null} expandKey={key} isExpanded={!closed.has(key)} onToggle={toggle}
        level={c.level || null} />
    )
  })
}

function prereqText(p) {
  const parts = []
  for (const b of arr(p)) {
    if (typeof b?.level === 'number') parts.push(`Level ${b.level}+`)
    else if (b?.level?.level) parts.push(`${b.level.class?.name || ''} Level ${b.level.level}+`.trim())
    for (const a of arr(b?.ability)) for (const [k, v] of Object.entries(a || {})) parts.push(`${k.toUpperCase()} ${v}+`)
    if (b?.other) parts.push(b.other)
    if (b?.otherSummary?.entry) parts.push(b.otherSummary.entry)
    if (b?.spellcasting || b?.spellcasting2020) parts.push('Spellcasting')
  }
  return parts.join(', ')
}

// Benannte Blöcke („Darkvision. …") werden eigene Karten, der Rest eine Karte.
function splitNamed(entries, fallbackTitle, badge) {
  const loose = []
  const cards = []
  for (const e of arr(entries)) {
    if (e && typeof e === 'object' && e.name && (e.type === 'entries' || !e.type)) cards.push({ title: e.name, entries: arr(e.entries), badge })
    else loose.push(e)
  }
  return loose.length ? [{ title: fallbackTitle, entries: loose, badge }, ...cards] : cards
}

function Chips({ items }) {
  const list = items.filter(Boolean)
  if (!list.length) return null
  return (
    <div style={P.chips}>
      {list.map(([label, value]) => (
        <span key={label} style={P.chip}><span style={P.chipLabel}>{label}: </span>{value}</span>
      ))}
    </div>
  )
}

const speedText = (s) => {
  if (typeof s === 'number') return `${s} ft.`
  if (!s || typeof s !== 'object') return ''
  return Object.entries(s).filter(([, v]) => v).map(([k, v]) => {
    const n = typeof v === 'object' ? v.number : v
    return k === 'walk' ? `${n === true ? 30 : n} ft.` : `${k} ${n === true ? '=' : `${n} ft.`}`
  }).join(', ')
}

const profText = (blocks) => arr(blocks).map(b => {
  if (!b || typeof b !== 'object') return ''
  if (b.choose) return `choose ${b.choose.count || 1} from ${arr(b.choose.from).join(', ')}`
  if (b.anyStandard) return `${b.anyStandard} of your choice`
  return Object.keys(b).filter(k => b[k] === true).map(cap).join(', ')
}).filter(Boolean).join('; ')

// Bild aus dem Speicher (…Url) oder frisch aus einer Datei (data:-URL).
const pic = (v) => (typeof v === 'string' && /^(https?:|data:image\/)/i.test(v) ? v : null)

export default function GamePreview({ kind, entry }) {
  const e = entry || {}
  if (kind === 'creatures') {
    const portrait = pic(e.tokenUrl) || pic(e.token)
    return (
      <div style={P.statPanel}>
        <div style={{ ...P.statHead, display: 'flex', alignItems: 'center', gap: 10 }}>
          {portrait && <img src={portrait} alt="" style={P.portrait} />}
          {e.name || '(ohne Namen)'}
        </div>
        <NpcStatblock m={tagCreature(e)} token={null} />
      </div>
    )
  }
  if (kind === 'spells') {
    const spell = {
      name: e.name, level: e.level ?? 0, school: e.school,
      castingTime: formatCastingTime(e.time), range: formatRange(e.range), duration: formatDuration(e.duration),
      components: e.components || {}, concentration: arr(e.duration).some(d => d?.concentration), ritual: !!e.meta?.ritual,
      entries: tagEntries(arr(e.entries), { attacks: false }), entriesHigherLevel: tagEntries(arr(e.entriesHigherLevel), { attacks: false }),
      source: null,
    }
    return (
      <div style={P.box}>
        <div style={P.title}>{e.name || '(ohne Namen)'}</div>
        <SpellDetails spell={spell} edition="5e" />
      </div>
    )
  }
  if (kind === 'items') {
    const t = itemTypeMeta(e.type)
    const head = [e.wondrous ? 'Wondrous Item' : t.label, e.rarity && e.rarity !== 'none' ? cap(e.rarity) : null]
      .filter(Boolean).join(', ') + (e.reqAttune ? ` (requires attunement${typeof e.reqAttune === 'string' ? ` ${e.reqAttune}` : ''})` : '')
    const image = pic(e.imageUrl) || pic(e.image)
    return (
      <div style={P.box}>
        {image && <img src={image} alt="" style={P.itemImage} />}
        <Chips items={[
          e.ac && ['AC', e.ac], e.dmg1 && ['Damage', `${e.dmg1}${e.dmgType ? ` ${e.dmgType}` : ''}`],
          e.weight && ['Weight', `${e.weight} lb.`], e.value && ['Value', `${e.value / 100} gp`],
        ]} />
        <Cards cards={[{ title: e.name, badge: head, entries: arr(e.entries) }]} />
      </div>
    )
  }
  if (kind === 'feats' || kind === 'optionalfeatures') {
    const pre = prereqText(e.prerequisite)
    const badge = [kind === 'feats' ? FEAT_CAT[e.category] || 'Feat' : arr(e.featureType).join(', '), pre && `Prerequisite: ${pre}`].filter(Boolean).join(' · ')
    return <div style={P.box}><Cards cards={[{ title: e.name, badge, entries: arr(e.entries) }]} /></div>
  }
  if (kind === 'features') {
    return <div style={P.box}><Cards cards={[{ title: e.name, badge: [e.className, e.level ? `Level ${e.level}` : null].filter(Boolean).join(' '), entries: arr(e.entries), level: e.level }]} /></div>
  }
  if (kind === 'races') {
    const size = arr(e.size).map(s => ({ T: 'Tiny', S: 'Small', M: 'Medium', L: 'Large' }[s] || s)).join(' or ')
    return (
      <div style={P.box}>
        <div style={P.title}>{e.name || '(ohne Namen)'}</div>
        <Chips items={[size && ['Size', size], ['Speed', speedText(e.speed) || '30 ft.'], e.darkvision && ['Darkvision', `${e.darkvision} ft.`],
          arr(e.resist).length && ['Resistances', arr(e.resist).filter(r => typeof r === 'string').map(cap).join(', ')]]} />
        <Cards cards={splitNamed(e.entries, e.name, 'Species Trait')} />
      </div>
    )
  }
  if (kind === 'backgrounds') {
    return (
      <div style={P.box}>
        <div style={P.title}>{e.name || '(ohne Namen)'}</div>
        <Chips items={[profText(e.skillProficiencies) && ['Skills', profText(e.skillProficiencies)],
          profText(e.toolProficiencies) && ['Tools', profText(e.toolProficiencies)],
          profText(e.languageProficiencies) && ['Languages', profText(e.languageProficiencies)],
          arr(e.feats).length && ['Feat', arr(e.feats).map(f => Object.keys(f || {})[0]?.split('|')[0]).filter(Boolean).map(cap).join(', ')]]} />
        <Cards cards={splitNamed(e.entries, e.name, 'Background')} />
      </div>
    )
  }
  if (kind === 'classes' || kind === 'subclasses') {
    const feats = arr(kind === 'classes' ? e.classFeatures : e.features).filter(f => f?.name)
      .slice().sort((a, b) => (a.level || 0) - (b.level || 0))
    return (
      <div style={P.box}>
        <div style={P.title}>{e.name || '(ohne Namen)'}{kind === 'subclasses' && e.className ? <span style={P.sub}> · {e.className}</span> : null}</div>
        {kind === 'classes' && <Chips items={[['Hit Die', `d${e.hd?.faces || 8}`], arr(e.proficiency).length && ['Saves', arr(e.proficiency).map(p => String(p).toUpperCase()).join(', ')],
          e.casterProgression && ['Spellcasting', `${e.casterProgression} (${String(e.spellcastingAbility || 'int').toUpperCase()})`]]} />}
        {kind === 'subclasses' && e.casterProgression && <Chips items={[['Spellcasting', `${e.casterProgression} (${String(e.spellcastingAbility || 'int').toUpperCase()})`]]} />}
        {arr(e.entries).length > 0 && <div style={P.intro}><EntryRenderer entries={e.entries} /></div>}
        <Cards cards={feats.map(f => ({ title: f.name, badge: `Level ${f.level || 1}`, entries: arr(f.entries), level: f.level }))} />
      </div>
    )
  }
  if (kind === 'spelllists') {
    return (
      <div style={P.box}>
        <div style={P.title}>{e.name || '(ohne Namen)'}</div>
        <div style={P.chips}>{arr(e.spells).map(s => <span key={s} style={P.chip}>{s}</span>)}</div>
      </div>
    )
  }
  return <div style={P.box}><EntryRenderer entries={arr(e.entries)} /></div>
}

const P = {
  box: { padding: 12, borderRadius: 10, background: 'var(--bg-base, #111)', border: '1px solid var(--border)' },
  statPanel: { maxWidth: 380, borderRadius: 10, overflow: 'hidden', border: '1px solid var(--border)', background: 'var(--bg-elevated)' },
  statHead: { padding: '8px 12px', fontWeight: 700, borderBottom: '1px solid var(--border)' },
  portrait: { width: 48, height: 48, borderRadius: '50%', objectFit: 'cover', flexShrink: 0, border: '1px solid var(--border)' },
  itemImage: { display: 'block', width: 120, height: 120, objectFit: 'cover', borderRadius: 8, border: '1px solid var(--border)', marginBottom: 10 },
  title: { fontSize: 16, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 8 },
  sub: { fontSize: 12, fontWeight: 400, color: 'var(--text-dim)' },
  intro: { fontSize: 13, color: 'var(--text-secondary)', marginBottom: 10 },
  chips: { display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 },
  chip: { fontSize: 12, padding: '3px 8px', borderRadius: 6, border: '1px solid var(--border)', color: 'var(--text-secondary)' },
  chipLabel: { color: 'var(--text-dim)' },
  empty: { fontSize: 12, color: 'var(--text-dim)', fontStyle: 'italic' },
}
