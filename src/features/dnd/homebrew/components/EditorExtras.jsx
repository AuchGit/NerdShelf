// EditorExtras — sitzt in jedem Homebrew-Editor über den Speichern-Knöpfen:
//   • Prüfliste: dieselben Prüfungen wie beim Speichern, aber live — man
//     sieht sofort, ob der Eintrag im Builder und im VTT ankommt.
//   • „Wie im Spiel ansehen": die Anzeige aus Sheet bzw. VTT (nachgeladen).
import { lazy, Suspense, useState } from 'react'
import { validationCounts } from '../lib/homebrewValidate'

const GamePreview = lazy(() => import('./GamePreview'))

export default function EditorExtras({ kind, entry, withPreview = true }) {
  const [preview, setPreview] = useState(false)
  const { list } = validationCounts(kind, entry)
  return (
    <div style={X.wrap}>
      <div style={X.head}>
        <span style={X.label}>Prüfliste</span>
        {withPreview && (
          <button type="button" style={preview ? X.btnOn : X.btn} onClick={() => setPreview(p => !p)}
            title="Zeigt den Eintrag so, wie er im Charakter-Sheet bzw. im VTT erscheint">
            {preview ? 'Spiel-Vorschau ausblenden' : 'Wie im Spiel ansehen'}
          </button>
        )}
      </div>
      {list.length === 0 ? (
        <div style={X.ok}>Alles in Ordnung — der Eintrag taucht im Charakter-Builder, auf dem Sheet und im VTT auf.</div>
      ) : (
        <ul style={X.list}>
          {list.map((v, i) => (
            <li key={i} style={v.level === 'error' ? X.err : X.warn}>
              <b>{v.level === 'error' ? 'Fehler' : 'Hinweis'}:</b> {v.msg}
            </li>
          ))}
        </ul>
      )}
      {withPreview && preview && (
        <div style={{ marginTop: 10 }}>
          <Suspense fallback={<div style={X.ok}>Vorschau wird geladen …</div>}>
            <GamePreview kind={kind} entry={entry} />
          </Suspense>
        </div>
      )}
    </div>
  )
}

const X = {
  wrap: { marginTop: 14, padding: '10px 12px', borderRadius: 10, border: '1px solid #252a35', background: '#171a21' },
  head: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 6 },
  label: { fontSize: 10, fontWeight: 700, color: '#9aa3b4', textTransform: 'uppercase', letterSpacing: 0.7 },
  btn: { padding: '4px 12px', borderRadius: 6, fontSize: 12, cursor: 'pointer', fontFamily: 'inherit',
    background: 'transparent', color: '#9aa3b4', border: '1px solid #2a3040' },
  btnOn: { padding: '4px 12px', borderRadius: 6, fontSize: 12, cursor: 'pointer', fontFamily: 'inherit',
    background: 'rgba(122,162,247,0.12)', color: '#7aa2f7', border: '1px solid #7aa2f7' },
  ok: { fontSize: 12, color: '#4ade80' },
  list: { margin: 0, paddingLeft: 18, fontSize: 12, lineHeight: 1.5 },
  err: { color: '#f7768e' },
  warn: { color: '#e0af68' },
}
