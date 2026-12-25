// „Ordnen" über dem Homebrew-Editor: zu welchen Abenteuern ein Eintrag gehört
// (mehrere möglich) und seine eigene Kategorie. Handouts haben ihre Kategorie
// schon im Editor (Feld „Kategorie"), dort nur die Abenteuer.
import { useState } from 'react'
import { MAX_ADVENTURES, mergeAdventures } from '../lib/homebrewTags'

/**
 * @param value   { abenteuer: string[], kategorie: string }
 * @param adventureOptions / categoryOptions  bekannte Werte als Vorschläge
 */
export default function TagBar({ kind, value, onChange, adventureOptions = [], categoryOptions = [] }) {
  const [draft, setDraft] = useState('')
  const list = value.abenteuer || []
  const add = () => {
    const next = mergeAdventures(list, draft)
    if (next.length !== list.length) onChange({ ...value, abenteuer: next })
    setDraft('')
  }
  const remove = (a) => onChange({ ...value, abenteuer: list.filter((x) => x !== a) })
  const free = adventureOptions.filter((o) => !list.some((a) => a.toLowerCase() === o.toLowerCase()))

  return (
    <div style={S.bar}>
      <span style={S.title}>Ordnen</span>
      <div style={S.field}>
        <span style={S.lbl}>Abenteuer</span>
        {list.map((a) => (
          <span key={a} style={S.chip}>
            {a}
            <button type="button" style={S.x} title={`„${a}" entfernen`} onClick={() => remove(a)}>×</button>
          </span>
        ))}
        {list.length < MAX_ADVENTURES && (
          <>
            <input value={draft} onChange={(e) => setDraft(e.target.value)} list="hb-abenteuer-options"
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add() } }}
              onBlur={() => { if (draft.trim()) add() }}
              placeholder={list.length ? 'weiteres …' : 'z. B. Die dreizehnte Glocke'} style={{ ...S.input, width: 190 }} />
            <datalist id="hb-abenteuer-options">{free.map((o) => <option key={o} value={o} />)}</datalist>
          </>
        )}
      </div>
      {kind !== 'handouts' ? (
        <label style={S.field}>
          <span style={S.lbl}>Kategorie</span>
          <input value={value.kategorie || ''} onChange={(e) => onChange({ ...value, kategorie: e.target.value })} list="hb-kategorie-options"
            maxLength={60} placeholder="z. B. Akt 1, Kupferau, Bosse" style={{ ...S.input, width: 170 }} />
          <datalist id="hb-kategorie-options">{categoryOptions.map((o) => <option key={o} value={o} />)}</datalist>
        </label>
      ) : (
        <span style={S.hint}>Kategorie: Feld „Kategorie" im Handout unten</span>
      )}
    </div>
  )
}

const S = {
  bar: {
    display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 16px', marginBottom: 10, padding: '8px 12px',
    background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 10,
  },
  title: { fontWeight: 700, fontSize: 13, color: 'var(--text-secondary)' },
  field: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  lbl: { fontSize: 12, color: 'var(--text-muted)' },
  hint: { fontSize: 11, color: 'var(--text-dim)' },
  chip: {
    display: 'inline-flex', alignItems: 'center', gap: 4, padding: '2px 4px 2px 8px', borderRadius: 999,
    border: '1px solid var(--accent)', color: 'var(--accent)', fontSize: 12, fontWeight: 600,
  },
  x: { background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', fontSize: 14, lineHeight: 1, padding: '0 2px' },
  input: {
    padding: '5px 8px', fontSize: 12, background: 'var(--bg-inset)', color: 'var(--text-primary)',
    border: '1px solid var(--border)', borderRadius: 6, fontFamily: 'inherit',
  },
}
