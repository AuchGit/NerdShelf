import { describe, it, expect } from 'vitest'
import {
  homebrewSpellcastingRules, registerHomebrewSpellcasting, preparedFormulaFrom,
  getSpellcastingInfo, isSpellcaster, getSpellListClass, SPELLCASTING_RULES,
} from '../spellcastingRules'

describe('eigene Zauberklassen', () => {
  it('ohne Zauber-Progression kein Zauberwirker', () => {
    expect(homebrewSpellcastingRules({ name: 'Kerkermeister' }, 'Kerkermeister')).toBeNull()
  })

  it('volle Progression ohne Tabellen: vorbereiten wie die offizielle Vorlage', () => {
    const r = homebrewSpellcastingRules({ name: 'Runenweber', casterProgression: 'full', spellcastingAbility: 'int' }, 'Runenweber')
    expect(r.type).toBe('prepared')
    expect(r.cantripsKnown).toEqual(SPELLCASTING_RULES.Cleric.cantripsKnown)
    expect(r.spellListKey).toBe('Runenweber')
    expect(r.preparedFormula(5, 3)).toBe(8)
  })

  it('eigene Tabellen und Liste einer anderen Klasse', () => {
    const r = homebrewSpellcastingRules({
      name: 'Hexer', casterProgression: 'pact', spellcastingAbility: 'cha',
      cantripProgression: [1, 1, 2], spellsKnownProgression: [2, 3, 4, 5],
      spellListClass: 'Warlock',
    }, 'Hexer')
    expect(r.type).toBe('known')
    expect(r.cantripsKnown[0]).toBe(1)
    expect(r.cantripsKnown[19]).toBe(2) // letzte Angabe gilt weiter
    expect(r.spellsKnown[3]).toBe(5)
    expect(r.spellListKey).toBe('Warlock')
  })

  it('5etools-Formel für vorbereitete Zauber', () => {
    const f = preparedFormulaFrom('<$level$> / 2 + <$wis_mod$>')
    expect(f(5, 3)).toBe(5) // floor(2.5 + 3)
    expect(f(1, -1)).toBe(1) // mindestens 1
  })

  it('registrierte Klasse und Subklasse greifen in getSpellcastingInfo', () => {
    registerHomebrewSpellcasting('Runenweber', { name: 'Runenweber', casterProgression: 'full', preparedSpellsProgression: [4, 5, 6] }, 'Runenweber')
    expect(isSpellcaster('Runenweber')).toBe(true)
    const info = getSpellcastingInfo('Runenweber', 2, 3)
    expect(info.type).toBe('prepared')
    expect(info.maxPrepared).toBe(5)

    // Subklasse einer offiziellen Nicht-Zauberklasse (wie Eldritch Knight)
    registerHomebrewSpellcasting(['Way of the Iron Chain', 'Iron Chain'], {
      name: 'Way of the Iron Chain', casterProgression: '1/3', spellcastingAbility: 'wis',
    }, 'Monk')
    expect(isSpellcaster('Monk')).toBe(false)
    expect(isSpellcaster('Monk', 'Iron Chain')).toBe(true)
    expect(getSpellcastingInfo('Monk', 3, 2, 'Way of the Iron Chain__ALTERLADEN').type).toBe('known')
    expect(getSpellListClass('Monk', 'Iron Chain')).toBe('Monk')
  })

  it('offizielle Klassen bleiben unberührt', () => {
    registerHomebrewSpellcasting('Wizard', { name: 'Wizard', casterProgression: 'half' }, 'Wizard')
    expect(getSpellcastingInfo('Wizard', 1, 3).hasSpellbook).toBe(true)
  })
})
