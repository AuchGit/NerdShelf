import { describe, it, expect } from 'vitest'
import { convertFoundry, isFoundryExport } from '../convert/foundry'

// Gekürzter Export aus Foundry (dnd5e 3.x): Goblin mit Waffe, Fernkampf, Merkmal.
const GOBLIN_V3 = {
  name: 'Goblin',
  type: 'npc',
  img: 'systems/dnd5e/tokens/humanoid/Goblin.webp',
  prototypeToken: { disposition: -1, texture: { src: 'systems/dnd5e/tokens/humanoid/Goblin.webp' } },
  system: {
    abilities: { str: { value: 8 }, dex: { value: 14 }, con: { value: 10 }, int: { value: 10 }, wis: { value: 8 }, cha: { value: 8 } },
    attributes: {
      ac: { flat: 15, calc: 'flat' },
      hp: { value: 7, max: 7, formula: '2d6' },
      movement: { walk: 30, units: 'ft' },
      senses: { darkvision: 60, units: 'ft' },
    },
    details: { alignment: 'Neutral Evil', type: { value: 'humanoid', subtype: 'Goblinoid' }, cr: 0.25, biography: { value: '<p>Kleine, gemeine Wesen.</p>' } },
    traits: { size: 'sm', languages: { value: ['common', 'goblin'] }, di: { value: [] }, ci: { value: [] } },
    skills: { ste: { value: 2, ability: 'dex' }, prc: { value: 0 } },
  },
  items: [
    { name: 'Scimitar', type: 'weapon', system: {
      description: { value: '' }, activation: { type: 'action', cost: 1 }, actionType: 'mwak',
      damage: { parts: [['1d6 + @mod', 'slashing']] }, range: { value: 5, units: 'ft' }, properties: ['fin', 'lgt'], proficient: true,
    } },
    { name: 'Shortbow', type: 'weapon', system: {
      description: { value: '' }, activation: { type: 'action' }, actionType: 'rwak',
      damage: { parts: [['1d6 + @mod', 'piercing']] }, range: { value: 80, long: 320, units: 'ft' },
    } },
    { name: 'Nimble Escape', type: 'feat', system: {
      description: { value: '<p>The goblin can take the Disengage or Hide action as a bonus action on each of its turns.</p>' },
      activation: { type: 'bonus' },
    } },
    { name: 'Leather Armor', type: 'equipment', system: { type: { value: 'light' }, armor: { value: 11 }, equipped: true } },
  ],
}

// Neuerer Stand (dnd5e 4.x): Aktivitäten statt actionType, Platzhalter im Text.
const ORC_V4 = {
  name: 'Ork-Krieger',
  type: 'npc',
  prototypeToken: { disposition: 0, texture: { src: 'worlds/meine/tokens/ork.png' } },
  system: {
    abilities: { str: { value: 16, proficient: 1 }, dex: { value: 12 }, con: { value: 16 }, int: { value: 7 }, wis: { value: 11 }, cha: { value: 10 } },
    attributes: { ac: { calc: 'default' }, hp: { value: 15, max: 15, formula: '2d8+6' }, movement: { walk: 30 }, spellcasting: 'cha' },
    details: { alignment: 'chaotic evil', type: { value: 'humanoid', subtype: 'orc' }, cr: 1 },
    traits: { size: 'med', languages: { value: ['common', 'orc'] }, dr: { value: ['poison'] } },
    skills: {},
  },
  items: [
    { name: 'Greataxe', type: 'weapon', system: {
      description: { value: '<p><em>Melee Attack Roll:</em> [[/attack extended]]. <em>Hit:</em> [[/damage extended]]</p>' },
      type: { value: 'martialM' }, properties: ['hvy', 'two'],
      damage: { base: { number: 1, denomination: 12, types: ['slashing'] } }, range: { reach: 5, units: 'ft' },
      activities: { a1: { type: 'attack', activation: { type: 'action' }, attack: { type: { value: 'melee', classification: 'weapon' } }, damage: { includeBase: true, parts: [] } } },
    } },
    { name: 'Kriegsschrei', type: 'feat', system: {
      description: { value: '' },
      uses: { max: 1, recovery: [{ period: 'recharge', formula: '5' }] },
      activities: { b1: { type: 'save', activation: { type: 'action' }, save: { ability: ['wis'], dc: { calculation: '', formula: '12' } }, damage: { parts: [] } } },
    } },
    { name: 'Scale Mail', type: 'equipment', system: { type: { value: 'medium' }, armor: { value: 14, dex: 2 } } },
  ],
}

