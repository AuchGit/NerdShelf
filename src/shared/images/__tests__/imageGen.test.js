import { describe, it, expect, beforeEach } from 'vitest'
import {
  buildPrompt, buildImageRequest, imageFileName, generateImage, noteImageRequest, waitBeforeNext,
  FREE_ENDPOINT, KEY_ENDPOINT, KEY_MODEL, FREE_GAP_MS,
} from '../imageGen'

const jpeg = () => new Uint8Array(1000).fill(7)
const res = (status, { type = 'image/jpeg', body = jpeg(), retryAfter } = {}) => ({
  status, ok: status >= 200 && status < 300,
  headers: { get: (h) => (h === 'content-type' ? type : h === 'retry-after' ? (retryAfter ?? null) : null) },
  arrayBuffer: async () => body.buffer,
})

describe('imageGen', () => {
  beforeEach(() => { noteImageRequest(false, 0); noteImageRequest(true, 0) })

  it('baut den Auftrag je Art', () => {
    expect(buildPrompt('portrait', 'an old herbalist woman.', '')).toMatch(/^Fantasy tabletop RPG character portrait.*an old herbalist woman\. detailed digital/)
    expect(buildPrompt('item', 'amber acorn', 'watercolor')).toMatch(/single fantasy RPG item: amber acorn\. watercolor\./)
    expect(buildPrompt('unbekannt', 'x', '')).toMatch(/portrait/)
    expect(buildPrompt('item', 'a'.repeat(2000), '').length).toBeLessThanOrEqual(900)
  })

  it('ohne Schlüssel: freier Dienst, mit Schlüssel: Modell und Kopfzeile', () => {
    const free = buildImageRequest({ kind: 'item', description: 'acorn', seed: 5 })
    expect(free.url.startsWith(FREE_ENDPOINT)).toBe(true)
    expect(free.url).toMatch(/width=768&height=768&seed=5&safe=true/)
    expect(free.headers).toEqual({})
    const keyed = buildImageRequest({ kind: 'handout', description: 'a map', seed: 5, key: ' sk_abc ' })
    expect(keyed.url.startsWith(KEY_ENDPOINT)).toBe(true)
    expect(keyed.url).toContain(`model=${encodeURIComponent(KEY_MODEL)}`)
    expect(keyed.url).toMatch(/width=896&height=640/)
    expect(keyed.headers).toEqual({ Authorization: 'Bearer sk_abc' })
  })

  it('Dateinamen sind schlicht und enden auf .jpg', () => {
    expect(imageFileName('Mother Hesk')).toBe('mother-hesk.jpg')
    expect(imageFileName('Größter Schlüssel.png')).toBe('groesster-schlussel.jpg'.replace('groesster', 'grosster'))
    expect(imageFileName('../x')).toBe('x.jpg')
    expect(imageFileName('***')).toBeNull()
  })

  it('liefert die Bytes und hält den Abstand ohne Schlüssel ein', async () => {
    const waits = []
    const sleep = async (ms) => { waits.push(ms) }
    const r = await generateImage({ kind: 'portrait', description: 'x', seed: 1 }, { fetchImpl: async () => res(200), sleep })
    expect(r.bytes.length).toBe(1000)
    expect(r.mime).toBe('image/jpeg')
    expect(waitBeforeNext(false)).toBeGreaterThan(FREE_GAP_MS - 2000)
    await generateImage({ kind: 'portrait', description: 'y', seed: 2 }, { fetchImpl: async () => res(200), sleep })
    expect(waits[0]).toBeGreaterThan(FREE_GAP_MS - 2000)
  })

  it('wartet bei 429 so lange wie verlangt und versucht es erneut', async () => {
    const waits = []
    let n = 0
    const r = await generateImage({ description: 'x' }, {
      fetchImpl: async () => (n++ === 0 ? res(429, { retryAfter: '30' }) : res(200)),
      sleep: async (ms) => { waits.push(ms) },
    })
    expect(r.bytes.length).toBe(1000)
    expect(waits).toContain(30_000)
  })

  it('meldet einen abgelehnten Schlüssel und Nicht-Bilder', async () => {
    await expect(generateImage({ description: 'x', key: 'sk_x' }, { fetchImpl: async () => res(401), sleep: async () => {} }))
      .rejects.toMatchObject({ code: 'KEY' })
    await expect(generateImage({ description: 'x' }, { fetchImpl: async () => res(200, { type: 'application/json' }), sleep: async () => {} }))
      .rejects.toMatchObject({ code: 'FORMAT' })
  })
})
