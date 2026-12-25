// Einstellungen → DnD → Claude: Erweiterung für Claude Desktop installieren,
// Stand der Verbindung, Arbeitsordner öffnen, Dateien aus dem Download-Ordner
// abholen (für Claude im Browser oder am Handy).
import { useEffect, useState } from 'react'
import { Button } from '../ui'
import {
  CLAUDE_ASSETS, claudeAvailable, claudeDownloads, claudeStatus, installClaudeExtension, openClaudeFolder, syncClaudeKit,
} from './claudeBridge'

const fmt = (iso) => {
  try { return new Date(iso).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' }) } catch { return iso }
}
const isPhone = () => /Android|iPhone|iPad/i.test(navigator.userAgent || '')

export default function ClaudeSettings() {
  const desktop = claudeAvailable()
  const [status, setStatus] = useState(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)
  const [downloads, setDownloads] = useState(null)

  // Stand laden — und wieder, wenn das Fenster den Fokus zurückbekommt
  // (nach der Installation startet Claude Desktop die Erweiterung).
  useEffect(() => {
    if (!desktop) return undefined
    let alive = true
    const load = () => syncClaudeKit().then(claudeStatus).then(
      (s) => { if (alive) setStatus(s) },
      (e) => { if (alive) setMsg({ type: 'error', text: String(e?.message || e) }) },
    )
    load()
    claudeDownloads().then((d) => { if (alive) setDownloads(d) }, () => {})
    window.addEventListener('focus', load)
    return () => { alive = false; window.removeEventListener('focus', load) }
  }, [desktop])

  async function install() {
    setBusy(true); setMsg(null)
    try {
      const path = await installClaudeExtension()
      setMsg({
        type: 'info',
        text: `Claude Desktop sollte jetzt fragen, ob es die Erweiterung „NerdShelf" installieren soll. Öffnet sich nichts: In Claude Desktop unter Einstellungen → Erweiterungen → Erweiterte Einstellungen auf „Erweiterung installieren…" klicken und diese Datei wählen: ${path}`,
      })
    } catch (e) {
      setMsg({ type: 'error', text: `Konnte die Erweiterung nicht öffnen: ${e?.message || e}` })
    } finally { setBusy(false) }
  }

  const toggleDownloads = (an) => claudeDownloads(an).then(setDownloads, (e) => setMsg({ type: 'error', text: String(e?.message || e) }))

  if (!desktop) {
    return (
      <div style={S.text}>
        Mit der Windows-App von NerdShelf verbindest du Claude Desktop mit NerdShelf: Abenteuer planen, Karten und Homebrew bauen
        lassen und direkt übernehmen. Die Inhalte aktualisieren sich dort mit jedem NerdShelf-Update.
        {!isPhone() && (
          <div style={{ marginTop: 8 }}>
            Ohne Windows-App: <a href={`${CLAUDE_ASSETS}nerdshelf.mcpb`} download="NerdShelf.mcpb">Erweiterung herunterladen</a> und in Claude Desktop öffnen.
            Sie bringt das Kit dieser Version mit, aktualisiert sich aber nicht selbst; fertige Dateien liegen dann
            in Dokumente\NerdShelf\Claude\Eingang und werden von Hand importiert.
          </div>
        )}
      </div>
    )
  }

  const line = !status ? 'Lese Stand…'
    : status.outdated ? 'Verbunden, aber NerdShelf bringt eine neuere Erweiterung mit. Bitte einmal neu installieren.'
      : status.connected ? `Verbunden. ${status.client ? `${status.client}, ` : ''}zuletzt gestartet ${fmt(status.lastStart)}.`
        : 'Noch nicht verbunden.'

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={S.text}>
        Claude Desktop (auch im kostenlosen Plan) wird zur NerdShelf-Werkstatt: Abenteuer planen, Karten und Homebrew bauen,
        prüfen und direkt hierher schicken. NerdShelf bringt Anleitung, Formate und Prüfregeln bei jedem Update auf den neuesten Stand;
        die Erweiterung installierst du nur einmal.
      </div>
      <div style={{ ...S.status, borderColor: status?.connected && !status.outdated ? 'var(--color-success, var(--color-accent))' : 'var(--color-border)' }}>
        {line}
        {status?.kitVersion && <div style={S.small}>Kit {status.kitVersion} · {status.ordner}</div>}
      </div>
      <div style={{ display: 'flex', gap: 'var(--space-2)', flexWrap: 'wrap' }}>
        <Button onClick={install} disabled={busy}>
          {busy ? 'Öffnet…' : status?.connected ? 'Erweiterung neu installieren' : 'Mit Claude Desktop verbinden'}
        </Button>
        <Button variant="secondary" onClick={() => openClaudeFolder().catch((e) => setMsg({ type: 'error', text: String(e?.message || e) }))}>
          Ordner öffnen
        </Button>
        <Button variant="ghost" onClick={() => openClaudeFolder('Bilder').catch(() => {})} title="Eigene Kartenbilder hier ablegen, Claude richtet sie ein">
          Bilder-Ordner
        </Button>
      </div>
      {downloads && (
        <label style={S.check}>
          <input type="checkbox" checked={downloads.an} onChange={(e) => toggleDownloads(e.target.checked)} />
          <span>
            Neue Karten und Homebrew aus dem Download-Ordner übernehmen — für Dateien, die du dir von Claude im Browser oder am
            Handy herunterlädst (.nsmap, .nsbrew). Sie landen im Eingang wie Dateien aus Claude Desktop; die Datei im
            Download-Ordner bleibt liegen.
          </span>
        </label>
      )}
      {msg && <div style={{ ...S.small, color: msg.type === 'error' ? 'var(--color-danger)' : 'var(--color-text-muted)', wordBreak: 'break-word' }}>{msg.text}</div>}
    </div>
  )
}

const S = {
  text: { fontSize: 'var(--fs-xs)', color: 'var(--color-text-muted)', lineHeight: 1.5 },
  status: { padding: '8px 12px', borderRadius: 'var(--radius-md)', background: 'var(--color-bg-sunken)', border: '1px solid var(--color-border)', fontSize: 'var(--fs-sm)' },
  small: { fontSize: 'var(--fs-xs)', color: 'var(--color-text-muted)', marginTop: 4, wordBreak: 'break-all' },
  check: { display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 'var(--fs-xs)', color: 'var(--color-text-muted)', lineHeight: 1.5, cursor: 'pointer' },
}
