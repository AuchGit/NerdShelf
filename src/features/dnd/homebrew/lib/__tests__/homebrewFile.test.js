import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  isHomebrewFile, parseHomebrewFile, buildHomebrewFile, describeCounts, findByRef, HomebrewFileError,
} from '../homebrewFile'

describe('isHomebrewFile', () => {
  it('NerdShelf-Format und 5etools-Listen', () => {
    expect(isHomebrewFile({ format: 'nerdshelf-homebrew' })).toBe(true)
    expect(isHomebrewFile({ _meta: {}, monster: [] })).toBe(true)
    expect(isHomebrewFile({ format: 'nerdshelf-map', monster: [] })).toBe(false)
    expect(isHomebrewFile([])).toBe(false)
    expect(isHomebrewFile({ foo: 1 })).toBe(false)
  })
})

describe('parseHomebrewFile', () => {
  const file = {
    format: 'nerdshelf-homebrew',
    name: 'Folterkeller',
    _meta: { sources: [{ json: 'FOLTER', full: 'Der Folterkeller' }] },
    monster: [
      { name: 'Wärter', hp: { average: 11 }, cr: '1/2', token: 'data:image/png;base64,AAAA', disposition: 'Friendly', _localMeta: { id: 'x' } },
      { name: 'Ohne Token', token: 'kein-bild', disposition: 'böse' },
      { name: 'Wärter' },
      { hp: 3 },
    ],
    item: [{ name: 'Brecheisen', source: 'PHB', type: 'G' }, { name: 'Kopie', _copy: { name: 'Rope' } }],
    spell: 'kaputt',
    deity: [{ name: 'Henker-Gott' }],
  }
  const res = parseHomebrewFile(file)

  it('übernimmt gültige Einträge mit Standard-Quelle aus _meta', () => {
    expect(res.name).toBe('Folterkeller')
    expect(res.counts).toEqual({ creatures: 2, items: 1 })
    const w = res.entries.find((e) => e.entry.name === 'Wärter').entry
    expect(w).toMatchObject({ source: 'FOLTER', disposition: 'friendly', token: 'data:image/png;base64,AAAA' })
    expect(w._localMeta).toBeUndefined()
    expect(res.entries.find((e) => e.entry.name === 'Brecheisen').entry.source).toBe('PHB')
  })

  it('meldet, was nicht passt', () => {
    const w = res.warnings.join('\n')
    expect(w).toMatch(/token muss/)
    expect(w).toMatch(/disposition „böse"/)
    expect(w).toMatch(/doppelt/)
    expect(w).toMatch(/ohne Namen/)
    expect(w).toMatch(/_copy/)
    expect(w).toMatch(/„spell" ist keine Liste/)
    expect(w).toMatch(/Nicht importiert.*deity/)
  })

  it('leere Datei ist ein Fehler', () => {
    expect(() => parseHomebrewFile({ format: 'nerdshelf-homebrew' })).toThrow(HomebrewFileError)
  })

  it('Zusammenfassung', () => {
    expect(describeCounts(res.counts)).toBe('2 NPCs/Monster, 1 Items')
  })
})

describe('Zauber-Klassen', () => {
  it('5etools fromClassList wird zur Namensliste', () => {
    const r = parseHomebrewFile({ spell: [{ name: 'X', level: 1, classes: { fromClassList: [{ name: 'Wizard', source: 'PHB' }, { name: 'Wizard', source: 'XPHB' }] } }] })
    expect(r.entries[0].entry.classes).toEqual(['Wizard'])
  })
})

describe('buildHomebrewFile', () => {
  it('ohne interne Felder, nur belegte Listen, wieder einlesbar', () => {
    const f = buildHomebrewFile({ creatures: [{ name: 'A', source: 'HB', _localMeta: { id: 1 } }], items: [] }, { name: 'X' })
    expect(f).toEqual({ format: 'nerdshelf-homebrew', version: 2, name: 'X', monster: [{ name: 'A', source: 'HB' }] })
    expect(parseHomebrewFile(f).entries).toHaveLength(1)
  })
})

describe('findByRef', () => {
  const list = [{ name: 'Goblin', source: 'MM' }, { name: 'Goblin', source: 'XMM' }, { name: 'Ork', source: 'MM' }]
  it('Name, Name|Quelle, Groß-/Kleinschreibung', () => {
    expect(findByRef('goblin', list).source).toBe('MM')
    expect(findByRef('Goblin|xmm', list).source).toBe('XMM')
    expect(findByRef('Goblin|PHB', list)).toBeNull()
    expect(findByRef('Drache', list)).toBeNull()
  })
})

describe('docs/homebrew-format/vorlage.nsbrew', () => {
  it('ist eine gültige Homebrew-Datei ohne Hinweise und zeigt jede Art', () => {
    const raw = readFileSync(fileURLToPath(new URL('../../../../../../docs/homebrew-format/vorlage.nsbrew', import.meta.url)), 'utf8')
    const res = parseHomebrewFile(JSON.parse(raw))
    expect(res.warnings).toEqual([])
    for (const k of ['creatures', 'items', 'spells', 'spelllists', 'backgrounds', 'races', 'classes', 'subclasses',
      'features', 'feats', 'optionalfeatures', 'handouts']) {
      expect(res.counts[k], k).toBeGreaterThan(0)
    }
  })
})
