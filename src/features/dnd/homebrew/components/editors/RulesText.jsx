// RulesText — Textfeld mit Knöpfen für die Regel-Schreibweise.
//
// Statt {@damage 2d6} oder {@spell Fireball} von Hand zu tippen: Text
// markieren, Knopf drücken. Zauber, Zustände, Items und Kreaturen kommen
// aus einer Suchliste (dieselben Daten wie im Charakter-Builder, eigenes
// Homebrew eingeschlossen). Im Markdown-Modus (Handouts) gibt es die
// passenden Knöpfe für **fett**, Überschriften, Listen und Zitate.
//
// Zwei Arten der Anbindung:
//   • value/onChange      — das Feld hält einen String (Beschreibung o. ä.)
//   • entries/onEntries   — das Feld bearbeitet direkt ein entries[]-Array
// Das Feld merkt sich den getippten Text selbst: Leerzeilen am Ende, neue
// Absätze und Listen gehen beim Tippen nicht verloren, auch wenn der
// gespeicherte Wert sie (noch) nicht enthält.
import { useId, useRef, useState } from 'react'
import { entriesToText, textToEntries } from './entryText'
import { CONDITIONS } from '../../../character-builder/lib/conditions'
import { loadSpellList, loadItemIndex, loadCreatureList } from '../../../character-builder/lib/dataLoader'

const asEntries = (t) => JSON.stringify(textToEntries(t))
const identity = (t) => t

// Quellen, die 5etools-Tags ohne „|Quelle" annehmen.
const DEFAULT_SRC = { spell: 'PHB', item: 'DMG', creature: 'MM' }

const PICKERS = {
  spell: { label: 'Zauber', tag: 'spell', load: () => loadSpellList('5e') },
  condition: { label: 'Zustand', tag: 'condition', load: async () => CONDITIONS.map(c => ({ name: c.label })) },
  item: { label: 'Item', tag: 'item', load: () => loadItemIndex('5e') },
  creature: { label: 'Kreatur', tag: 'creature', load: () => loadCreatureList('5e') },
}
const _lists = {}
function loadNames(kind) {
  if (!_lists[kind]) {
    _lists[kind] = Promise.resolve(PICKERS[kind].load()).then((list) => {
      const seen = new Set()
      const out = []
      for (const x of Array.isArray(list) ? list : []) {
        if (!x?.name) continue
        const key = `${x.name}|${x.source || ''}`.toLowerCase()
        if (seen.has(key)) continue
        seen.add(key)
        out.push({ name: x.name, source: x.source || '' })
      }
      return out.sort((a, b) => a.name.localeCompare(b.name))
    }).catch(() => [])
  }
  return _lists[kind]
}

const RULE_BUTTONS = [
  { k: 'b', label: 'B', title: 'Fett: {@b Text}', wrap: ['{@b ', '}'], ph: 'Text', bold: true },
  { k: 'i', label: 'I', title: 'Kursiv: {@i Text}', wrap: ['{@i ', '}'], ph: 'Text', italic: true },
  { k: 'dice', label: 'Würfel', title: 'Würfelbar: {@dice 1d6}', wrap: ['{@dice ', '}'], ph: '1d6' },
  { k: 'damage', label: 'Schaden', title: 'Schadenswurf: {@damage 2d6} — im Sheet und VTT anklickbar', wrap: ['{@damage ', '}'], ph: '2d6' },
  { k: 'hit', label: 'Treffer', title: 'Angriffsbonus: {@hit 5}', wrap: ['{@hit ', '}'], ph: '5' },
  { k: 'dc', label: 'DC', title: 'Schwierigkeitsgrad: {@dc 13}', wrap: ['{@dc ', '}'], ph: '13' },
]
const MD_BUTTONS = [
  { k: 'b', label: 'B', title: 'Fett: **Text**', wrap: ['**', '**'], ph: 'Text', bold: true },
  { k: 'i', label: 'I', title: 'Kursiv: *Text*', wrap: ['*', '*'], ph: 'Text', italic: true },
  { k: 'h', label: 'Überschrift', title: 'Zeile als Überschrift: ## Text', prefix: '## ' },
  { k: 'q', label: 'Zitat', title: 'Zeile als Zitat: > Text', prefix: '> ' },
]

