// Filter „Abenteuer" für Listen mit Homebrew (Homebrew-Seite, Journal,
// Charakter-Erstellung). Erscheint nur, wenn mindestens ein Eintrag einem
// Abenteuer zugeordnet ist. Zustand: lib/useAdventureFilter.js.
import { NONE } from '../lib/homebrewTags'

/** Auswahlfeld zu useAdventureFilter; nichts, solange kein Eintrag ein Abenteuer hat. */
export default function AdventureFilter({ filter, style, prefix = 'Abenteuer' }) {
  if (!filter.options.length) return null
  return (
    <select value={filter.value || ''} onChange={(e) => filter.set(e.target.value)} style={style} title="Nur Einträge eines Abenteuers zeigen">
      <option value="">{prefix}: Alle</option>
      {filter.options.map((o) => <option key={o.value} value={o.value}>{o.value} ({o.count})</option>)}
      {filter.hasNone && <option value={NONE}>Ohne Abenteuer</option>}
    </select>
  )
}
