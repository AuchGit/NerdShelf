import { describe, it, expect } from 'vitest'
import { parseRulesText } from '../convert/rulesText'

describe('parseRulesText – Zauber', () => {
  it('erkennt einen 2014-Zauber mit höheren Graden', () => {
    const { entry } = parseRulesText('spells', `Ember Lance
2nd-level evocation
Casting Time: 1 action
Range: 60 feet
Components: V, S, M (a pinch of ash)
Duration: Instantaneous

A lance of embers streaks toward a creature. Make a ranged spell attack. On a hit, the target takes 3d8 fire damage.
At Higher Levels. When you cast this spell using a spell slot of 3rd level or higher, the damage increases by 1d8 for each slot level above 2nd.`)
    expect(entry.name).toBe('Ember Lance')
    expect(entry.level).toBe(2)
    expect(entry.school).toBe('V')
    expect(entry.time).toEqual([{ number: 1, unit: 'action' }])
    expect(entry.range).toEqual({ type: 'point', distance: { type: 'feet', amount: 60 } })
    expect(entry.components).toEqual({ v: true, s: true, m: 'a pinch of ash' })
    expect(entry.duration).toEqual([{ type: 'instant' }])
    expect(entry.entries[0]).toMatch(/^A lance of embers/)
    expect(entry.entriesHigherLevel[0].name).toBe('At Higher Levels')
  })

  it('erkennt 2024-Kopfzeile, Konzentration, Reaktion und Klassen', () => {
    const { entry } = parseRulesText('spells', `Sudden Ward
Level 1 Abjuration (Cleric, Wizard)
Casting Time: Reaction, which you take when you are hit by an attack
Range: Self
Components: V, S
Duration: Concentration, up to 1 minute
You gain a shimmering ward.`)
    expect(entry.level).toBe(1)
    expect(entry.school).toBe('A')
    expect(entry.classes).toEqual(['Cleric', 'Wizard'])
    expect(entry.time[0]).toMatchObject({ unit: 'reaction', condition: 'when you are hit by an attack' })
    expect(entry.range.distance.type).toBe('self')
    expect(entry.duration[0]).toMatchObject({ type: 'timed', concentration: true, duration: { type: 'minute', amount: 1, upTo: true } })
  })

  it('erkennt deutschen Zaubertrick mit Kegel und Metern', () => {
    const { entry } = parseRulesText('spells', `Funkenregen
Zaubertrick der Hervorrufung
Zeitaufwand: 1 Aktion
Reichweite: Selbst (4,5-Meter-Kegel)
Komponenten: V, G
Wirkungsdauer: Unmittelbar
Funken sprühen aus deinen Händen.`)
    expect(entry.level).toBe(0)
    expect(entry.school).toBe('V')
    expect(entry.range).toEqual({ type: 'cone', distance: { type: 'feet', amount: 15 } })
    expect(entry.components).toEqual({ v: true, s: true })
  })
})

describe('parseRulesText – Talente und optionale Features', () => {
  it('liest Kategorie, Voraussetzung, Attributserhöhung und benannte Nutzen', () => {
    const { entry } = parseRulesText('feats', `Iron Grip
General Feat (Prerequisite: Level 4+, Strength 13+)
You gain the following benefits.
Ability Score Increase. Increase your Strength or Dexterity score by 1, to a maximum of 20.
Unyielding. You have advantage on checks to avoid being disarmed.`)
    expect(entry.category).toBe('G')
    expect(entry.prerequisite).toEqual([{ level: 4, ability: [{ str: 13 }] }])
    expect(entry.ability).toEqual([{ choose: { from: ['str', 'dex'] } }])
    expect(entry.entries[0]).toBe('You gain the following benefits.')
    expect(entry.entries[2]).toMatchObject({ type: 'entries', name: 'Unyielding' })
  })

  it('erkennt Invocation mit Warlock-Stufe', () => {
    const { entry, warnings } = parseRulesText('optionalfeatures', `Ashen Sight
Eldritch Invocation
Prerequisite: 5th level Warlock
You can see through smoke and ash.`)
    expect(entry.featureType).toEqual(['EI'])
    expect(entry.prerequisite).toEqual([{ level: { level: 5, class: { name: 'Warlock' } } }])
    expect(entry.entries).toEqual(['You can see through smoke and ash.'])
    expect(warnings).toEqual([])
  })
})

describe('parseRulesText – Hintergrund, Volk, Subklasse, Spell-Liste', () => {
  it('liest 2024-Hintergrund', () => {
    const { entry } = parseRulesText('backgrounds', `Ash Warden
Ability Scores: Strength, Constitution, Wisdom
Feat: Tough
Skill Proficiencies: Athletics and Survival
Tool Proficiency: Smith's Tools
Languages: One of your choice
You guarded the ash roads.`)
    expect(entry.ability[0].choose.weighted.from).toEqual(['str', 'con', 'wis'])
    expect(entry.feats).toEqual([{ tough: true }])
    expect(entry.skillProficiencies).toEqual([{ athletics: true, survival: true }])
    expect(entry.toolProficiencies).toEqual([{ "smith's tools": true }])
    expect(entry.languageProficiencies).toEqual([{ anyStandard: 1 }])
    expect(entry.entries).toEqual(['You guarded the ash roads.'])
  })

  it('liest Volk mit Bewegungsraten, Dunkelsicht und Resistenz', () => {
    const { entry } = parseRulesText('races', `Cinderkin
Size: Medium or Small
Speed: 30 feet
Darkvision. You can see in dim light within 60 feet of you as if it were bright light.
Ember Blood. You have resistance to fire damage.
Glide. You have a flying speed of 20 feet while not wearing heavy armor.`)
    expect(entry.size).toEqual(['S', 'M'])
    expect(entry.speed).toEqual({ walk: 30, fly: 20 })
    expect(entry.darkvision).toBe(60)
    expect(entry.resist).toEqual(['fire'])
    expect(entry.entries.map(e => e.name)).toEqual(['Darkvision', 'Ember Blood', 'Glide'])
  })

  it('teilt Subklasse in Features mit Stufen', () => {
    const { entry, warnings } = parseRulesText('subclasses', `Way of the Iron Chain
Monk Subclass
Monks of the chain bind foes.
Level 3: Chain Strike
Your unarmed strikes reach 10 feet.
Level 6: Binding Coil
When you hit, the target's speed is 0.`)
    expect(entry.className).toBe('Monk')
    expect(entry.entries).toEqual(['Monks of the chain bind foes.'])
    expect(entry.features).toEqual([
      { name: 'Chain Strike', level: 3, entries: ['Your unarmed strikes reach 10 feet.'] },
      { name: 'Binding Coil', level: 6, entries: ["When you hit, the target's speed is 0."] },
    ])
    expect(warnings).toEqual([])
  })

  it('liest Spell-Liste mit Grad-Zeilen', () => {
    const { entry } = parseRulesText('spelllists', `Ember Spells
Cantrips: Fire Bolt, Produce Flame
1st level: Burning Hands, Hellish Rebuke
Fireball`)
    expect(entry.name).toBe('Ember Spells')
    expect(entry.spells).toEqual(['Fire Bolt', 'Produce Flame', 'Burning Hands', 'Hellish Rebuke', 'Fireball'])
  })

  it('schickt keine leeren Felder mit', () => {
    const { entry } = parseRulesText('features', 'Second Wind\nYou can regain hit points.')
    expect(entry).toEqual({ name: 'Second Wind', level: 1, entries: ['You can regain hit points.'] })
    expect(parseRulesText('monsters', 'x').warnings[0]).toMatch(/keine Text-Erkennung/)
  })
})
