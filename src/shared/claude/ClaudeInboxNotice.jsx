// Hinweis unten rechts, wenn Claude Dateien an NerdShelf geschickt hat
// (Eingang im Claude-Arbeitsordner). Homebrew lässt sich von hier aus
// importieren; Karten übernimmt die Spielleitung im Spieltisch. Dateien mit
// Kampagnen-Ziel übernimmt NerdShelf selbst: Homebrew sofort, Karten im
// Cloud-Modus ebenfalls (notfalls im Hintergrund), sonst sobald der Spieltisch
// der Kampagne offen ist — dafür gibt es hier „Spieltisch öffnen".
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button } from '../ui'
import {
  CLAUDE_RESULT_EVENT, claudeAvailable, requestClaudeHomebrewImport, useClaudeAppState, useClaudeInbox,
} from './claudeBridge'

const SEEN_KEY = 'nerdshelf:claudeInboxSeen'
const keyOf = (f) => `${f.name}|${f.modified}`
const loadSeen = () => {
  try { return new Set(JSON.parse(sessionStorage.getItem(SEEN_KEY) || '[]')) } catch { return new Set() }
}

function openTable(navigate, campaignId) {
  const hash = `#/campaign/${campaignId}/vtt`
  if (window.location.pathname.startsWith('/dnd')) window.location.hash = hash.slice(1)
  else if (navigate) navigate({ pathname: '/dnd/', hash })
  else window.location.assign(`/dnd/${hash}`)
}

export default function ClaudeInboxNotice() {
  const navigate = useNavigate()
  const files = useClaudeInbox()
  const app = useClaudeAppState()
  const [seen, setSeen] = useState(loadSeen)
  const [results, setResults] = useState([])
  useEffect(() => {
    const onResult = (e) => setResults((r) => [...r.slice(-3), { id: Date.now() + Math.random(), ...e.detail }])
    window.addEventListener(CLAUDE_RESULT_EVENT, onResult)
    return () => window.removeEventListener(CLAUDE_RESULT_EVENT, onResult)
  }, [])

  if (!claudeAvailable()) return null
  // Mit Ziel: Homebrew übernimmt der Hintergrund-Dienst, Karten der offene
  // Spieltisch — im Cloud-Modus ohne offenen Spieltisch ebenfalls der Hintergrund.
  const auto = (f) => !!f.ziel?.kampagne && (/\.nsbrew$/i.test(f.name) || app.spieltisch === f.ziel.kampagne
    || (app.kartenOhneSpieltisch && !app.spieltisch))
  const fresh = files.filter((f) => !seen.has(keyOf(f)) && !auto(f))
  if (!fresh.length && !results.length) return null

  const dismiss = () => {
    const next = new Set([...seen, ...files.map(keyOf)])
    try { sessionStorage.setItem(SEEN_KEY, JSON.stringify([...next])) } catch { /* egal */ }
    setSeen(next)
    setResults([])
  }
  const brews = fresh.filter((f) => /\.nsbrew$/i.test(f.name))
  const maps = fresh.filter((f) => /\.nsmap$/i.test(f.name) && !f.ziel?.kampagne)
  const waiting = fresh.filter((f) => /\.nsmap$/i.test(f.name) && f.ziel?.kampagne)
  const tables = [...new Map(waiting.map((f) => [f.ziel.kampagne, f.ziel.kampagneName || 'Kampagne'])).entries()]
  const plain = fresh.filter((f) => !waiting.includes(f))

  return (
    <div role="status" style={S.box}>
      <div style={{ fontWeight: 600 }}>Von Claude</div>
      {results.map((r) => <div key={r.id} style={r.error ? S.error : null}>{r.text}</div>)}
      {plain.length > 0 && (
        <ul style={S.list}>
          {plain.slice(0, 5).map((f) => <li key={f.name} style={S.item} title={f.name}>{f.name}</li>)}
          {plain.length > 5 && <li style={S.item}>… und {plain.length - 5} weitere</li>}
        </ul>
      )}
      {maps.length > 0 && (
        <div style={S.muted}>Karten übernimmst du als Spielleitung im Spieltisch unter Karten → Von Claude.</div>
      )}
      {waiting.length > 0 && (
        <div>
          {waiting.slice(0, 3).map((f) => (
            <div key={f.name} style={S.item} title={f.name}>
              Karte „{f.ziel.karteName || f.name.replace(/\.nsmap$/i, '')}" für „{f.ziel.kampagneName || 'Kampagne'}"
            </div>
          ))}
          <div style={S.muted}>
            {app.kartenOhneSpieltisch
              ? 'Kommt automatisch rein, sobald du den offenen Spieltisch schließt oder den dieser Kampagne öffnest.'
              : 'Kommt automatisch rein, sobald du den Spieltisch dieser Kampagne öffnest.'}
          </div>
        </div>
      )}
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap', marginTop: 4 }}>
        <Button size="sm" variant="ghost" onClick={dismiss}>Ausblenden</Button>
        {tables.slice(0, 2).map(([id, name]) => (
          <Button key={id} size="sm" onClick={() => { dismiss(); openTable(navigate, id) }}>
            {tables.length > 1 ? `Spieltisch „${name}"` : 'Spieltisch öffnen'}
          </Button>
        ))}
        {brews.length > 0 && (
          <Button size="sm" onClick={() => { dismiss(); requestClaudeHomebrewImport(navigate) }}>Homebrew importieren</Button>
        )}
      </div>
    </div>
  )
}

const S = {
  box: {
    position: 'fixed', right: 16, bottom: 16, zIndex: 900, width: 320, maxWidth: 'calc(100vw - 32px)',
    display: 'flex', flexDirection: 'column', gap: 6, padding: '12px 14px',
    background: 'var(--color-surface)', color: 'var(--color-text)', border: '1px solid var(--color-accent)',
    borderRadius: 'var(--radius-lg)', boxShadow: 'var(--shadow-lg, 0 8px 32px rgba(0,0,0,0.3))', fontSize: 'var(--fs-sm)',
  },
  list: { margin: 0, paddingLeft: 18 },
  item: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  muted: { color: 'var(--color-text-muted)', fontSize: 'var(--fs-xs, 12px)' },
  error: { color: 'var(--color-danger)' },
}
