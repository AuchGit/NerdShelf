import { describe, it, expect } from 'vitest';
import {
  crValue, crLabel, monsterTypes, itemCategory, isMagicItem, originOf, originOptions, applyFilters,
  facetOptions, groupEntries, activeFilterCount, emptyFilters, entryKey, flattenRules, ruleSection, rowMeta, NONE_VALUE,
} from '../compendium';

const monsters = [
  { name: 'Goblin', source: 'MM', cr: '1/4', type: 'humanoid', size: ['S'], environment: ['forest', 'underdark'] },
  { name: 'Zombie', source: 'MM', cr: '1/4', type: { type: 'undead' }, size: ['M'] },
  { name: 'Adult Red Dragon', source: 'MM', cr: { cr: '17', lair: '18' }, type: 'dragon', size: ['H'], environment: ['mountain'] },
  { name: 'Wärter Grimm', source: 'Homebrew-Miles', cr: '2', type: 'humanoid', size: ['M'], _localMeta: { id: 'x' } },
  { name: 'Shapechanger', source: 'MM', type: { type: { choose: ['beast', 'monstrosity'] } }, size: ['M'] },
];

describe('compendium model', () => {
  it('reads CR in all shapes', () => {
    expect(crValue(monsters[0])).toBe(0.25);
    expect(crValue(monsters[2])).toBe(17);
    expect(crValue(monsters[4])).toBeNull();
    expect(crLabel(0.125)).toBe('1/8');
    expect(crLabel(0.5)).toBe('1/2');
    expect(crLabel(3)).toBe('3');
  });

  it('reads monster types including choices', () => {
    expect(monsterTypes(monsters[1])).toEqual(['undead']);
    expect(monsterTypes(monsters[4])).toEqual(['beast', 'monstrosity']);
  });

  it('tells official, own and shared homebrew apart', () => {
    expect(originOf(monsters[0]).kind).toBe('official');
    expect(originOf(monsters[3]).kind).toBe('own');
    const shared = { name: 'X', source: 'Homebrew-Pascal', _localMeta: { owner: { id: 'u2', name: 'Pascal' }, originalSource: 'HB' } };
    expect(originOf(shared)).toMatchObject({ kind: 'shared', label: 'Homebrew-Pascal', ownerId: 'u2' });
    expect(originOf({ name: 'S', source: 'Homebrew-Pascal', _isHomebrew: true, _owner: { id: 'u2' } }).kind).toBe('shared');
    expect(entryKey(shared)).toBe('x|hb');
    const opts = originOptions([...monsters, shared]).map((o) => o.value);
    expect(opts).toEqual(expect.arrayContaining(['official', 'homebrew', 'campaign', 'src:MM', 'src:Homebrew-Pascal', 'src:Eigenes Homebrew']));
  });

  it('filters by search, facets, CR range and origin', () => {
    const f = (facets, extra = {}) => applyFilters('monster', monsters, '', { ...emptyFilters(), facets, ...extra }, {}).map((m) => m.name);
    expect(applyFilters('monster', monsters, 'gob', emptyFilters(), {}).map((m) => m.name)).toEqual(['Goblin']);
    expect(f({ type: 'humanoid' })).toEqual(['Goblin', 'Wärter Grimm']);
    expect(f({ size: ['S', 'H'] })).toEqual(['Goblin', 'Adult Red Dragon']);
    expect(f({ cr: ['0.25', '2'] })).toEqual(['Goblin', 'Zombie', 'Wärter Grimm']);
    expect(f({ environment: 'underdark' })).toEqual(['Goblin']);
    expect(f({}, { origin: 'homebrew' })).toEqual(['Wärter Grimm']);
    expect(f({}, { origin: 'official' })).toHaveLength(4);
    expect(f({}, { favOnly: true })).toEqual([]);
    expect(applyFilters('monster', monsters, '', { ...emptyFilters(), favOnly: true }, { favorites: new Set([entryKey(monsters[1])]) }).map((m) => m.name)).toEqual(['Zombie']);
    expect(activeFilterCount({ origin: 'official', facets: { size: [], cr: ['', ''], type: 'x' }, favOnly: true })).toBe(3);
  });

  it('keeps only campaign homebrew from members', () => {
    const list = [
      { name: 'A', source: 'Homebrew-Pascal', _localMeta: { owner: { id: 'u2' } } },
      { name: 'B', source: 'Homebrew-Fremd', _localMeta: { owner: { id: 'u9' } } },
      { name: 'C', source: 'HB', _localMeta: { id: 'own' } },
      { name: 'D', source: 'MM' },
    ];
    const out = applyFilters('items', list, '', { ...emptyFilters(), origin: 'campaign' }, { memberIds: new Set(['u2']) });
    expect(out.map((e) => e.name)).toEqual(['A', 'C']);
  });

  it('groups by CR with fractional order and missing CR last', () => {
    const groups = groupEntries('monster', monsters, 'cr', 'name', {});
    expect(groups.map((g) => g.label)).toEqual(['CR 1/4', 'CR 2', 'CR 17', 'Ohne CR']);
    expect(groups[0].items.map((m) => m.name)).toEqual(['Goblin', 'Zombie']);
  });

  it('puts an entry in every group it belongs to', () => {
    const spells = [
      { name: 'Fireball', level: 3, school: 'V', classes: ['Wizard', 'Sorcerer'] },
      { name: 'Light', level: 0, school: 'V', classes: ['Wizard'] },
    ];
    const byClass = groupEntries('spells', spells, 'class', 'name', {});
    expect(byClass.map((g) => [g.label, g.items.length])).toEqual([['Sorcerer', 1], ['Wizard', 2]]);
    const byLevel = groupEntries('spells', spells, 'level', 'name', {});
    expect(byLevel.map((g) => g.label)).toEqual(['Cantrip', '3']);
    expect(groupEntries('spells', spells, 'az', 'level', {})[0].items.map((s) => s.name)).toEqual(['Light', 'Fireball']);
  });

  it('derives item categories from the type table and flags magic items', () => {
    const names = { RG: 'Ring', M: 'Melee Weapon' };
    expect(itemCategory({ type: 'RG|DMG' }, names)).toBe('Ring');
    expect(itemCategory({ rarity: 'rare' }, names)).toBe('Wondrous Item');
    expect(itemCategory({ rarity: 'none' }, names)).toBe('Other');
    expect(isMagicItem({ rarity: 'none' })).toBe(false);
    expect(isMagicItem({ rarity: 'none', reqAttune: true })).toBe(true);
    const items = [{ name: 'Ring of X', type: 'RG', rarity: 'rare' }, { name: 'Rope', type: 'G', rarity: 'none' }];
    const opts = facetOptions('items', items, { typeNames: names });
    expect(opts.category.map((o) => o.label)).toEqual(['G', 'Ring']);
    expect(opts.rarity.map((o) => o.value)).toEqual(['none', 'rare']);
    expect(rowMeta('items', items[0], { typeNames: names })).toBe('Ring · Rare');
  });

  it('groups handouts by category, empty category last, searches the text', () => {
    const hs = [
      { name: 'Brief', category: 'Akt 1', body: 'Die Lieferung kommt um Mitternacht' },
      { name: 'Karte', body: 'x' },
      { name: 'Inschrift', category: 'Folterkeller', body: 'Wer hier eintritt' },
    ];
    expect(groupEntries('handouts', hs, 'category', 'name', {}).map((g) => g.label)).toEqual(['Akt 1', 'Folterkeller', 'Ohne Kategorie']);
    expect(applyFilters('handouts', hs, 'mitternacht', null, null).map((h) => h.name)).toEqual(['Brief']);
    const unshown = applyFilters('handouts', hs, '', { facets: { unshown: true } }, { inJournal: (h) => h.name === 'Brief' });
    expect(unshown.map((h) => h.name)).toEqual(['Karte', 'Inschrift']);
  });

  it('flattens rules into sections', () => {
    const rules = flattenRules({
      condition: [{ name: 'Prone', entries: ['…'] }],
      action: [{ name: 'Dash' }],
      variantrule: [{ name: 'Flanking', ruleType: 'O' }, { name: 'Cover', ruleType: 'C' }],
      disease: [{ name: 'Sewer Plague' }],
    });
    expect(rules.map(ruleSection)).toEqual(['condition', 'action', 'optional', 'rule', 'disease']);
    const groups = groupEntries('rules', rules, 'section', 'name', {});
    expect(groups.map((g) => g.label)).toEqual(['Zustände', 'Aktionen', 'Regeln', 'Optionale Regeln', 'Krankheiten']);
    expect(applyFilters('rules', rules, '…', null, null).map((r) => r.name)).toEqual(['Prone']);
  });
});

