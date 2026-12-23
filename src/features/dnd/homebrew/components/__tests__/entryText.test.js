import { describe, it, expect } from 'vitest'
import { entriesToText, textToEntries } from '../editors/entryText'

describe('entryText', () => {
  it('macht aus „- "-Zeilen eine Liste und zurück', () => {
    const entries = textToEntries('You gain:\n- a sword\n- a shield\n\nAfterwards you rest.')
    expect(entries).toEqual(['You gain:', { type: 'list', items: ['a sword', 'a shield'] }, 'Afterwards you rest.'])
    expect(entriesToText(entries)).toBe('You gain:\n\n- a sword\n- a shield\n\nAfterwards you rest.')
    expect(textToEntries(entriesToText(entries))).toEqual(entries)
  })

  it('lässt Text ohne Listen und andere Blöcke wie bisher', () => {
    const table = { type: 'table', rows: [['1', 'x']] }
    const named = { type: 'list', style: 'list-hang', items: ['a'] }
    const text = entriesToText(['Eins', table, named])
    expect(textToEntries(text)).toEqual(['Eins', table, named])
    expect(textToEntries('-5 to hit\nzweite Zeile')).toEqual(['-5 to hit\nzweite Zeile'])
  })
})