export default function RulesText({
  value, onChange, entries, onEntries, normalize,
  markdown = false, rows = 4, placeholder, style, title,
}) {
  const entriesMode = typeof onEntries === 'function'
  const external = entriesMode ? entriesToText(entries) : String(value ?? '')
  const norm = normalize || (entriesMode ? asEntries : identity)
  const [local, setLocal] = useState(external)
  // Solange der getippte Text dasselbe bedeutet wie der gespeicherte Wert,
  // bleibt er stehen; kommt von außen etwas anderes, wird das angezeigt.
  const shown = norm(local) === norm(external) ? local : external
  const ref = useRef(null)
  const uid = useId().replace(/:/g, '')
  const [picker, setPicker] = useState(null)
  const [names, setNames] = useState([])
  const [query, setQuery] = useState('')

  function commitText(next) {
    setLocal(next)
    if (entriesMode) onEntries(textToEntries(next))
    else onChange?.(next)
  }

  function replaceSelection(build) {
    const el = ref.current
    const s = el ? el.selectionStart : shown.length
    const e = el ? el.selectionEnd : shown.length
    const { text, from, to } = build(s, e)
    commitText(text)
    requestAnimationFrame(() => {
      if (!ref.current) return
      ref.current.focus()
      ref.current.setSelectionRange(from, to)
    })
  }

  function wrap([before, after], ph) {
    replaceSelection((s, e) => {
      const sel = shown.slice(s, e) || ph
      return { text: shown.slice(0, s) + before + sel + after + shown.slice(e), from: s + before.length, to: s + before.length + sel.length }
    })
  }

  // Ganze Zeilen der Auswahl mit einem Präfix versehen (Liste, Überschrift, Zitat).
  function prefixLines(prefix) {
    replaceSelection((s, e) => {
      const lineStart = s > 0 ? shown.lastIndexOf('\n', s - 1) + 1 : 0
      let lineEnd = shown.indexOf('\n', e)
      if (lineEnd < 0) lineEnd = shown.length
      const block = shown.slice(lineStart, lineEnd).split('\n')
        .map(l => (l.startsWith(prefix) ? l : prefix + l)).join('\n')
      return { text: shown.slice(0, lineStart) + block + shown.slice(lineEnd), from: lineStart, to: lineStart + block.length }
    })
  }

  async function openPicker(kind) {
    if (picker === kind) { setPicker(null); return }
    setPicker(kind)
    setQuery('')
    setNames([])
    setNames(await loadNames(kind))
  }

  function insertPicked() {
    const q = query.trim()
    if (!q) return
    const p = PICKERS[picker]
    const hit = names.find(n => n.name.toLowerCase() === q.toLowerCase())
    const name = hit?.name || q
    const src = hit?.source && hit.source !== DEFAULT_SRC[p.tag] && picker !== 'condition' ? `|${hit.source}` : ''
    const tag = `{@${p.tag} ${name}${src}}`
    replaceSelection((s, e) => ({ text: shown.slice(0, s) + tag + shown.slice(e), from: s + tag.length, to: s + tag.length }))
    setPicker(null)
  }

  const buttons = markdown ? MD_BUTTONS : RULE_BUTTONS
  const listId = `rt-${uid}-${picker}`
  return (
    <div style={R.wrap}>
      <div style={R.bar} role="toolbar" aria-label="Text-Knöpfe">
        {buttons.map(b => (
          <button key={b.k} type="button" title={b.title} style={{ ...R.btn, ...(b.bold ? R.bold : null), ...(b.italic ? R.italic : null) }}
            onMouseDown={e => e.preventDefault()}
            onClick={() => (b.prefix ? prefixLines(b.prefix) : wrap(b.wrap, b.ph))}>{b.label}</button>
        ))}
        <button type="button" title="Markierte Zeilen als Liste (- am Zeilenanfang)" style={R.btn}
          onMouseDown={e => e.preventDefault()} onClick={() => prefixLines('- ')}>Liste</button>
        {!markdown && (
          <>
            <span style={R.sep} />
            {Object.entries(PICKERS).map(([k, p]) => (
              <button key={k} type="button" title={`${p.label} aus der Liste einfügen ({@${p.tag} Name}) — im Sheet mit Info beim Drüberfahren`}
                style={picker === k ? R.btnOn : R.btn} onMouseDown={e => e.preventDefault()}
                onClick={() => openPicker(k)}>{p.label} …</button>
            ))}
          </>
        )}
      </div>
      {picker && (
        <div style={R.pick}>
          <input autoFocus list={listId} value={query} style={R.pickInput}
            placeholder={names.length ? `${PICKERS[picker].label} suchen …` : 'Liste wird geladen …'}
            onChange={e => setQuery(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter') { e.preventDefault(); insertPicked() }
              if (e.key === 'Escape') setPicker(null)
            }} />
          <datalist id={listId}>
            {names.map(n => <option key={`${n.name}|${n.source}`} value={n.name}>{n.source}</option>)}
          </datalist>
          <button type="button" style={R.btn} onClick={insertPicked}>Einfügen</button>
          <button type="button" style={R.btn} onClick={() => setPicker(null)} aria-label="Schließen">×</button>
        </div>
      )}
      <textarea ref={ref} value={shown} rows={rows} placeholder={placeholder} title={title}
        onChange={e => commitText(e.target.value)}
        style={{ ...R.area, ...(style || {}), borderTopLeftRadius: 0, borderTopRightRadius: 0 }} />
    </div>
  )
}

const btn = {
  padding: '3px 8px', borderRadius: 5, fontSize: 11, cursor: 'pointer', fontFamily: 'inherit',
  background: 'transparent', color: '#9aa3b4', border: '1px solid #2a3040', lineHeight: 1.4,
}
const R = {
  wrap: { display: 'flex', flexDirection: 'column', width: '100%' },
  bar: {
    display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center', padding: '5px 6px',
    background: '#12151c', border: '1px solid #2a3040', borderBottom: 'none', borderRadius: '6px 6px 0 0',
  },
  btn,
  btnOn: { ...btn, color: '#7aa2f7', borderColor: '#7aa2f7', background: 'rgba(122,162,247,0.12)' },
  bold: { fontWeight: 800, color: '#e6e8ee' },
  italic: { fontStyle: 'italic', color: '#e6e8ee' },
  sep: { width: 1, alignSelf: 'stretch', background: '#2a3040', margin: '0 2px' },
  pick: {
    display: 'flex', gap: 4, alignItems: 'center', padding: '5px 6px',
    background: '#12151c', borderLeft: '1px solid #2a3040', borderRight: '1px solid #2a3040',
  },
  pickInput: {
    flex: 1, minWidth: 120, padding: '4px 8px', fontSize: 12, background: '#0f1115', color: '#e6e8ee',
    border: '1px solid #2a3040', borderRadius: 5, fontFamily: 'inherit', outline: 'none',
  },
  area: {
    width: '100%', padding: '8px 10px', fontSize: 13, background: '#0f1115', color: '#e6e8ee',
    border: '1px solid #2a3040', borderRadius: 6, fontFamily: 'inherit', outline: 'none', resize: 'vertical',
    boxSizing: 'border-box',
  },
}
