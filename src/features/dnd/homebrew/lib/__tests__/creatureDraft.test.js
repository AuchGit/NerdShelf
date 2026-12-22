import { describe, it, expect } from 'vitest'
import { creatureDraftFromEntry, creatureEntryFromDraft } from '../creatureDraft'

// Importierter NPC mit allem, was das Formular nicht kennt.
const IMPORTED = {
  name: 'Kultführer', source: 'FOLTERKELLER',
  size: ['M'], type: { type: 'humanoid', tags: ['human'] }, alignment: ['C', 'E'],
  ac: [{ ac: 12 }, { ac: 15, condition: 'with {@spell mage armor}', braces: true }],
  hp: { average: 33, formula: '6d8 + 6' }, speed: { walk: 30 },
  str: 10, dex: 14, con: 12, int: 11, wis: 13, cha: 16,
  cr: { cr: '2', lair: '3' },
  resist: [{ resist: ['bludgeoning', 'piercing'], note: 'from nonmagical attacks', cond: true }],
  action: [{ name: 'Dolch', entries: ['{@atk mw,rw} {@hit 4} to hit, reach 5 ft. or range 20/60 ft., one target. {@h}4 ({@damage 1d4 + 2}) piercing damage.'] }],
  trait: [{ name: 'Dunkle Gabe', entries: ['Einmal am Tag:', { type: 'list', items: ['Heilung', 'Furcht'] }] }],
  spellcasting: [{ name: 'Spellcasting', type: 'spellcasting', spells: { 0: { spells: ['{@spell light}'] } } }],
  tokenUrl: 'https://example.org/kult.webp', disposition: 'neutral',
  environment: ['underdark'],
  _localMeta: { id: 'x1' },
}

describe('Kreatur-Editor: Entwurf', () => {
  it('zeigt Angriffe lesbar, Listen bleiben als Extra', () => {
    const d = creatureDraftFromEntry(IMPORTED)
    expect(d.action[0].text).toBe('Melee or Ranged Weapon Attack: +4 to hit, reach 5 ft. or range 20/60 ft., one target. Hit: 4 (1d4 + 2) piercing damage.')
    expect(d.trait[0].extra).toEqual([{ type: 'list', items: ['Heilung', 'Furcht'] }])
    expect(d.cr).toBe('2')
    expect(d.resist).toEqual(['bludgeoning', 'piercing'])
    expect(d.tokenUrl).toBe('https://example.org/kult.webp')
    expect(d.disposition).toBe('neutral')
  })

  it('Speichern ohne Änderung gibt den Eintrag unverändert zurück', () => {
    const init = creatureDraftFromEntry(IMPORTED)
    const draft = creatureDraftFromEntry(IMPORTED)
    expect(creatureEntryFromDraft(draft, init, IMPORTED)).toEqual(IMPORTED)
  })

  it('Änderung an einer Stelle lässt den Rest unangetastet', () => {
    const init = creatureDraftFromEntry(IMPORTED)
    const draft = { ...creatureDraftFromEntry(IMPORTED), hpAvg: 40 }
    draft.action = [{ ...draft.action[0], text: draft.action[0].text.replace('+4', '+5') }]
    const out = creatureEntryFromDraft(draft, init, IMPORTED)
    expect(out.hp).toEqual({ average: 40, formula: '6d8 + 6' })
    expect(out.action[0].entries[0]).toBe('{@atk mw,rw} {@hit 5} to hit, reach 5 ft. or range 20/60 ft., one target. {@h}4 ({@damage 1d4 + 2}) piercing damage.')
    expect(out.ac).toEqual(IMPORTED.ac)
    expect(out.cr).toEqual(IMPORTED.cr)
    expect(out.resist).toEqual(IMPORTED.resist)
    expect(out.trait).toEqual(IMPORTED.trait)
    expect(out.spellcasting).toEqual(IMPORTED.spellcasting)
    expect(out.environment).toEqual(['underdark'])
    expect(out.tokenUrl).toBe('https://example.org/kult.webp')
    expect(out.disposition).toBe('neutral')
  })

  it('geänderter Text mit Liste: Text getaggt, Liste bleibt', () => {
    const init = creatureDraftFromEntry(IMPORTED)
    const draft = creatureDraftFromEntry(IMPORTED)
    draft.trait = [{ ...draft.trait[0], text: 'Einmal am Tag, DC 13:' }]
    const out = creatureEntryFromDraft(draft, init, IMPORTED)
    expect(out.trait[0].entries).toEqual(['Einmal am Tag, {@dc 13}:', { type: 'list', items: ['Heilung', 'Furcht'] }])
  })

  it('neue Kreatur aus dem Formular: Angriffe würfelbar, Haltung feindlich weggelassen', () => {
    const init = creatureDraftFromEntry(null)
    const draft = { ...creatureDraftFromEntry(null), name: 'Wache', action: [{ id: 'a', name: 'Speer', text: 'Melee Weapon Attack: +3 to hit, reach 5 ft., one target. Hit: 4 (1d6 + 1) piercing damage.' }] }
    const out = creatureEntryFromDraft(draft, init, null)
    expect(out.name).toBe('Wache')
    expect(out.action[0].entries[0]).toBe('{@atk mw} {@hit 3} to hit, reach 5 ft., one target. {@h}4 ({@damage 1d6 + 1}) piercing damage.')
    expect(out.disposition).toBeUndefined()
    expect(out.hp).toEqual({ average: 10, formula: '2d8 + 2' })
  })

  it('Speichern alter Einträge ohne Tags macht sie würfelbar, sobald der Text angefasst wird', () => {
    const old = { name: 'Alt', source: 'HB', action: [{ name: 'Biss', entries: ['Melee Weapon Attack: +5 to hit, reach 5 ft., one target. Hit: 7 (1d10 + 2) piercing damage.'] }] }
    const init = creatureDraftFromEntry(old)
    const draft = creatureDraftFromEntry(old)
    draft.action = [{ ...draft.action[0], name: 'Biss!' }]
    const out = creatureEntryFromDraft(draft, init, old)
    expect(out.action[0].entries[0]).toContain('{@hit 5}')
  })
})
