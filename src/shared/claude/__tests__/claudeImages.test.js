// Bilder für Claude: Bestellung annehmen, nacheinander erzeugen, ablegen.
import { describe, it, expect, vi, beforeAll } from 'vitest'

const saved = new Map()
let queueText = ''
const events = []
const gen = vi.fn()

vi.mock('../claudeBridge', () => ({
  CLAUDE_RESULT_EVENT: 'test:claude-result',
  claudeAvailable: () => true,
  claudeImageQueue: async (text) => { if (typeof text === 'string') queueText = text; return queueText },
  saveClaudeImage: async (name, bytes) => { saved.set(name, bytes) },
  setClaudeAppState: () => {},
}))
vi.mock('../../images/imageFile', () => ({ normalizeImage: async (bytes, mime) => ({ bytes, mime }) }))
vi.mock('../../images/imageGen', async (orig) => {
  const real = await orig()
  return { ...real, generateImage: (...a) => gen(...a), getImageServiceKey: () => globalThis.__key || '' }
})

let mod
beforeAll(async () => {
  globalThis.window = { dispatchEvent: (e) => events.push(e.detail) }
  globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail } }
  mod = await import('../claudeImages')
})

const until = async (fn) => {
  for (let i = 0; i < 100; i++) { if (fn()) return; await new Promise((r) => setTimeout(r, 5)) }
  throw new Error('Zeitüberschreitung')
}

describe('Bilder für Claude', () => {
  it('nimmt eine Bestellung an, meldet Fehlerhaftes und erzeugt nacheinander', async () => {
    let release
    gen.mockImplementation(() => new Promise((r) => { release = () => r({ bytes: new Uint8Array(300), mime: 'image/jpeg' }) }))
    const res = await mod.queueClaudeImages({
      stil: 'ink and watercolor',
      bilder: [
        { name: 'Hexe Mara', art: 'portrait', beschreibung: 'old witch, crooked nose' },
        { name: 'Schwert.png', art: 'item', beschreibung: 'rusty sword' },
        { name: 'x', art: 'karte', beschreibung: 'egal' },
        { name: 'leer', art: 'item' },
      ],
    })
    expect(res.ok).toBe(true)
    expect(res.angenommen).toEqual(['hexe-mara.jpg', 'schwert.jpg'])
    expect(res.fehler).toHaveLength(2)
    expect(res.sekundenProBild).toBeGreaterThan(40) // ohne Schlüssel
    expect(mod.isImagePending('Hexe-Mara.jpg')).toBe(true) // Schreibweise wie im Verweis egal
    expect(mod.waitsForImages({ bilder: ['schwert.jpg'] })).toBe(true)
    // Die Datei für Claude trägt den Stand, die App ihre Aufträge.
    const file = JSON.parse(queueText)
    expect(file.bilder.map((b) => b.name)).toEqual(['hexe-mara.jpg', 'schwert.jpg'])
    expect(file.auftraege[0].stil).toBe('ink and watercolor')

    await until(() => release)
    expect(gen.mock.calls[0][0]).toMatchObject({ kind: 'portrait', description: 'old witch, crooked nose', key: '' })
    release(); release = null
    await until(() => saved.has('hexe-mara.jpg') && release)
    expect(mod.getClaudeImages().offen).toBe(1)
    release()
    await until(() => saved.has('schwert.jpg') && mod.getClaudeImages().offen === 0)
    expect(mod.isImagePending('schwert.jpg')).toBe(false)
    expect(JSON.parse(queueText).bilder).toEqual([])
    await until(() => events.length)
    expect(events.at(-1).text).toMatch(/2 Bilder/)
  })

  it('abgelehnter Schlüssel: weiter ohne Schlüssel, mit Hinweis', async () => {
    globalThis.__key = 'sk_test'
    const { ImageGenError } = await import('../../images/imageGen')
    gen.mockReset()
    gen.mockImplementationOnce(async () => { throw new ImageGenError('Schlüssel abgelehnt.', 'KEY') })
    gen.mockImplementation(async () => ({ bytes: new Uint8Array(300), mime: 'image/jpeg' }))
    const res = await mod.queueClaudeImages({ bilder: [{ name: 'wirt', art: 'portrait', beschreibung: 'jolly innkeeper' }] })
    expect(res.schluessel).toBe(true)
    await until(() => saved.has('wirt.jpg'))
    expect(gen.mock.calls[0][0].key).toBe('sk_test')
    expect(gen.mock.calls[1][0].key).toBeUndefined()
    expect(mod.getClaudeImages().schluesselProblem).toMatch(/abgelehnt/)
    // Anderer Schlüssel gespeichert: Hinweis weg.
    globalThis.__key = 'sk_neu'
    mod.imageKeyChanged()
    expect(mod.getClaudeImages().schluesselProblem).toBeNull()
  })

  it('gescheiterte Bilder blockieren nichts', async () => {
    const { ImageGenError } = await import('../../images/imageGen')
    gen.mockReset()
    gen.mockImplementation(async () => { throw new ImageGenError('Bilddienst meldet Fehler 400.', 'HTTP') })
    await mod.queueClaudeImages({ bilder: [{ name: 'karte-alt', art: 'handout', beschreibung: 'old map' }] })
    await until(() => mod.getClaudeImages().fehler.length === 1)
    expect(mod.isImagePending('karte-alt.jpg')).toBe(false)
    expect(JSON.parse(queueText).bilder[0]).toMatchObject({ name: 'karte-alt.jpg', status: 'fehler' })
  })
})
