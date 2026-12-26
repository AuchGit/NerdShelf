import { describe, it, expect, vi } from 'vitest'

const mock = vi.hoisted(() => ({ store: {} }))

vi.mock('../../../character-builder/lib/supabase', () => ({
  supabase: {
    storage: {
      from: () => ({
        upload: async () => ({ error: null }),
        getPublicUrl: (path) => ({ data: { publicUrl: `https://cdn.test/${path}` } }),
      }),
    },
  },
}))
vi.mock('../homebrewStore', () => ({
  listOwnHomebrew: async (kind) => mock.store[kind] || [],
  saveHomebrew: async (kind, e) => {
    mock.store[kind] = [...(mock.store[kind] || []).filter((x) => x.name !== e.name), e]
    return e
  },
}))

const { importHomebrewEntries } = await import('../homebrewImport')

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGBgAAAABQABpfZFQAAAAABJRU5ErkJggg=='

describe('importHomebrewEntries', () => {
  it('lädt Bilder hoch und behält sie, wenn eine neue Fassung keins mitbringt', async () => {
    const grimm = { name: 'Grimm', source: 'TEST', cr: '1' }
    const stein = { name: 'Salzstein', source: 'TEST', type: 'G' }
    const first = await importHomebrewEntries({ entries: [
      { kind: 'creatures', entry: { ...grimm, token: PNG } },
      { kind: 'items', entry: { ...stein, image: PNG } },
    ] })
    expect(first).toMatchObject({ created: 2, updated: 0, failed: [] })
    const url = mock.store.creatures[0].tokenUrl
    expect(url).toMatch(/^https:\/\/cdn\.test\/homebrew\/tokens\/[0-9a-f]{40}\.png$/)
    expect(mock.store.items[0].imageUrl).toMatch(/^https:\/\/cdn\.test\/homebrew\/items\//)

    // Dieselben Einträge noch einmal, ohne Bilder (z. B. aus dem homebrew-Block einer Karte).
    const again = await importHomebrewEntries({ entries: [
      { kind: 'creatures', entry: { ...grimm, cr: '2' } },
      { kind: 'items', entry: { ...stein } },
    ] })
    expect(again).toMatchObject({ created: 0, updated: 2 })
    expect(mock.store.creatures[0]).toMatchObject({ cr: '2', tokenUrl: url })
    expect(mock.store.items[0].imageUrl).toMatch(/^https:\/\/cdn\.test\/homebrew\/items\//)

    // Ein neues Bild ersetzt das alte.
    await importHomebrewEntries({ entries: [{ kind: 'creatures', entry: { ...grimm, token: 'https://example.test/neu.webp' } }] })
    expect(mock.store.creatures[0].tokenUrl).toBe('https://example.test/neu.webp')
    // Die Datei kann sich nicht selbst als Bildquelle ausgeben.
    expect(mock.store.creatures[0]._fileImage).toBe('https://example.test/neu.webp')
  })

  it('behält ein im Editor eingesetztes eigenes Bild, auch wenn die Datei ein neues mitbringt', async () => {
    const mara = { name: 'Mara', source: 'TEST' }
    await importHomebrewEntries({ entries: [{ kind: 'creatures', entry: { ...mara, token: 'https://example.test/claude-1.png' } }] })
    // Im Editor ein eigenes Bild eingesetzt (der Editor lässt _fileImage stehen).
    mock.store.creatures = mock.store.creatures.map((e) => (e.name === 'Mara' ? { ...e, tokenUrl: 'https://cdn.test/eigenes.png' } : e))
    await importHomebrewEntries({ entries: [{ kind: 'creatures', entry: { ...mara, cr: '3', token: 'https://example.test/claude-2.png', _fileImage: 'x' } }] })
    const m = mock.store.creatures.find((e) => e.name === 'Mara')
    expect(m).toMatchObject({ cr: '3', tokenUrl: 'https://cdn.test/eigenes.png', _fileImage: 'https://example.test/claude-2.png' })
    // Bild entfernt: dann kommt das aus der Datei wieder.
    mock.store.creatures = mock.store.creatures.map((e) => (e.name === 'Mara' ? { ...e, tokenUrl: '' } : e))
    await importHomebrewEntries({ entries: [{ kind: 'creatures', entry: { ...mara, token: 'https://example.test/claude-3.png' } }] })
    expect(mock.store.creatures.find((e) => e.name === 'Mara').tokenUrl).toBe('https://example.test/claude-3.png')
  })
})
