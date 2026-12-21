import { describe, it, expect } from 'vitest';
import {
  normalizeEntry, normalizeMarker, pinsForMap, markerProgress, markerLabel, rollLabel,
  skillKey, resolveOfferTakers, DEFAULT_MARKER_COLOR, DEFAULT_MARKER_ICON,
} from '../markers';

describe('normalizeEntry', () => {
  it('Fertigkeit per Anzeigename → Schlüssel + passendes Attribut', () => {
    const e = normalizeEntry({ type: 'roll', skill: 'Sleight of Hand', dc: '14' });
    expect(e.skill).toBe('sleightOfHand');
    expect(e.ability).toBe('dex');
    expect(e.mode).toBe('check');
    expect(e.dc).toBe(14);
  });
  it('Save hat keine Fertigkeit', () => {
    const e = normalizeEntry({ type: 'roll', mode: 'save', ability: 'con', skill: 'athletics' });
    expect(e.skill).toBeNull();
    expect(e.ability).toBe('con');
  });
  it('nur eine Formel → Würfel', () => {
    expect(normalizeEntry({ type: 'roll', formula: '2d6' }).mode).toBe('dice');
  });
  it('unbekannter Typ wird zum Stichpunkt, Id bleibt', () => {
    const e = normalizeEntry({ id: 'x1', type: 'quatsch', text: 'Hallo' });
    expect(e).toMatchObject({ id: 'x1', type: 'note', text: 'Hallo', done: false });
  });
  it('NPC-Anzahl mindestens 1', () => {
    expect(normalizeEntry({ type: 'creature', count: 0 }).count).toBe(1);
  });
  it('skillKey erkennt Schlüssel, Namen und Unsinn', () => {
    expect(skillKey('perception')).toBe('perception');
    expect(skillKey('Animal Handling')).toBe('animalHandling');
    expect(skillKey('Kochen')).toBeNull();
  });
});

describe('normalizeMarker', () => {
  it('füllt Standardwerte und verwirft ungültige', () => {
    const m = normalizeMarker({ mapId: 'm1', x: '12', y: 4, color: 'rot', icon: 'gibtsnicht', remindFt: -5 });
    expect(m.id).toMatch(/^mk_/);
    expect(m.x).toBe(12);
    expect(m.color).toBe(DEFAULT_MARKER_COLOR);
    expect(m.icon).toBe(DEFAULT_MARKER_ICON);
    expect(m.remindFt).toBe(0);
    expect(m.pin).toBeNull();
    expect(m.entries).toEqual([]);
  });
});

describe('Stecknadeln (für Spieler)', () => {
  const markers = {
    a: normalizeMarker({ id: 'a', mapId: 'm1', x: 10.4, y: 20.6, title: 'Geheim', pin: { title: 'Schild', text: 'Laden' }, entries: [{ type: 'note', text: 'Falle!' }] }),
    b: normalizeMarker({ id: 'b', mapId: 'm1', title: 'Nur DM' }),
    c: normalizeMarker({ id: 'c', mapId: 'm2', pin: { title: 'Andere Karte' } }),
  };
  it('nur freigegebene Marker der Karte, ohne Einträge oder DM-Titel', () => {
    const pins = pinsForMap(markers, 'm1');
    expect(pins).toHaveLength(1);
    expect(pins[0]).toEqual({ id: 'a', level: null, x: 10, y: 21, icon: 'event', color: DEFAULT_MARKER_COLOR, title: 'Schild', text: 'Laden' });
    expect(JSON.stringify(pins)).not.toContain('Falle');
    expect(JSON.stringify(pins)).not.toContain('Geheim');
  });
});

describe('Auswertungen', () => {
  it('Fortschritt zählt nur Stichpunkte', () => {
    const m = normalizeMarker({ entries: [{ type: 'note', done: true }, { type: 'note' }, { type: 'text', text: 'x' }] });
    expect(markerProgress(m)).toEqual({ done: 1, total: 2 });
  });
  it('Label fällt auf die Icon-Art zurück', () => {
    expect(markerLabel(normalizeMarker({ icon: 'trap' }))).toBe('Falle');
  });
  it('rollLabel', () => {
    expect(rollLabel(normalizeEntry({ type: 'roll', skill: 'perception', dc: 15 }))).toBe('Perception DC 15');
    expect(rollLabel(normalizeEntry({ type: 'roll', mode: 'save', ability: 'dex', dc: 12, label: 'Falle' }))).toBe('Falle: DEX Save DC 12');
  });
});

describe('Item-Karte: wer bekommt es?', () => {
  const claims = [{ id: '1', characterId: 7 }, { id: '2', characterId: 9 }, { id: '3', characterId: 7 }];
  it('Einzelstück: nur der Erste', () => {
    expect(resolveOfferTakers({ mode: 'one', claims })).toEqual([7]);
  });
  it('Einzelstück bleibt beim schon Vergebenen', () => {
    expect(resolveOfferTakers({ mode: 'one', takenBy: [9], claims })).toEqual([9]);
  });
  it('Jeder einmal: jeder Charakter genau einmal', () => {
    expect(resolveOfferTakers({ mode: 'each', claims })).toEqual([7, 9]);
  });
  it('an bestimmte Charaktere: andere gehen leer aus', () => {
    expect(resolveOfferTakers({ mode: 'each', to: [9], claims })).toEqual([9]);
  });
});
