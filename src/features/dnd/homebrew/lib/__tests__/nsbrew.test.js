// .nsbrew (Homebrew-Datei v2): alle Arten, 5etools-Klassen, Spell-Listen per
// Namen, Handouts, Subklassen an fremden Klassen.
import { describe, it, expect } from 'vitest'
import { parseHomebrewFile, buildHomebrewFile } from '../homebrewFile'
import { resolveClassLists } from '../convert/fivetoolsClass'
import { withHomebrewSubclasses, subclassToListEntry, subclassToClassData, homebrewClassToClassData } from '../homebrewClass'
import { sameEntry } from '../homebrewImport'
import { collectActiveClassFeatures } from '../../../character-builder/lib/characterHydration'

const byKind = (res, kind) => res.entries.filter((e) => e.kind === kind).map((e) => e.entry)

describe('NerdShelf-Aufbau: alle Arten', () => {
  const res = parseHomebrewFile({
    format: 'nerdshelf-homebrew', version: 2,
    _meta: { sources: [{ json: 'ASCHE' }] },
    spellList: [{ name: 'Aschegrimoire', spells: ['Fire Bolt', 'burning hands|xphb', { name: 'Scorching Ray' }] }],
    class: [{ name: 'Aschewächter', hd: 10, proficiency: ['con', 'wis'], spellLists: ['Aschegrimoire'],
      classFeatures: [{ name: 'Glut', level: '1', entries: 'As a bonus action, you ignite.' }],
      subclasses: [{ name: 'Orden der Kohle', features: [{ name: 'Kohlenhaut', level: 3, entries: ['Resistance to fire.'] }] }] }],
    subclass: [
      { name: 'Way of Ash', className: 'Monk', features: [{ name: 'Ash Step', level: 3, entries: ['You teleport.'] }] },
      { name: 'Ohne Klasse', features: [] },
    ],
    classFeature: [{ name: 'Rauchsinn', className: 'Rogue', level: 2, entries: ['You see through smoke.'] }],
    feat: [{ name: 'Aschegeboren', category: 'O', ability: [{ choose: { from: ['con', 'wis'] } }], entries: ['You resist fire.'] }],
    optionalfeature: [{ name: 'Ashen Lance', featureType: 'EI', entries: ['Your eldritch blast burns.'] },
      { name: 'Ohne Art', entries: ['x'] }],
    handout: [
      { title: 'Brief des Wärters', text: '**Komm allein.**', language: 'Infernal', image: 'https://example.org/b.png', notes: 'Raum 3' },
      { name: 'Kaputt', body: 'x', image: 'kein-bild', language: 'klingonisch' },
    ],
  })

  it('zählt jede Art', () => {
    expect(res.counts).toMatchObject({ spelllists: 1, classes: 1, subclasses: 1, features: 1, feats: 1, optionalfeatures: 2, handouts: 2 })
  })
  it('Spell-Liste: Namen ohne Quellenzusatz', () => {
    expect(byKind(res, 'spelllists')[0].spells).toEqual(['Fire Bolt', 'burning hands', 'Scorching Ray'])
  })
  it('Klasse: Zahlen und Texte werden zur gespeicherten Form, spellLists → spellListIds', () => {
    const c = byKind(res, 'classes')[0]
    expect(c.hd).toEqual({ faces: 10 })
    expect(c.classFeatures[0]).toMatchObject({ name: 'Glut', level: 1, entries: ['As a bonus action, you ignite.'] })
    expect(c.subclasses[0].shortName).toBe('Orden der Kohle')
    expect(c.spellListIds).toEqual(['Aschegrimoire'])
    expect(c.spellLists).toBeUndefined()
  })
  it('Subklasse braucht className', () => {
    expect(byKind(res, 'subclasses').map((s) => s.name)).toEqual(['Way of Ash'])
    expect(res.warnings.join('\n')).toMatch(/„Ohne Klasse": „className" fehlt/)
  })
  it('Feature für eine offizielle Klasse bleibt eigenständig', () => {
    expect(byKind(res, 'features')[0]).toMatchObject({ name: 'Rauchsinn', className: 'Rogue', level: 2, source: 'ASCHE' })
  })
  it('optionales Feature: featureType als Liste, fehlende Art gemeldet', () => {
    expect(byKind(res, 'optionalfeatures')[0].featureType).toEqual(['EI'])
    expect(res.warnings.join('\n')).toMatch(/Ohne Art.*Keine Art gewählt/)
  })
  it('Handout: title/text erlaubt, Sprache normalisiert, kaputte Werte gemeldet', () => {
    const [h, bad] = byKind(res, 'handouts')
    expect(h).toMatchObject({ name: 'Brief des Wärters', body: '**Komm allein.**', language: 'infernal', image: 'https://example.org/b.png', notes: 'Raum 3' })
    expect(h.title).toBeUndefined()
    expect(h.text).toBeUndefined()
    expect(bad.image).toBeUndefined()
    expect(bad.language).toBeUndefined()
    const w = res.warnings.join('\n')
    expect(w).toMatch(/image muss/)
    expect(w).toMatch(/language „klingonisch"/)
  })
})

describe('5etools-Klassen mit Verweisen', () => {
  const file = {
    class: [{
      name: 'Blood Hunter', source: 'BH', hd: { number: 1, faces: 10 }, proficiency: ['str', 'wis'],
      classFeatures: [
        'Hunter\'s Bane|Blood Hunter|BH|1',
        { classFeature: 'Blood Hunter Order|Blood Hunter|BH|3', gainSubclassFeature: true },
        'Fehlt|Blood Hunter|BH|5',
      ],
    }],
    subclass: [
      { name: 'Order of the Ghostslayer', shortName: 'Ghostslayer', source: 'BH', className: 'Blood Hunter', classSource: 'BH',
        subclassFeatures: ['Order of the Ghostslayer|Blood Hunter|BH|Ghostslayer|BH|3'] },
      { name: 'Path of the Ember', shortName: 'Ember', source: 'BH', className: 'Barbarian', classSource: 'PHB',
        subclassFeatures: ['Path of the Ember|Barbarian|PHB|Ember|BH|3'] },
    ],
    classFeature: [
      { name: 'Hunter\'s Bane', source: 'BH', className: 'Blood Hunter', classSource: 'BH', level: 1, entries: ['You track fiends.'] },
      { name: 'Blood Hunter Order', source: 'BH', className: 'Blood Hunter', classSource: 'BH', level: 3, entries: ['Choose an order.'] },
      { name: 'Extra Tricks', source: 'BH', className: 'Rogue', classSource: 'PHB', level: 3, entries: ['More tricks.'] },
    ],
    subclassFeature: [
      { name: 'Order of the Ghostslayer', source: 'BH', className: 'Blood Hunter', classSource: 'BH', subclassShortName: 'Ghostslayer', subclassSource: 'BH', level: 3,
        entries: ['Intro.', { type: 'refSubclassFeature', subclassFeature: 'Curse Specialist|Blood Hunter|BH|Ghostslayer|BH|3' }] },
      { name: 'Curse Specialist', source: 'BH', className: 'Blood Hunter', classSource: 'BH', subclassShortName: 'Ghostslayer', subclassSource: 'BH', level: 3, entries: ['Curses.'] },
      { name: 'Path of the Ember', source: 'BH', className: 'Barbarian', subclassShortName: 'Ember', level: 3, entries: ['Fire rage.'] },
      { name: 'Waise', className: 'Wizard', subclassShortName: 'Nobody', level: 2, entries: ['?'] },
    ],
  }

  it('löst Feature-Verweise auf und setzt die Subklassen-Stufe', () => {
    const r = resolveClassLists(file)
    const c = r.classes[0]
    expect(c.classFeatures.map((f) => [f.name, f.level])).toEqual([['Hunter\'s Bane', 1], ['Blood Hunter Order', 3], ['Fehlt', 5]])
    expect(c.classFeatures[0].entries).toEqual(['You track fiends.'])
    expect(c.subclassLevel).toBe(3)
    expect(r.warnings.join('\n')).toMatch(/„Fehlt".*nicht in der Datei/)
  })
  it('Subklassen bekommen ihre Features, Verweise im Text fallen weg', () => {
    const r = resolveClassLists(file)
    const gs = r.subclasses.find((s) => s.shortName === 'Ghostslayer')
    expect(gs.features.map((f) => f.name)).toEqual(['Order of the Ghostslayer', 'Curse Specialist'])
    expect(gs.features[0].entries).toEqual(['Intro.'])
    expect(gs.subclassFeatures).toBeUndefined()
    expect(r.subclasses.find((s) => s.shortName === 'Ember').features[0].entries).toEqual(['Fire rage.'])
  })
  it('Feature ohne Klasse in der Datei wird eigenständig, Waisen gemeldet', () => {
    const r = resolveClassLists(file)
    expect(r.features).toEqual([expect.objectContaining({ name: 'Extra Tricks', className: 'Rogue', level: 3 })])
    expect(r.warnings.join('\n')).toMatch(/1 Subklassen-Feature.*Waise/)
  })
  it('über parseHomebrewFile: Klasse, zwei Subklassen, ein Feature', () => {
    const res = parseHomebrewFile(file)
    expect(res.counts).toMatchObject({ classes: 1, subclasses: 2, features: 1 })
  })
  it('verändert die Eingabe nicht', () => {
    const copy = JSON.parse(JSON.stringify(file))
    resolveClassLists(file)
    expect(file).toEqual(copy)
  })
})

describe('Datei speichern', () => {
  it('Spell-Listen-IDs werden zu Namen, Handout-Bild zu image, wieder einlesbar', () => {
    const f = buildHomebrewFile({
      spelllists: [{ name: 'Grimoire', source: 'HB', spells: ['Light'], _localMeta: { id: 'sl-1' } }],
      races: [{ name: 'Aschekind', source: 'HB', spellListIds: ['sl-1', 'Unbekannt'], _localMeta: { id: 'r-1' } }],
      handouts: [{ name: 'Brief', source: 'HB', body: 'Hallo', imageUrl: 'https://example.org/x.webp', _localMeta: { id: 'h' } }],
    }, { name: 'Test' })
    expect(f.race[0].spellLists).toEqual(['Grimoire', 'Unbekannt'])
    expect(f.race[0].spellListIds).toBeUndefined()
    expect(f.handout[0]).toEqual({ name: 'Brief', source: 'HB', body: 'Hallo', image: 'https://example.org/x.webp' })
    const back = parseHomebrewFile(f)
    expect(byKind(back, 'races')[0].spellListIds).toEqual(['Grimoire', 'Unbekannt'])
  })
})

describe('gleicher Eintrag beim Import', () => {
  it('Subklassen je Klasse, Features je Klasse und Stufe', () => {
    expect(sameEntry('subclasses', { name: 'Ash', source: 'HB', className: 'Monk' }, { name: 'ash', source: 'hb', className: 'monk' })).toBe(true)
    expect(sameEntry('subclasses', { name: 'Ash', source: 'HB', className: 'Monk' }, { name: 'Ash', source: 'HB', className: 'Rogue' })).toBe(false)
    expect(sameEntry('features', { name: 'X', source: 'HB', className: 'Rogue', level: 2 }, { name: 'X', source: 'HB', className: 'Rogue', level: 3 })).toBe(false)
    expect(sameEntry('items', { name: 'X', source: 'HB', className: 'a' }, { name: 'X', source: 'HB' })).toBe(true)
  })
})

describe('Subklassen an Klassen hängen', () => {
  const hb = [
    { name: 'Way of Ash', shortName: 'Ash', className: 'monk', source: 'ASCHE', features: [{ name: 'Ash Step', level: 3, entries: ['You teleport.'] }], additionalSpells: [{ known: { 3: ['misty step'] } }] },
    { name: 'Open Hand', className: 'Monk', source: 'HB', features: [] },
    { name: 'Path of Ash', className: 'Barbarian', source: 'HB', features: [] },
  ]
  it('nur passende Klasse, offizielle mit gleichem Namen bleibt', () => {
    const list = withHomebrewSubclasses([{ name: 'Open Hand', source: 'PHB' }], hb, 'Monk', subclassToListEntry)
    expect(list.map((s) => `${s.name}|${s.source}`)).toEqual(['Open Hand|PHB', 'Way of Ash|ASCHE'])
    expect(list[1].featuresPerLevel).toEqual({ 3: [{ name: 'Ash Step', entries: ['You teleport.'] }] })
    expect(list[1].additionalSpells).toEqual(hb[0].additionalSpells)
  })
  it('Class-Data-Form: Features mit Klasse und Kurzname', () => {
    const sc = subclassToClassData(hb[0], 'Monk')
    expect(sc.features[0]).toMatchObject({ name: 'Ash Step', level: 3, className: 'Monk', subclassShortName: 'Ash' })
  })
  it('Features einer eigenen Subklasse werden auf ihrer Stufe aktiv', () => {
    const cd = homebrewClassToClassData({ name: 'Monk', classFeatures: [] })
    cd.subclasses = withHomebrewSubclasses(cd.subclasses, hb, 'Monk', subclassToClassData)
    const char = { meta: { edition: '5e' }, choices: {}, classes: [{ classId: 'Monk', level: 3, subclassId: 'Way of Ash', levelChoices: {} }] }
    const names = collectActiveClassFeatures(char, { Monk: cd }).map((f) => f.name)
    expect(names).toContain('Ash Step')
    const low = { meta: { edition: '5e' }, choices: {}, classes: [{ classId: 'Monk', level: 2, subclassId: 'Way of Ash', levelChoices: {} }] }
    expect(collectActiveClassFeatures(low, { Monk: cd }).map((f) => f.name)).not.toContain('Ash Step')
  })
})

describe('Bilder an Gegenständen und Kreaturen', () => {
  it('liest item.image, meldet fehlende Bilder verständlich und schreibt imageUrl als image', () => {
    const res = parseHomebrewFile({
      format: 'nerdshelf-homebrew', version: 2, _meta: { sources: [{ json: 'BILD' }] },
      item: [
        { name: 'Krähenamulett', type: 'W', rarity: 'rare', image: 'data:image/jpeg;base64,AAAA' },
        { name: 'Rostiges Schwert', type: 'M', rarity: 'none', image: 'bild:schwert.jpg' },
      ],
      monster: [{ name: 'Mara', hp: { average: 9 }, cr: '1/2', token: 'bild:mara.jpg' }],
    })
    const items = byKind(res, 'items')
    expect(items[0].image).toBe('data:image/jpeg;base64,AAAA')
    expect(items[1].image).toBeUndefined()
    const w = res.warnings.join('\n')
    expect(w).toMatch(/image „bild:schwert\.jpg" — das Bild fehlt \(noch\)/)
    expect(w).toMatch(/token „bild:mara\.jpg" — das Bild fehlt \(noch\)/)
    const f = buildHomebrewFile({ items: [{ name: 'Krähenamulett', source: 'HB', imageUrl: 'https://example.org/k.jpg', _localMeta: { id: 'i' } }] })
    expect(f.item[0]).toEqual({ name: 'Krähenamulett', source: 'HB', image: 'https://example.org/k.jpg' })
  })
})
