import { describe, it, expect } from 'vitest'
import {
  normalizeAdventures, mergeAdventures, categoryOf, withTags, tagCounts, matchesAdventure, matchesCategory, adventuresOf, NONE, MAX_ADVENTURES,
} from '../homebrewTags'
import { parseHomebrewFile, buildHomebrewFile, addAdventure } from '../homebrewFile'
import { validateHomebrew } from '../homebrewValidate'

describe('Abenteuer und Kategorie', () => {
  it('bereinigt Abenteuer-Angaben', () => {
    expect(normalizeAdventures('  Die  dreizehnte Glocke ')).toEqual(['Die dreizehnte Glocke'])
    expect(normalizeAdventures(['A', 'a', '', null, 3, 'B'])).toEqual(['A', 'B'])
    expect(normalizeAdventures(undefined)).toEqual([])
    expect(normalizeAdventures(Array.from({ length: 20 }, (_, i) => `A${i}`))).toHaveLength(MAX_ADVENTURES)
    expect(mergeAdventures(['A'], 'B', 'a')).toEqual(['A', 'B'])
  })

  it('nimmt bei Handouts ihr Feld „category"', () => {
    expect(categoryOf('handouts', { category: 'Akt 1', kategorie: 'x' })).toBe('Akt 1')
    expect(categoryOf('handouts', { kategorie: 'Briefe' })).toBe('Briefe')
    expect(categoryOf('creatures', { category: 'G', kategorie: 'Bosse' })).toBe('Bosse')
    expect(categoryOf('feats', { category: 'G' })).toBe('') // Talent-Art, keine eigene Kategorie
  })

  it('schreibt Felder und lässt leere weg', () => {
    expect(withTags('items', { name: 'X', abenteuer: ['A'], kategorie: 'K' }, { abenteuer: [], kategorie: '' })).toEqual({ name: 'X' })
    expect(withTags('handouts', { name: 'B', kategorie: 'alt' }, { kategorie: 'Akt 2' })).toEqual({ name: 'B', category: 'Akt 2' })
    expect(withTags('feats', { name: 'T', category: 'G' }, { kategorie: 'Kampf' })).toEqual({ name: 'T', category: 'G', kategorie: 'Kampf' })
    // Nur angegebene Felder werden angefasst.
    expect(withTags('items', { name: 'X', kategorie: 'K' }, { abenteuer: 'A' })).toEqual({ name: 'X', kategorie: 'K', abenteuer: ['A'] })
  })

  it('filtert und zählt', () => {
    const list = [{ abenteuer: ['A', 'B'], kategorie: 'Bosse' }, { abenteuer: 'a' }, {}]
    expect(list.filter((e) => matchesAdventure(e, 'A'))).toHaveLength(2)
    expect(list.filter((e) => matchesAdventure(e, NONE))).toEqual([{}])
    expect(list.filter((e) => matchesAdventure(e, ''))).toHaveLength(3)
    expect(list.filter((e) => matchesCategory('creatures', e, 'bosse'))).toHaveLength(1)
    expect(list.filter((e) => matchesCategory('creatures', e, NONE))).toHaveLength(2)
    expect(tagCounts(list, adventuresOf)).toEqual([{ value: 'A', count: 2 }, { value: 'B', count: 1 }])
  })
})

describe('Homebrew-Dateien mit Abenteuer', () => {
  const file = {
    format: 'nerdshelf-homebrew', version: 2, abenteuer: 'Die dreizehnte Glocke',
    _meta: { sources: [{ json: 'DREIZEHN' }] },
    monster: [{ name: 'Glöckner', kategorie: ' Kupferau ', abenteuer: ['Nebenabenteuer'] }],
    item: [{ name: 'Glockenseil', type: 'G' }],
    handout: [{ name: 'Brief', body: 'x', kategorie: 'Akt 1' }],
  }

  it('übernimmt „abenteuer" der Datei für alle Einträge', () => {
    const { entries } = parseHomebrewFile(file)
    const by = Object.fromEntries(entries.map((e) => [e.entry.name, e.entry]))
    expect(by['Glöckner']).toMatchObject({ abenteuer: ['Nebenabenteuer', 'Die dreizehnte Glocke'], kategorie: 'Kupferau' })
    expect(by.Glockenseil.abenteuer).toEqual(['Die dreizehnte Glocke'])
    expect(by.Brief).toMatchObject({ category: 'Akt 1' })
    expect(by.Brief.kategorie).toBeUndefined()
  })

  it('bleibt beim Export erhalten und meldet keine Hinweise', () => {
    const { entries } = parseHomebrewFile(file)
    const byKind = {}
    for (const { kind, entry } of entries) (byKind[kind] ||= []).push(entry)
    const again = parseHomebrewFile(buildHomebrewFile(byKind, { name: 'X' }))
    expect(again.entries.find((e) => e.entry.name === 'Glöckner').entry.kategorie).toBe('Kupferau')
    expect(again.entries.find((e) => e.entry.name === 'Glockenseil').entry.abenteuer).toEqual(['Die dreizehnte Glocke'])
    expect(validateHomebrew(file).warnings || []).toEqual([])
  })

  it('addAdventure ordnet jede Liste zu, auch Teile von Subklassen', () => {
    const out = addAdventure({ monster: [{ name: 'A', abenteuer: 'Alt' }], subclassFeature: [{ name: 'F' }], name: 'Datei' }, 'Neu')
    expect(out.monster[0].abenteuer).toEqual(['Alt', 'Neu'])
    expect(out.subclassFeature[0].abenteuer).toEqual(['Neu'])
    expect(out.name).toBe('Datei')
    expect(addAdventure({ monster: [] }, '  ')).toEqual({ monster: [] })
  })
})
