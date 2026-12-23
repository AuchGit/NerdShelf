// Hinweis unten rechts, wenn Claude Dateien an NerdShelf geschickt hat
// (Eingang im Claude-Arbeitsordner). Homebrew lässt sich von hier aus
// importieren; Karten übernimmt die Spielleitung im Spieltisch.
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button } from '../ui'
import { claudeAvailable, useClaudeInbox, requestClaudeHomebrewImport } from './claudeBridge'

const SEEN_KEY = 'nerdshelf:claudeInboxSeen'
const keyOf = (f) => `${f.name}|${f.modified}`
const loadSeen = () => {
  try { return new Set(JSON.parse(sessionStorage.getItem(SEEN_KEY) || '[]')) } catch { return new Set() }
}

export default function ClaudeInboxNotice() {
  const navigate = useNavigate()
  const files = useClaudeInbox()
  const [seen, setSeen] = useState(loadSeen)
  if (!claudeAvailable()) return null
  const fresh = files.filter((f) => !seen.has(keyOf(f)))
  if (!fresh.length) return null

  const dismiss = () => {
    const next = new Set([...seen, ...files.map(keyOf)])
    try { sessionStorage.setItem(SEEN_KEY, JSON.stringify([...next])) } catch { /* egal */ }
    setSeen(next)
  }
  const brews = fresh.filter((f) => /\.nsbrew$/i.test(f.name))
  const maps = fresh.filter((f) => /\.nsmap$/i.test(f.name))

  return (
    <div role="status" style={S.box}>
      <div style={{ fontWeight: 600 }}>Von Claude angekommen</div>
      <ul style={S.list}>
        {fresh.slice(0, 5).map((f) => <li key={f.name} style={S.item} title={f.name}>{f.name}</li>)}
        {fresh.length > 5 && <li style={S.item}>… und {fresh.length - 5} weitere</li>}
      </ul>
      {maps.length > 0 && (
        <div style={S.muted}>Karten übernimmst du als Spielleitung im Spieltisch unter Karten → Von Claude.</div>
      )}
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 4 }}>
        <Button size="sm" variant="ghost" onClick={dismiss}>Ausblenden</Button>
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
}
