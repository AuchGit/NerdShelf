// PasteBox — „Text einfügen → Felder ausfüllen" über dem Editor.
//
// Regeltext aus PDF, Website oder Chat hineinkopieren; das Programm füllt
// daraus die Felder des Editors (Name, Grad, Reichweite, Voraussetzung,
// Features mit Stufe …). Kreaturen und Items laufen über die Statblock-
// Erkennung, alles andere über die Regeltext-Erkennung. Was nicht sicher
// erkannt wird, landet im Beschreibungstext.
import { useState } from 'react'
import { parseRulesText } from '../lib/convert/rulesText'
import { parseStatblockText } from '../lib/convert/statblockText'

function parse(kind, text) {
  if (kind === 'creatures' || kind === 'items') {
    const res = parseStatblockText(text)
    const hit = res.entries.find(e => e.kind === kind)
    if (!hit) {
      const other = res.entries[0]?.kind
      return { entry: null, warnings: other ? [`Das sieht nach ${other === 'items' ? 'einem Item' : 'einer Kreatur'} aus — bitte im passenden Tab einfügen.`] : res.warnings }
    }
    return { entry: hit.entry, warnings: res.warnings }
  }
  return parseRulesText(kind, text)
}

const EXAMPLE = {
  spells: 'Name\n2nd-level evocation\nCasting Time: 1 action\nRange: 60 feet\nComponents: V, S\nDuration: Instantaneous\nText …',
  feats: 'Name\nGeneral Feat (Prerequisite: Level 4+)\nText …',
  optionalfeatures: 'Name\nEldritch Invocation\nPrerequisite: 5th level Warlock\nText …',
  features: 'Name\n3rd-level Fighter feature\nText …',
  backgrounds: 'Name\nAbility Scores: Strength, Constitution, Wisdom\nFeat: Tough\nSkill Proficiencies: Athletics, Survival\nText …',
  races: 'Name\nSize: Medium\nSpeed: 30 feet\nDarkvision. Text …\nTrait-Name. Text …',
  subclasses: 'Name\nMonk Subclass\nEinleitung …\nLevel 3: Feature-Name\nText …',
  classes: 'Name\nHit Die: d10\nSaving Throws: Strength, Constitution\nLevel 1: Feature-Name\nText …',
  spelllists: 'Listenname\nCantrips: Fire Bolt, Light\n1st level: Burning Hands, Shield',
  creatures: 'Name\nMedium humanoid, neutral evil\nArmor Class 15\nHit Points 27 (5d8 + 5)\n…',
  items: 'Name\nWondrous item, rare (requires attunement)\nText …',
}

export default function PasteBox({ kind, onApply }) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [result, setResult] = useState(null)

  function apply() {
    const res = parse(kind, text)
    if (!res.entry || !Object.keys(res.entry).length) {
      setResult({ ok: false, warnings: res.warnings?.length ? res.warnings : ['Nichts erkannt.'] })
      return false
    }
    onApply(res.entry)
    setResult({ ok: true, count: Object.keys(res.entry).length, warnings: res.warnings || [] })
    setText('')
    return true
  }

  if (!open) {
    return (
      <div style={B.closedRow}>
        <button type="button" style={B.openBtn} onClick={() => { setOpen(true); setResult(null) }}
          title="Regeltext aus PDF, Website oder Chat einfügen — die Felder werden daraus ausgefüllt">
          Text einfügen → Felder ausfüllen
        </button>
        {result?.ok && (
          <span style={B.done}>{result.count} Felder übernommen — bitte kurz prüfen.
            {result.warnings.length > 0 && <span style={B.warnInline}> {result.warnings.join(' ')}</span>}
          </span>
        )}
      </div>
    )
  }
  return (
    <div style={B.wrap}>
      <div style={B.head}>
        <b style={{ fontSize: 13 }}>Text einfügen → Felder ausfüllen</b>
        <button type="button" style={B.x} onClick={() => setOpen(false)} aria-label="Schließen">×</button>
      </div>
      <div style={B.hint}>
        Kopiere den ganzen Eintrag hier hinein, englisch oder deutsch. Erkannte Angaben überschreiben die
        Felder darunter, der Rest landet im Beschreibungstext. Am besten zuerst einfügen, dann nachbessern.
      </div>
      <textarea value={text} onChange={e => setText(e.target.value)} rows={8} style={B.area}
        placeholder={EXAMPLE[kind] || 'Text …'} autoFocus />
      {result && !result.ok && (
        <ul style={B.warnList}>{result.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
      )}
      <div style={B.row}>
        <button type="button" style={B.applyBtn} disabled={!text.trim()} onClick={() => { if (apply()) setOpen(false) }}>
          Felder ausfüllen
        </button>
        <button type="button" style={B.cancelBtn} onClick={() => setOpen(false)}>Abbrechen</button>
      </div>
    </div>
  )
}

const B = {
  closedRow: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 10 },
  openBtn: {
    padding: '6px 14px', borderRadius: 8, fontSize: 12, cursor: 'pointer', fontFamily: 'inherit',
    background: 'transparent', color: '#7aa2f7', border: '1px dashed #7aa2f7',
  },
  done: { fontSize: 12, color: '#4ade80' },
  warnInline: { color: '#e0af68' },
  wrap: { marginBottom: 12, padding: 14, borderRadius: 12, border: '1px solid #7aa2f7', background: '#141824' },
  head: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4, color: '#e6e8ee' },
  x: { background: 'transparent', border: 'none', color: '#9aa3b4', fontSize: 18, cursor: 'pointer' },
  hint: { fontSize: 12, color: '#9aa3b4', marginBottom: 8 },
  area: {
    width: '100%', boxSizing: 'border-box', padding: '8px 10px', fontSize: 12, background: '#0f1115', color: '#e6e8ee',
    border: '1px solid #2a3040', borderRadius: 6, fontFamily: 'ui-monospace, Consolas, monospace', resize: 'vertical',
  },
  warnList: { margin: '6px 0 0', paddingLeft: 18, fontSize: 12, color: '#e0af68' },
  row: { display: 'flex', gap: 8, marginTop: 8 },
  applyBtn: {
    padding: '6px 14px', borderRadius: 8, fontSize: 12, cursor: 'pointer', fontFamily: 'inherit', fontWeight: 700,
    background: '#7aa2f7', color: '#111', border: '1px solid #7aa2f7',
  },
  cancelBtn: {
    padding: '6px 14px', borderRadius: 8, fontSize: 12, cursor: 'pointer', fontFamily: 'inherit',
    background: 'transparent', color: '#9aa3b4', border: '1px solid #2a3040',
  },
}