describe('Foundry VTT', () => {
  it('erkennt Exporte', () => {
    expect(isFoundryExport(GOBLIN_V3)).toBe(true)
    expect(isFoundryExport([GOBLIN_V3, ORC_V4])).toBe(true)
    expect(isFoundryExport({ name: 'x', monster: [] })).toBe(false)
  })

  it('NPC aus dnd5e 3.x', () => {
    const { entries, warnings } = convertFoundry(GOBLIN_V3)
    expect(warnings).toEqual([])
    const g = entries[0].entry
    expect(entries[0].kind).toBe('creatures')
    expect(g).toMatchObject({
      name: 'Goblin', size: ['S'], type: { type: 'humanoid', tags: ['goblinoid'] }, alignment: ['N', 'E'],
      ac: [15], hp: { average: 7, formula: '2d6' }, speed: { walk: 30 }, cr: '1/4',
      skill: { stealth: '+6' }, senses: ['darkvision 60 ft.'], passive: 9, languages: ['Common', 'Goblin'],
      disposition: 'hostile', entries: ['Kleine, gemeine Wesen.'],
    })
    expect(g.action[0]).toEqual({ name: 'Scimitar', entries: ['{@atk mw} {@hit 4} to hit, reach 5 ft., one target. {@h}5 ({@damage 1d6 + 2}) slashing damage.'] })
    expect(g.action[1].entries[0]).toBe('{@atk rw} {@hit 4} to hit, range 80/320 ft., one target. {@h}5 ({@damage 1d6 + 2}) piercing damage.')
    expect(g.bonus[0].name).toBe('Nimble Escape')
    expect(g.token).toBeUndefined()
  })

  it('NPC aus dnd5e 4.x mit Aktivitäten und Foundry-Platzhaltern', () => {
    const { entries, warnings } = convertFoundry(ORC_V4)
    const o = entries[0].entry
    expect(o.save).toEqual({ str: '+5' })
    expect(o.ac).toEqual([{ ac: 15, from: ['scale mail'] }])
    expect(o.resist).toEqual(['poison'])
    expect(o.disposition).toBe('neutral')
    expect(o.action[0].entries).toEqual(['{@atk mw} {@hit 5} to hit, reach 5 ft., one target. {@h}9 ({@damage 1d12 + 3}) slashing damage.'])
    expect(o.action[1].name).toBe('Kriegsschrei {@recharge 5}')
    expect(o.action[1].entries[0]).toBe('Each creature in the area must make a {@dc 12} Wisdom saving throw.')
    expect(warnings.some((w) => w.includes('worlds/meine/tokens/ork.png'))).toBe(true)
  })

  it('Items: Waffe, Rüstung, Trank; Charaktere werden übersprungen', () => {
    const { entries, warnings } = convertFoundry([
      { name: 'Flammenzunge', type: 'weapon', system: { type: { value: 'martialM' }, properties: ['ver'], rarity: 'rare', attunement: 'required',
        damage: { parts: [['1d8 + @mod', 'slashing']], versatile: '1d10 + @mod' }, weight: { value: 3 }, price: { value: 5000, denomination: 'gp' },
        description: { value: '<p>Fügt zusätzlich 2d6 Feuerschaden zu.</p>' } } },
      { name: 'Elfenkettenhemd', type: 'equipment', system: { type: { value: 'medium' }, armor: { value: 13, magicalBonus: 1 }, rarity: 'veryRare' } },
      { name: 'Heiltrank', type: 'consumable', system: { type: { value: 'potion' }, rarity: 'common', description: { value: '<p>Du erhältst 2d4 + 2 Trefferpunkte zurück.</p>' } } },
      { name: 'Held', type: 'character', system: {} },
    ])
    expect(entries.map((e) => e.entry.name)).toEqual(['Flammenzunge', 'Elfenkettenhemd', 'Heiltrank'])
    expect(entries[0].entry).toMatchObject({ type: 'M', weaponCategory: 'martial', property: ['V'], dmg1: '1d8', dmgType: 'S', dmg2: '1d10', rarity: 'rare', reqAttune: true, weight: 3, value: 500000 })
    expect(entries[1].entry).toMatchObject({ type: 'MA', ac: 13, bonusAc: '+1', rarity: 'very rare' })
    expect(entries[2].entry).toMatchObject({ type: 'P', rarity: 'common', entries: ['Du erhältst {@dice 2d4 + 2} Trefferpunkte zurück.'] })
    expect(warnings[0]).toContain('Spielercharakter')
  })
})
