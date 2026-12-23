import { describe, it, expect } from 'vitest'
import { mergeEdited } from '../editMerge'

const MANAGED = ['name', 'ability', 'entries']

describe('mergeEdited', () => {
  const original = {
    name: 'Aschekind',
    ability: [{ choose: { weighted: { from: ['str', 'dex'], weights: [2, 1] } } }],
    entries: ['Text', { type: 'table', rows: [] }],
    resist: ['fire'],
    _localMeta: { id: 'a1' },
  }
  // Was das Formular aus dem Original macht (verliert die 2024-Wahl):
  const initBuilt = { name: 'Aschekind', ability: [{ choose: { from: ['str', 'dex'], amount: 1, count: 3 } }], entries: ['Text'], _localMeta: { id: 'a1' } }

  it('unverändert gespeichert = exakt das Original', () => {
    expect(mergeEdited(original, { ...initBuilt }, initBuilt, MANAGED)).toEqual(original)
  })

  it('nur das geänderte Feld wird ersetzt, der Rest bleibt', () => {
    const built = { ...initBuilt, name: 'Glutkind' }
    const out = mergeEdited(original, built, initBuilt, MANAGED)
    expect(out.name).toBe('Glutkind')
    expect(out.ability).toEqual(original.ability)
    expect(out.entries).toEqual(original.entries)
    expect(out.resist).toEqual(['fire'])
  })

  it('ein im Formular geleertes Feld fällt weg', () => {
    const built = { name: 'Aschekind', entries: ['Text'], _localMeta: { id: 'a1' } }
    const out = mergeEdited(original, built, initBuilt, MANAGED)
    expect(out.ability).toBeUndefined()
  })

  it('neuer Eintrag ohne Original: Ergebnis des Formulars', () => {
    const built = { name: 'Neu', entries: ['x'] }
    expect(mergeEdited(null, built, built, MANAGED)).toEqual(built)
  })

  it('fehlte das Feld im Original und bleibt unberührt, kommt es nicht dazu', () => {
    const orig = { name: 'A' }
    const ib = { name: 'A', ability: [{ str: 0 }] }
    expect(mergeEdited(orig, { ...ib }, ib, MANAGED)).toEqual({ name: 'A' })
  })
})
