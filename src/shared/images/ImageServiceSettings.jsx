// Einstellungen → Bilddienst: optionaler eigener Schlüssel für Pollinations.
// Gilt nur auf diesem Gerät (localStorage) und geht nur an den Bilddienst.
import { useState } from 'react'
import { Button, Input } from '../ui'
import { getImageServiceKey, setImageServiceKey } from './imageGen'
import { imageKeyChanged, useClaudeImages } from '../claude/claudeImages'
import { claudeAvailable } from '../claude/claudeBridge'

export default function ImageServiceSettings() {
  const [saved, setSaved] = useState(getImageServiceKey)
  const [value, setValue] = useState(saved)
  const [show, setShow] = useState(false)
  const images = useClaudeImages()
  const dirty = value.trim() !== saved
  const looksWrong = value.trim() && !/^sk_/i.test(value.trim())

  const save = () => {
    setImageServiceKey(value)
    const next = getImageServiceKey()
    setSaved(next)
    setValue(next)
    imageKeyChanged()
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={S.text}>
        Bilder für NSC-Porträts, Gegenstände und Handouts erzeugt NerdShelf über den Bilddienst Pollinations — ohne Konto und
        kostenlos, dann mit kleinem Logo und etwa einem Bild pro Minute. Mit eigenem Schlüssel (kostenloses Konto auf
        enter.pollinations.ai, Schlüssel beginnt mit <code>sk_</code>) werden die Bilder besser, ohne Logo und viel schneller;
        dafür wird Guthaben des Kontos verbraucht (etwa 0,2 Cent pro Bild). Der Schlüssel bleibt auf diesem Gerät.
      </div>
      <div style={{ display: 'flex', gap: 'var(--space-2)', alignItems: 'center' }}>
        <Input
          size="sm" type={show ? 'text' : 'password'} value={value} placeholder="Ohne Schlüssel (kostenlos)"
          autoComplete="off" spellCheck={false} aria-label="Bilddienst-Schlüssel"
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && dirty) save() }}
        />
        <Button size="sm" variant="ghost" onClick={() => setShow((v) => !v)}>{show ? 'Verbergen' : 'Zeigen'}</Button>
        <Button size="sm" onClick={save} disabled={!dirty}>{value.trim() ? 'Speichern' : 'Entfernen'}</Button>
      </div>
      <div style={S.small}>
        {looksWrong ? 'Das sieht nicht nach einem geheimen Schlüssel aus (sk_…). Schlüssel mit pk_ können keine Bilder erzeugen.'
          : saved ? 'Schlüssel gespeichert: Bilder kommen vom besseren Modell.'
            : 'Kein Schlüssel: Bilder kommen vom kostenlosen Dienst.'}
      </div>
      {claudeAvailable() && (images.offen > 0 || images.schluesselProblem) && (
        <div style={S.small}>
          {images.offen > 0 && `Bilder für Claude in Arbeit: ${images.offen} offen.`}
          {images.schluesselProblem && <div style={{ color: 'var(--color-danger)' }}>{images.schluesselProblem}</div>}
        </div>
      )}
    </div>
  )
}

const S = {
  text: { fontSize: 'var(--fs-xs)', color: 'var(--color-text-muted)', lineHeight: 1.5 },
  small: { fontSize: 'var(--fs-xs)', color: 'var(--color-text-muted)' },
}
