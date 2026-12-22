import { describe, it, expect } from 'vitest'
import { parseStatblockText, looksLikeStatblockText } from '../convert/statblockText'

const GOBLIN_2014 = `Goblin
Small humanoid (goblinoid), neutral evil
Armor Class 15 (leather armor, shield)
Hit Points 7 (2d6)
Speed 30 ft.
STR DEX CON INT WIS CHA
8 (−1) 14 (+2) 10 (+0) 10 (+0) 8 (−1) 8 (−1)
Skills Stealth +6
Senses darkvision 60 ft., passive Perception 9
Languages Common, Goblin
Challenge 1/4 (50 XP)
Nimble Escape. The goblin can take the Disengage or Hide action as a bonus action on each of
its turns.
Actions
Scimitar. Melee Weapon Attack: +4 to hit, reach 5 ft., one target. Hit: 5 (1d6 + 2) slashing
damage.
Shortbow. Ranged Weapon Attack: +4 to hit, range 80/320 ft., one target. Hit: 5 (1d6 + 2) piercing damage.`

const GOBLIN_2024 = `Goblin Warrior
Small Fey (Goblinoid), Chaotic Neutral
AC 15 Initiative +2 (12)
HP 10 (3d6)
Speed 30 ft.
Mod Save Mod Save Mod Save
Str 8 −1 −1 Dex 15 +2 +2 Con 10 +0 +0
Int 10 +0 +0 Wis 8 −1 −1 Cha 8 −1 −1
Skills Stealth +6
Gear Leather Armor, Scimitar, Shortbow
Senses Darkvision 60 ft.; Passive Perception 9
Languages Common, Goblin
CR 1/4 (XP 50; PB +2)
Actions
Scimitar. Melee Attack Roll: +4, reach 5 ft. Hit: 5 (1d6 + 2) Slashing damage, plus 2 (1d4) Slashing damage if the attack roll had Advantage.
Bonus Actions
Nimble Escape. The goblin takes the Disengage or Hide action.`

const GERMAN = `Wärter Grimm
Mittelgroßer Humanoide (Mensch), rechtschaffen böse
Rüstungsklasse 13 (Lederrüstung)
Trefferpunkte 27 (5W8 + 5)
Bewegungsrate 9 m
ST GE KO IN WE CH
15 (+2) 12 (+1) 13 (+1) 10 (+0) 11 (+0) 8 (-1)
Fertigkeiten Einschüchtern +3, Wahrnehmung +2
Sinne Dunkelsicht 18 m, passive Wahrnehmung 12
Sprachen Gemeinsprache
Herausforderung 1 (200 EP)
Aktionen
Mehrfachangriff. Grimm führt zwei Angriffe mit der Keule aus.
Keule. Nahkampf-Waffenangriff: +4 zum Treffen, Reichweite 1,5 m, ein Ziel. Treffer: 5 (1W6 + 2) Wuchtschaden.`

const MAGE = `Mage
Medium humanoid (any race), any alignment
Armor Class 12 (15 with mage armor)
Hit Points 40 (9d8)
Speed 30 ft.
STR DEX CON INT WIS CHA
9 (−1) 14 (+2) 11 (+0) 17 (+3) 12 (+1) 11 (+0)
Saving Throws Int +6, Wis +4
Skills Arcana +6, History +6
Senses passive Perception 11
Languages any four languages
Challenge 6 (2,300 XP)
Spellcasting. The mage is a 9th-level spellcaster. Its spellcasting ability is Intelligence (spell save DC 14, +6 to hit with spell attacks). The mage has the following wizard spells prepared:
Cantrips (at will): fire bolt, light, mage hand, prestidigitation
1st level (4 slots): detect magic, mage armor, magic missile, shield
3rd level (3 slots): counterspell, fireball, fly
Actions
Dagger. Melee or Ranged Weapon Attack: +5 to hit, reach 5 ft. or range 20/60 ft., one target. Hit: 4 (1d4 + 2) piercing damage.`

