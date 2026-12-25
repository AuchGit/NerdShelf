// Knopf „Bild erzeugen…" für die Homebrew-Editoren (NSC-Porträt, Gegenstand,
// Handout): Beschreibung eingeben, Bild vom Bilddienst holen, ansehen,
// übernehmen oder noch einmal würfeln. onPick bekommt eine data:-URL (JPEG)
// und lädt sie hoch wie ein selbst gewähltes Bild.
import { useEffect, useRef, useState } from 'react'
import { Button, Modal } from '../ui'
import { DEFAULT_STYLE, IMAGE_KINDS, generateImage, getImageServiceKey, randomSeed } from './imageGen'
import { bytesToDataUrl, normalizeImage } from './imageFile'

const STYLE_LS = 'nerdshelf:imageStyle'
const loadStyle = () => { try { return localStorage.getItem(STYLE_LS) || '' } catch { return '' } }
const saveStyle = (v) => { try { if (v.trim()) localStorage.setItem(STYLE_LS, v.trim()); else localStorage.removeItem(STYLE_LS) } catch { /* egal */ } }

const EXAMPLES = {
  portrait: 'old witch with a crooked nose, green hooded cloak, mischievous smile',
  item: 'rusty longsword with a cracked blue gem in the hilt',
  handout: 'torn treasure map on old parchment, a red X near a waterfall',
}

export default function ImageGenButton({ kind = 'portrait', suggestion = '', onPick, buttonStyle, label = 'Bild erzeugen…', disabled }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" style={buttonStyle} disabled={disabled} onClick={() => setOpen(true)}
        title="Bild über den Bilddienst erzeugen lassen">
        {label}
      </button>
      {open && <ImageGenDialog kind={kind} suggestion={suggestion} onPick={onPick} onClose={() => setOpen(false)} />}
    </>
  )
}

function ImageGenDialog({ kind, suggestion, onPick, onClose }) {
  const [desc, setDesc] = useState(suggestion)
  const [style, setStyle] = useState(loadStyle)
  const [busy, setBusy] = useState(false)
  const [waitUntil, setWaitUntil] = useState(0)
  const [now, setNow] = useState(() => Date.now())
  const [result, setResult] = useState(null) // { url, keyed }
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)
  const abort = useRef(null)
  const size = IMAGE_KINDS[kind] || IMAGE_KINDS.portrait
  const keyed = !!getImageServiceKey()

  useEffect(() => () => abort.current?.abort(), [])
  useEffect(() => {
    if (!waitUntil) return undefined
    const tick = () => setNow(Date.now())
    const first = setTimeout(tick, 0)
    const t = setInterval(tick, 1000)
    return () => { clearTimeout(first); clearInterval(t) }
  }, [waitUntil])

  async function run() {
    if (!desc.trim() || busy) return
    saveStyle(style)
    setBusy(true); setError(null)
    const ctl = new AbortController()
    abort.current = ctl
    try {
      const out = await generateImage(
        { kind, description: desc, style, seed: randomSeed(), key: getImageServiceKey() },
        { signal: ctl.signal, onWait: (ms) => setWaitUntil(Date.now() + ms) },
      )
      setWaitUntil(0)
      const img = await normalizeImage(out.bytes, out.mime, { width: size.width, height: size.height })
      setResult({ url: bytesToDataUrl(img.bytes, img.mime), keyed: out.keyed })
    } catch (e) {
      if (e?.code !== 'ABORT') setError(e?.message || String(e))
    } finally {
      setBusy(false); setWaitUntil(0)
      abort.current = null
    }
  }

  async function take() {
    if (!result) return
    setSaving(true); setError(null)
    try {
      await onPick?.(result.url)
      onClose()
    } catch (e) {
      setError(`Konnte das Bild nicht übernehmen: ${e?.message || e}`)
      setSaving(false)
    }
  }

  const secs = waitUntil ? Math.max(0, Math.ceil((waitUntil - now) / 1000)) : 0
  const runLabel = busy ? (secs ? `Warte auf den Bilddienst… ${secs} s` : 'Erzeuge…') : result ? 'Noch einmal' : 'Erzeugen'

  return (
    <Modal open onClose={() => { if (!saving) onClose() }} title={`Bild erzeugen: ${size.label}`} width={560}
      footer={<>
        <Button variant="ghost" onClick={onClose} disabled={saving}>Abbrechen</Button>
        <Button variant={result ? 'secondary' : 'primary'} onClick={run} disabled={busy || saving || !desc.trim()}>{runLabel}</Button>
        {result && <Button onClick={take} disabled={busy || saving}>{saving ? 'Lädt hoch…' : 'Übernehmen'}</Button>}
      </>}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <label style={S.label}>
          Was soll zu sehen sein? Auf Englisch klappt es am besten: Aussehen, Kleidung, Material, Stimmung — keine Namen, keine Schrift.
          <textarea value={desc} onChange={(e) => setDesc(e.target.value)} rows={3} placeholder={EXAMPLES[kind] || EXAMPLES.portrait}
            style={S.input} autoFocus />
        </label>
        <label style={S.label}>
          Bildstil (optional, bleibt für die nächsten Bilder gespeichert)
          <input value={style} onChange={(e) => setStyle(e.target.value)} placeholder={DEFAULT_STYLE} style={S.input} />
        </label>
        {result && (
          <img src={result.url} alt="Erzeugtes Bild" style={{ alignSelf: 'center', maxWidth: '100%', maxHeight: 360, borderRadius: 8, border: '1px solid var(--color-border)' }} />
        )}
        {error && <div style={{ color: 'var(--color-danger)', fontSize: 'var(--fs-sm)' }}>{error}</div>}
        <div style={S.note}>
          {keyed ? 'Mit deinem Bilddienst-Schlüssel: schnell, ohne Logo.'
            : 'Kostenloser Bilddienst: etwa ein Bild pro Minute, mit kleinem Logo. Schneller und ohne Logo mit eigenem Schlüssel (Einstellungen → DnD → Bilddienst).'}
        </div>
      </div>
    </Modal>
  )
}

const S = {
  label: { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 'var(--fs-xs)', color: 'var(--color-text-muted)' },
  input: {
    width: '100%', padding: '8px 10px', fontSize: 'var(--fs-sm)', fontFamily: 'inherit', resize: 'vertical',
    background: 'var(--color-surface)', color: 'var(--color-text)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)',
  },
  note: { fontSize: 'var(--fs-xs)', color: 'var(--color-text-muted)' },
}
