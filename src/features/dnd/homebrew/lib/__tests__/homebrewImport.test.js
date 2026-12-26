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
  })
})