describe('Abenteuer und Kategorie aus dem Homebrew', () => {
  const list = [
    { name: 'Glöckner', source: 'Homebrew-Miles', cr: '1', abenteuer: ['Die dreizehnte Glocke'], kategorie: 'Kupferau', _localMeta: { id: 'a' } },
    { name: 'Kultist', source: 'Homebrew-Miles', cr: '1/2', abenteuer: ['Die dreizehnte Glocke', 'Nebel'], _localMeta: { id: 'b' } },
    { name: 'Goblin', source: 'MM', cr: '1/4' },
  ];
  const handouts = [
    { name: 'Brief', category: 'Akt 1', abenteuer: ['Die dreizehnte Glocke'] },
    { name: 'Aushang', category: '' },
  ];

  it('bietet Abenteuer und Kategorien als Filter an', () => {
    const o = facetOptions('monster', list, {});
    expect(o.abenteuer.map((x) => [x.label, x.count])).toEqual([['Die dreizehnte Glocke', 2], ['Nebel', 1], ['Ohne Abenteuer', 1]]);
    expect(o.kategorie.map((x) => x.label)).toEqual(['Kupferau', 'Ohne Kategorie']);
  });

  it('filtert nach Abenteuer, Kategorie und „Ohne …"', () => {
    const f = (facets) => applyFilters('monster', list, '', { facets }, {}).map((m) => m.name);
    expect(f({ abenteuer: 'Nebel' })).toEqual(['Kultist']);
    expect(f({ abenteuer: NONE_VALUE })).toEqual(['Goblin']);
    expect(f({ kategorie: 'Kupferau' })).toEqual(['Glöckner']);
    expect(activeFilterCount({ facets: { abenteuer: NONE_VALUE } })).toBe(1);
    // Handouts: „Ohne Kategorie" filtert jetzt wirklich.
    expect(applyFilters('handouts', handouts, '', { facets: { category: NONE_VALUE } }, {}).map((h) => h.name)).toEqual(['Aushang']);
    expect(applyFilters('handouts', handouts, '', { facets: { abenteuer: 'Die dreizehnte Glocke' } }, {}).map((h) => h.name)).toEqual(['Brief']);
  });

  it('gruppiert nach Abenteuer (ein Eintrag in jeder seiner Gruppen) und zeigt die Kategorie in der Zeile', () => {
    const g = groupEntries('monster', list, 'abenteuer', 'name', {});
    expect(g.map((x) => [x.label, x.items.map((m) => m.name)])).toEqual([
      ['Die dreizehnte Glocke', ['Glöckner', 'Kultist']], ['Nebel', ['Kultist']], ['Ohne Abenteuer', ['Goblin']],
    ]);
    expect(rowMeta('monster', list[0], {})).toBe('CR 1 · Kupferau');
  });
});
