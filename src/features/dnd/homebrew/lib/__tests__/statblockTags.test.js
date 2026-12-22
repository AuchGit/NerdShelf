import { describe, it, expect } from 'vitest'
import { tagText, untagText, tagCreature, tagSpell } from '../statblockTags'

describe('tagText', () => {
  it('macht einen Angriff wie bei offiziellen Monstern würfelbar', () => {
    expect(tagText('Melee Weapon Attack: +4 to hit, reach 5 ft., one target. Hit: 5 (1d6 + 2) slashing damage.'))
      .toBe('{@atk mw} {@hit 4} to hit, reach 5 ft., one target. {@h}5 ({@damage 1d6 + 2}) slashing damage.')
  })
  it('Fernkampf, Nah-oder-Fern, negativer Bonus', () => {
    expect(tagText('Ranged Weapon Attack: -1 to hit')).toBe('{@atk rw} {@hit -1} to hit')
    expect(tagText('Melee or Ranged Weapon Attack: +4 to hit')).toBe('{@atk mw,rw} {@hit 4} to hit')
  })
  it('2024-Schreibweise', () => {
    expect(tagText('Melee Attack Roll: +4, reach 5 ft. Hit: 5 (1d6 + 2) Slashing damage.'))
      .toBe('{@atkr m} {@hit 4}, reach 5 ft. {@h}5 ({@damage 1d6 + 2}) Slashing damage.')
  })
  it('DC, Aufladung, Heilung als dice, W20 bleibt', () => {
    expect(tagText('must succeed on a DC 13 Dexterity saving throw')).toBe('must succeed on a {@dc 13} Dexterity saving throw')
    expect(tagText('Fire Breath (Recharge 5–6)')).toBe('Fire Breath {@recharge 5}')
    expect(tagText('Bite (Recharge 6)')).toBe('Bite {@recharge}')
    expect(tagText('regains 2d4 + 2 hit points')).toBe('regains {@dice 2d4 + 2} hit points')
    expect(tagText('roll a d20 and 1d20')).toBe('roll a d20 and 1d20')
  })
  it('zwei Würfel hintereinander, Unicode-Minus', () => {
    expect(tagText('takes 2d6 + 1d4 fire damage')).toBe('takes {@damage 2d6} + {@damage 1d4} fire damage')
    expect(tagText('Hit: 3 (1d6 − 1) piercing damage')).toBe('{@h}3 ({@damage 1d6 - 1}) piercing damage')
  })
  it('deutsche Statblöcke', () => {
    expect(tagText('Nahkampf-Waffenangriff: +4 zum Treffen, Reichweite 1,5 m, ein Ziel. Treffer: 5 (1W6 + 2) Hiebschaden.'))
      .toBe('{@atk mw} {@hit 4} zum Treffen, Reichweite 1,5 m, ein Ziel. {@h}5 ({@damage 1d6 + 2}) Hiebschaden.')
    expect(tagText('SG 12 Geschicklichkeit')).toBe('{@dc 12} Geschicklichkeit')
  })
  it('ändert bereits getaggten Text nicht', () => {
    const official = '{@atk mw} {@hit 4} to hit, reach 5 ft., one target. {@h}5 ({@damage 1d6 + 2}) bludgeoning damage plus {@condition prone}.'
    expect(tagText(official)).toBe(official)
    expect(tagText(tagText('Hit: 5 (1d6 + 2) slashing damage.'))).toBe(tagText('Hit: 5 (1d6 + 2) slashing damage.'))
  })
  it('nur Würfel bei attacks=false', () => {
    expect(tagText('DC 13; 3d6 fire damage', { attacks: false })).toBe('DC 13; {@damage 3d6} fire damage')
  })
})

describe('untagText', () => {
  const official = [
    '{@atk mw} {@hit 4} to hit, reach 5 ft., one target. {@h}5 ({@damage 1d6 + 2}) bludgeoning damage.',
    '{@atk mw,rw} {@hit 4} to hit, reach 5 ft. or range 20/60 ft., one target. {@h}4 ({@damage 1d4 + 2}) piercing damage.',
    '{@atkr m} {@hit 4}, reach 5 ft. {@h}5 ({@damage 1d6 + 2}) Slashing damage.',
    'Each creature must make a {@dc 13} Dexterity saving throw, taking 10 ({@damage 3d6}) fire damage.',
    'The mage casts {@spell fire bolt} and regains {@dice 2d4 + 2} hit points.',
    'Fire Breath {@recharge 5}',
  ]
  it('lesbar für den Editor', () => {
    expect(untagText(official[0])).toBe('Melee Weapon Attack: +4 to hit, reach 5 ft., one target. Hit: 5 (1d6 + 2) bludgeoning damage.')
    expect(untagText(official[4])).toBe('The mage casts {@spell fire bolt} and regains 2d4 + 2 hit points.')
  })
  it('hin und zurück verlustfrei', () => {
    for (const s of official) expect(tagText(untagText(s))).toBe(s)
  })
  it('lässt unbekannte Tags stehen', () => {
    expect(untagText('{@dice d20} {@damage 1d6|Bonus}')).toBe('{@dice d20} {@damage 1d6|Bonus}')
  })
})

describe('tagCreature / tagSpell', () => {
  it('Aktionen, Namen und Zauber-Kopfzeile', () => {
    const m = tagCreature({
      name: 'Grimm',
      action: [{ name: 'Keule', entries: ['Melee Weapon Attack: +4 to hit, reach 5 ft., one target. Hit: 5 (1d6 + 2) bludgeoning damage.'] }],
      trait: [{ name: 'Atem (Recharge 5–6)', entries: [{ type: 'list', items: ['DC 12 save or 2d6 fire damage'] }] }],
      spellcasting: [{ name: 'Spellcasting', headerEntries: ['spell save DC 13, +5 to hit with spell attacks'] }],
    })
    expect(m.action[0].entries[0]).toContain('{@hit 4}')
    expect(m.trait[0].name).toBe('Atem {@recharge 5}')
    expect(m.trait[0].entries[0].items[0]).toBe('{@dc 12} save or {@damage 2d6} fire damage')
    expect(m.spellcasting[0].headerEntries[0]).toBe('spell save {@dc 13}, {@hit 5} to hit with spell attacks')
  })
  it('Zauber-Schaden würfelbar, Rest bleibt', () => {
    const sp = tagSpell({ name: 'X', entries: ['Each target takes 3d6 fire damage.'], entriesHigherLevel: [{ type: 'entries', entries: ['+1d6 per level'] }] })
    expect(sp.entries[0]).toBe('Each target takes {@damage 3d6} fire damage.')
    expect(sp.entriesHigherLevel[0].entries[0]).toBe('+{@dice 1d6} per level')
  })
})