describe('Statblock-Text', () => {
  it('klassischer Statblock mit PDF-Zeilenumbrüchen', () => {
    const { entries, warnings } = parseStatblockText(GOBLIN_2014)
    expect(warnings).toEqual([])
    expect(entries).toHaveLength(1)
    const g = entries[0].entry
    expect(entries[0].kind).toBe('creatures')
    expect(g.name).toBe('Goblin')
    expect(g.size).toEqual(['S'])
    expect(g.type).toEqual({ type: 'humanoid', tags: ['goblinoid'] })
    expect(g.alignment).toEqual(['N', 'E'])
    expect(g.ac).toEqual([{ ac: 15, from: ['leather armor', 'shield'] }])
    expect(g.hp).toEqual({ average: 7, formula: '2d6' })
    expect(g.speed).toEqual({ walk: 30 })
    expect([g.str, g.dex, g.con, g.int, g.wis, g.cha]).toEqual([8, 14, 10, 10, 8, 8])
    expect(g.skill).toEqual({ stealth: '+6' })
    expect(g.senses).toEqual(['darkvision 60 ft.'])
    expect(g.passive).toBe(9)
    expect(g.languages).toEqual(['Common', 'Goblin'])
    expect(g.cr).toBe('1/4')
    expect(g.trait[0]).toEqual({ name: 'Nimble Escape', entries: ['The goblin can take the Disengage or Hide action as a bonus action on each of its turns.'] })
    expect(g.action[0].entries[0]).toBe('{@atk mw} {@hit 4} to hit, reach 5 ft., one target. {@h}5 ({@damage 1d6 + 2}) slashing damage.')
    expect(g.action[1].entries[0]).toContain('{@atk rw} {@hit 4} to hit, range 80/320 ft.')
  })

  it('neuer Aufbau (2024) mit Rettungswürfen in der Attributstabelle', () => {
    const g = parseStatblockText(GOBLIN_2024).entries[0].entry
    expect(g.type).toEqual({ type: 'fey', tags: ['goblinoid'] })
    expect(g.alignment).toEqual(['C', 'N'])
    expect(g.ac).toEqual([15])
    expect(g.hp).toEqual({ average: 10, formula: '3d6' })
    expect([g.str, g.dex, g.cha]).toEqual([8, 15, 8])
    expect(g.save).toBeUndefined()
    expect(g.senses).toEqual(['darkvision 60 ft.'])
    expect(g.action[0].entries[0]).toMatch(/^\{@atkr m\} \{@hit 4\}, reach 5 ft\. \{@h\}5 \(\{@damage 1d6 \+ 2\}\) Slashing damage, plus 2 \(\{@damage 1d4\}\)/)
    expect(g.bonus[0].name).toBe('Nimble Escape')
  })

  it('deutscher Statblock: Meter, W-Würfel, deutsche Begriffe', () => {
    const g = parseStatblockText(GERMAN).entries[0].entry
    expect(g.size).toEqual(['M'])
    expect(g.type).toEqual({ type: 'humanoid', tags: ['mensch'] })
    expect(g.alignment).toEqual(['L', 'E'])
    expect(g.hp).toEqual({ average: 27, formula: '5d8 + 5' })
    expect(g.speed).toEqual({ walk: 30 })
    expect(g.skill).toEqual({ intimidation: '+3', perception: '+2' })
    expect(g.senses).toEqual(['darkvision 60 ft.'])
    expect(g.cr).toBe('1')
    expect(g.action[1].entries[0]).toBe('{@atk mw} {@hit 4} zum Treffen, Reichweite 1,5 m, ein Ziel. {@h}5 ({@damage 1d6 + 2}) Wuchtschaden.')
  })

  it('Zauberwirken wird zum strukturierten Zauberblock', () => {
    const m = parseStatblockText(MAGE).entries[0].entry
    expect(m.trait).toBeUndefined()
    const sc = m.spellcasting[0]
    expect(sc.ability).toBe('int')
    expect(sc.headerEntries[0]).toContain('spell save {@dc 14}, {@hit 6} to hit with spell attacks')
    expect(sc.spells[0].spells).toContain('{@spell fire bolt}')
    expect(sc.spells[1]).toEqual({ slots: 4, spells: ['{@spell detect magic}', '{@spell mage armor}', '{@spell magic missile}', '{@spell shield}'] })
    expect(sc.spells[3].slots).toBe(3)
    expect(m.save).toEqual({ int: '+6', wis: '+4' })
    expect(m.ac).toEqual([{ ac: 12, from: ['15 with mage armor'] }])
    expect(m.alignment).toEqual(['A'])
  })

  it('D&D-Beyond-Kopie: Etikett und Wert in getrennten Zeilen, Attribute untereinander', () => {
    const ddb = `Bandit
Medium Humanoid (Any Race), Any Non-Lawful Alignment
Armor Class
12 (Leather Armor)
Hit Points
11 (2d8 + 2)
Speed
30 ft.
STR
11 (+0)
DEX
12 (+1)
CON
12 (+1)
INT
10 (+0)
WIS
10 (+0)
CHA
10 (+0)
Senses
Passive Perception 10
Languages
Any one language (usually Common)
Challenge
1/8 (25 XP)
Actions
Scimitar. Melee Weapon Attack: +3 to hit, reach 5 ft., one target. Hit: 4 (1d6 + 1) slashing damage.`
    const b = parseStatblockText(ddb).entries[0].entry
    expect(b.ac).toEqual([{ ac: 12, from: ['leather armor'] }])
    expect(b.hp.formula).toBe('2d8 + 2')
    expect([b.str, b.dex, b.con]).toEqual([11, 12, 12])
    expect(b.cr).toBe('1/8')
    expect(b.action[0].entries[0]).toContain('{@hit 3}')
  })

  it('Homebrewery-Markdown und mehrere Statblöcke hintereinander', () => {
    const md = `___
> ## Cultist
>*Medium humanoid (any race), any non-good alignment*
> ___
> - **Armor Class** 12 (leather armor)
> - **Hit Points** 9 (2d8)
> - **Speed** 30 ft.
>___
>|STR|DEX|CON|INT|WIS|CHA|
>|:---:|:---:|:---:|:---:|:---:|:---:|
>|11 (+0)|12 (+1)|10 (+0)|10 (+0)|11 (+0)|10 (+0)|
>___
> - **Challenge** 1/8 (25 XP)
> ___
> ***Dark Devotion.*** The cultist has advantage on saving throws against being charmed or frightened.
> ### Actions
> ***Scimitar.*** *Melee Weapon Attack:* +3 to hit, reach 5 ft., one creature. *Hit:* 4 (1d6 + 1) slashing damage.

${GOBLIN_2014}`
    const { entries } = parseStatblockText(md)
    expect(entries.map((e) => e.entry.name)).toEqual(['Cultist', 'Goblin'])
    const c = entries[0].entry
    expect(c.hp).toEqual({ average: 9, formula: '2d8' })
    expect(c.trait[0].name).toBe('Dark Devotion')
    expect(c.action[0].entries[0]).toContain('{@atk mw} {@hit 3} to hit')
  })

  it('magisches Item', () => {
    const { entries } = parseStatblockText(`Flame Tongue
Weapon (longsword), rare (requires attunement)
You can use a bonus action to speak this magic sword's command word, causing flames to erupt from the blade. These flames shed bright light in a 40-foot radius and dim light for an additional 40 feet. While the sword is ablaze, it deals an extra 2d6 fire damage to any target it hits.`)
    const it = entries[0].entry
    expect(entries[0].kind).toBe('items')
    expect(it).toMatchObject({ name: 'Flame Tongue', type: 'M', rarity: 'rare', reqAttune: true, _base: 'longsword' })
    expect(it.entries[0]).toContain('{@damage 2d6} fire damage')
  })

  it('deutsches Item mit Bonus', () => {
    const it = parseStatblockText(`+1 Schild
Rüstung (Schild), ungewöhnlich
Solange du diesen Schild trägst, erhältst du einen Bonus von +1 auf deine RK.`).entries[0].entry
    expect(it.type).toBe('S')
    expect(it.rarity).toBe('uncommon')
    expect(it.bonusAc).toBe('+1')
  })

  it('erkennt Statblöcke und lehnt anderen Text ab', () => {
    expect(looksLikeStatblockText(GOBLIN_2014)).toBe(true)
    expect(looksLikeStatblockText('Einkaufsliste\nMilch, Brot')).toBe(false)
  })
})
