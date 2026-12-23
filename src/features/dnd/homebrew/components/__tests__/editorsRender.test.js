// Alle Homebrew-Editoren bauen sich mit einem leeren Eintrag und mit einem
// aus eingefügtem Text erkannten Eintrag auf, ohne abzustürzen — inklusive
// Prüfliste, Text-Knöpfen und der Vorschau wie im Spiel.
import { describe, it, expect } from 'vitest'
import { createElement as h } from 'react'
import { renderToString } from 'react-dom/server'
import ItemEditor from '../editors/ItemEditor'
import SpellEditor from '../editors/SpellEditor'
import SpellListEditor from '../editors/SpellListEditor'
import ClassEditor from '../editors/ClassEditor'
import SubclassEditor from '../editors/SubclassEditor'
import FeatEditor from '../editors/FeatEditor'
import OptionalFeatureEditor from '../editors/OptionalFeatureEditor'
import HandoutEditor from '../editors/HandoutEditor'
import FeatureEditor from '../editors/FeatureEditor'
import RaceEditor from '../editors/RaceEditor'
import BackgroundEditor from '../editors/BackgroundEditor'
import CreatureEditor from '../editors/CreatureEditor'
import GamePreview from '../GamePreview'
import PasteBox from '../PasteBox'
import { parseRulesText } from '../../lib/convert/rulesText'
import { parseStatblockText } from '../../lib/convert/statblockText'
import { blankHomebrewClass, blankHomebrewSubclass } from '../../lib/homebrewClass'

const noop = () => {}
const SRC = 'Homebrew-Test'

const SAMPLES = {
  spells: [SpellEditor, { name: 'Neuer Spell', source: SRC, level: 0, school: 'E', time: [{ number: 1, unit: 'action' }], range: { type: 'point', distance: { type: 'self' } }, components: { v: true }, duration: [{ type: 'instant' }], classes: [], entries: [''] },
    'Ember Lance\n2nd-level evocation\nCasting Time: 1 action\nRange: 60 feet\nComponents: V, S\nDuration: Instantaneous\nA lance hits for 3d8 fire damage.\n- one\n- two'],
  feats: [FeatEditor, { name: 'Neues Talent', source: SRC, entries: [] },
    'Iron Grip\nGeneral Feat (Prerequisite: Level 4+)\nIncrease your Strength or Dexterity score by 1.\nUnyielding. You resist disarming.'],
  optionalfeatures: [OptionalFeatureEditor, { name: 'Neu', source: SRC, featureType: [], entries: [] },
    'Ashen Sight\nEldritch Invocation\nPrerequisite: 5th level Warlock\nYou see through smoke.'],
  features: [FeatureEditor, { name: 'Neues Feature', source: SRC, level: 1, entries: [] },
    'Second Wind\n1st-level Fighter feature\nAs a bonus action, you regain 1d10 hit points.'],
  backgrounds: [BackgroundEditor, { name: 'Neuer Background', source: SRC, skillProficiencies: [], languageProficiencies: [], entries: [''] },
    'Ash Warden\nAbility Scores: Strength, Constitution, Wisdom\nFeat: Tough\nSkill Proficiencies: Athletics and Survival\nYou guarded roads.'],
  races: [RaceEditor, { name: 'Neue Rasse', source: SRC, size: ['M'], speed: { walk: 30 } },
    'Cinderkin\nSize: Medium or Small\nSpeed: 30 feet\nDarkvision. You see 60 feet in the dark.\nGlide. You have a flying speed of 20 feet.'],
  subclasses: [SubclassEditor, { ...blankHomebrewSubclass(SRC), name: 'Neue Subklasse' },
    'Way of the Iron Chain\nMonk Subclass\nIntro.\nLevel 3: Chain Strike\nReach 10 feet.'],
  classes: [ClassEditor, { ...blankHomebrewClass(SRC), name: 'Neue Klasse' },
    'Ashblade\nHit Die: d10\nSaving Throws: Strength, Constitution\nLevel 1: Ember Edge\nYour weapon burns.'],
  spelllists: [SpellListEditor, { name: 'Neue Spell-Liste', source: SRC, spells: [] },
    'Ember Spells\nCantrips: Fire Bolt\n1st level: Burning Hands'],
}

function render(Editor, entry) {
  return renderToString(h(Editor, { entry, onSave: noop, onCancel: noop }))
}

describe('Homebrew-Editoren', () => {
  for (const [kind, [Editor, blank, text]] of Object.entries(SAMPLES)) {
    it(`${kind}: leer und nach „Text einfügen" — mit Prüfliste und Text-Knöpfen`, () => {
      const empty = render(Editor, blank)
      expect(empty).toContain('Prüfliste')
      const { entry } = parseRulesText(kind, text)
      const html = render(Editor, { ...blank, ...entry, source: SRC })
      expect(html).toContain('Prüfliste')
      expect(html).toContain(entry.name)
      if (kind !== 'spelllists') expect(html).toContain('Text-Knöpfe')
      expect(() => renderToString(h(GamePreview, { kind, entry: { ...blank, ...entry } }))).not.toThrow()
    })
  }

  it('Kreatur und Item aus Statblock-Text', () => {
    const creature = parseStatblockText('Ash Bandit\nMedium humanoid, neutral evil\nArmor Class 13\nHit Points 11 (2d8 + 2)\nSpeed 30 ft.\nSTR DEX CON INT WIS CHA\n11 (+0) 14 (+2) 12 (+1) 10 (+0) 10 (+0) 10 (+0)\nChallenge 1/4 (50 XP)\nActions\nScimitar. Melee Weapon Attack: +4 to hit, reach 5 ft., one target. Hit: 5 (1d6 + 2) slashing damage.')
      .entries[0].entry
    expect(render(CreatureEditor, { ...creature, source: SRC })).toContain('Prüfliste')
    expect(renderToString(h(GamePreview, { kind: 'creatures', entry: creature }))).toContain('Ash Bandit')
    const item = parseStatblockText('Ember Ring\nRing, rare (requires attunement)\nYou have resistance to fire damage.').entries[0].entry
    expect(render(ItemEditor, { ...item, source: SRC })).toContain('Prüfliste')
    expect(() => renderToString(h(GamePreview, { kind: 'items', entry: item }))).not.toThrow()
  })

  it('Handout mit Markdown-Knöpfen ohne Spiel-Vorschau', () => {
    const html = render(HandoutEditor, { name: 'Brief', source: SRC, body: '**Hallo**' })
    expect(html).toContain('Überschrift')
    expect(html).not.toContain('Wie im Spiel ansehen')
  })

  it('Einfüge-Kasten ist zu Beginn ein Knopf', () => {
    expect(renderToString(h(PasteBox, { kind: 'spells', onApply: noop }))).toContain('Text einfügen')
  })
})
