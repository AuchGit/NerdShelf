import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseNsMap, buildNsMapEntities, isNsMap, levelGridFor, NsMapError, wallChecks } from '../nsMap';

const IMG = 'data:image/png;base64,' + 'A'.repeat(64);

const FILE = {
  format: 'nerdshelf-map',
  version: 1,
  name: 'Testtaverne',
  grid: { cols: 20, rows: 10, opacity: 0.3, style: 'dashed' },
  settings: { light: 'dim', roomsDark: true, fog: 'dynamic', lighting: true, worldShadow: true, sunFrom: 'NE', shadowLength: 30, contrast: 0.6 },
  levels: [
    {
      id: 'og', name: 'Obergeschoss', floor: 1, image: IMG,
      walls: [{ type: 'wall', points: [[2, 2], [8, 2], [8, 6], [2, 6]], closed: true }],
      lights: [{ at: [5, 4], preset: 'candle' }],
    },
    {
      id: 'eg', name: 'Erdgeschoss', floor: 0, image: IMG,
      walls: [
        { type: 'wall', points: [[2, 2], [8, 2], [8, 6], [2, 6], [2, 2]] },
        { type: 'door', from: [4, 2], to: [5, 2], locked: true },
        { type: 'window', from: [8, 3], to: [8, 4], milky: true },
        { type: 'fence', points: [[10, 1], [14, 1]] },
        { type: 'wall', from: [0, 0], to: [1, 0], blocks: { sight: false } },
      ],
      lights: [{ at: [3.5, 3.5], preset: 'torch', switchable: false }, { at: [12, 8], bright: 10, dim: 5, color: '#88ccff', on: false }],
      terrain: [{ kind: 'difficult', rects: [[12, 5, 3, 2]] }, { kind: 'climb', heightFt: 10, cells: [[1, 1]] }],
      darkness: [{ at: [15, 2], radius: 2 }],
    },
    { id: 'k', name: 'Keller', floor: -1 },
  ],
  transitions: [
    { kind: 'stairs', name: 'Treppe', from: { level: 'eg', cell: [7, 5] }, to: { level: 'og', cell: [7, 5] } },
    { kind: 'ladder', from: { level: 'eg', cell: [3, 5] }, to: { level: 'k', cell: [3, 5] } },
    { kind: 'portal', from: { level: 'eg', cell: [18, 8] }, to: { level: 'eg', cell: [1, 8] }, oneWay: true },
  ],
};

describe('parseNsMap', () => {
  it('erkennt das Format', () => {
    expect(isNsMap(FILE)).toBe(true);
    expect(isNsMap({ resolution: {} })).toBe(false);
  });

  it('normalisiert Einstellungen, Ebenen und Wände', () => {
    const s = parseNsMap(FILE);
    expect(s.cols).toBe(20);
    expect(s.gridStyle).toEqual({ opacity: 0.3, style: 'dashed' });
    expect(s.settings).toMatchObject({ lightBaseline: 'dim', enclosedDark: true, fogMode: 'dynamic', lightingEnabled: true, worldShadowStrength: 1, lightContrast: 0.6 });
    // Licht kommt von NE (315°) → Schatten fällt nach SW (135°).
    expect(s.settings.worldShadowDir).toBe(135);
    expect(s.settings.worldShadowLen).toBe(30);
    // Basis (floor 0) steht vorne.
    expect(s.levels.map((l) => l.key)).toEqual(['eg', 'og', 'k']);
    const eg = s.levels[0];
    expect(eg.walls.filter((w) => w.kind === 'both')).toHaveLength(5); // 4 Raumseiten + 1
    expect(eg.walls.find((w) => w.kind === 'door')).toMatchObject({ playerOpen: false });
    expect(eg.walls.find((w) => w.kind === 'window')).toMatchObject({ milky: true });
    expect(eg.walls.find((w) => w.kind === 'movement')).toBeTruthy();
    expect(eg.walls.find((w) => w.blockSight === false)).toBeTruthy();
    // closed: true schließt den Zug.
    expect(s.levels[1].walls).toHaveLength(4);
  });

  it('Lichter: Preset + Überschreibungen, dim nie kleiner als bright', () => {
    const eg = parseNsMap(FILE).levels[0];
    expect(eg.lights[0]).toMatchObject({ brightFt: 20, dimFt: 40, playerSwitch: false, preset: 'torch' });
    expect(eg.lights[1]).toMatchObject({ brightFt: 10, dimFt: 10, color: '#88ccff', enabled: false });
  });

  it('Gelände aus Rechtecken und Einzelfeldern', () => {
    const eg = parseNsMap(FILE).levels[0];
    expect(eg.terrain[0].cells).toHaveLength(6);
    expect(eg.terrain[0].cells).toContain('14,6');
    expect(eg.terrain[1]).toMatchObject({ kind: 'climb', ft: 10, cells: ['1,1'] });
  });

  it('Kletterfläche mit offenen Kanten (Rampe), sichtbare Hindernisse, Symbolbreite', () => {
    const f = {
      ...FILE,
      levels: [{
        id: 'eg', floor: 0, image: IMG,
        walls: [
          { type: 'wall', points: [[10, 3], [11, 3], [11, 4], [10, 4]], closed: true, seeThrough: true, noRoof: true },
          { type: 'door', from: [2, 2], to: [3, 2], widthCells: 5 },
        ],
        terrain: [{ kind: 'climb', heightFt: 10, rects: [[4, 4, 3, 2]], openEdges: [[4, 5, 'S'], [6, 4, 'E'], [9, 9, 'N'], [4, 4, 'X']] }],
      }],
      transitions: [],
    };
    const s = parseNsMap(f);
    const eg = s.levels[0];
    expect(eg.terrain[0].disabledEdges.sort()).toEqual(['4,5:B', '6,4:R']);
    expect(s.warnings.filter((w) => /openEdges|offene Kante/.test(w))).toHaveLength(2);
    expect(eg.walls.filter((w) => w.seeThrough && w.noRoof)).toHaveLength(4);
    expect(eg.walls.find((w) => w.kind === 'door').widthCells).toBe(2);
    const ents = buildNsMapEntities(s, { eg: { id: 'L0', sx: 50, sy: 50 } });
    expect(ents.terrain[0].disabledEdges.sort()).toEqual(['4,5:B', '6,4:R']);
  });

  it('sammelt alle Fehler auf einmal', () => {
    const bad = { ...FILE, grid: {}, levels: [{ id: 'eg', floor: 0, walls: [{ type: 'mauer', points: [[0, 0], [1, 0]] }] }], transitions: [{ kind: 'stairs', from: { level: 'eg', cell: [0, 0] }, to: { level: 'x', cell: [0, 0] } }] };
    let err = null;
    try { parseNsMap(bad); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(NsMapError);
    expect(err.problems.length).toBeGreaterThanOrEqual(4); // grid, type, image, transition-level
  });
});

describe('buildNsMapEntities', () => {
  const spec = parseNsMap(FILE);
  const info = { eg: { id: 'L0', sx: 70, sy: 70 }, og: { id: 'L1', sx: 50, sy: 50 }, k: { id: 'L2', sx: 70, sy: 70 } };
  const e = buildNsMapEntities(spec, info);

  it('rechnet Felder in Pixel je Ebene um', () => {
    const door = e.walls.find((w) => w.kind === 'door');
    expect(door).toMatchObject({ a: { x: 280, y: 140 }, b: { x: 350, y: 140 }, level: 'L0' });
    const ogWall = e.walls.find((w) => w.level === 'L1');
    expect(ogWall.a).toEqual({ x: 100, y: 100 });
    expect(e.lights.find((l) => l.level === 'L1')).toMatchObject({ x: 250, y: 200 });
    expect(e.darkness[0]).toMatchObject({ x: 1050, y: 140, r: 140, level: 'L0' });
    expect(e.terrain[0]).toMatchObject({ level: 'L0', disabledEdges: [] });
  });

  it('Übergänge: beidseitig verbunden, oneWay nur in eine Richtung', () => {
    expect(e.transitions).toHaveLength(6);
    const stairsEg = e.transitions.find((t) => t.kind === 'stairs' && t.level === 'L0');
    expect(stairsEg.exits).toEqual([{ toLevel: 'L1', col: 7, row: 5 }]);
    const stairsOg = e.transitions.find((t) => t.kind === 'stairs' && t.level === 'L1');
    expect(stairsOg.exits).toEqual([{ toLevel: 'L0', col: 7, row: 5 }]);
    const pIn = e.transitions.find((t) => t.kind === 'portal' && t.col === 18);
    const pOut = e.transitions.find((t) => t.kind === 'portal' && t.col === 1);
    expect(pIn.exits).toHaveLength(1);
    expect(pOut.exits).toHaveLength(0);
    expect(e.conflicts).toEqual([]);
  });

  it('meldet Typ-Konflikte am selben Feld', () => {
    const s2 = parseNsMap({ ...FILE, transitions: [...FILE.transitions, { kind: 'portal', from: { level: 'eg', cell: [7, 5] }, to: { level: 'eg', cell: [0, 0] } }] });
    expect(buildNsMapEntities(s2, info).conflicts.length).toBe(1);
  });
});

describe('levelGridFor', () => {
  it('quadratisch, wenn Bild und Feldzahl passen', () => {
    expect(levelGridFor(1400, 700, 20, 10)).toMatchObject({ size: 70, sizeX: null, offsetX: 0 });
  });
  it('rechteckige Zellen, wenn das Bild verzerrt ist', () => {
    const g = levelGridFor(1400, 800, 20, 10);
    expect(g.sizeX).toBe(70);
    expect(g.sizeY).toBe(80);
  });
});

describe('docs/kartenformat/vorlage.nsmap', () => {
  it('ist eine gültige Kartendatei mit allen Bausteinen', () => {
    const raw = readFileSync(fileURLToPath(new URL('../../../../../../docs/kartenformat/vorlage.nsmap', import.meta.url)), 'utf8');
    const spec = parseNsMap(JSON.parse(raw));
    expect(spec.warnings).toEqual([]);
    expect(spec.levels.map((l) => l.floor)).toEqual([0, 1]);
    const kinds = new Set(spec.levels.flatMap((l) => l.walls.map((w) => w.kind)));
    for (const k of ['both', 'door', 'window', 'cover', 'movement']) expect(kinds.has(k)).toBe(true);
    expect(spec.levels[0].terrain.map((t) => t.kind).sort()).toEqual(['climb', 'difficult']);
    expect(spec.levels[0].terrain.find((t) => t.kind === 'climb').disabledEdges).toEqual(['12,5:L']);
    expect(spec.levels[0].walls.some((w) => w.seeThrough && w.noRoof && w.kind === 'both')).toBe(true);
    expect(spec.levels[0].walls.some((w) => w.seeThrough && w.noRoof && w.kind === 'cover')).toBe(true);
    expect(spec.levels[0].darkness.length).toBe(1);
    const info = Object.fromEntries(spec.levels.map((l, i) => [l.key, { id: `L${i}`, sx: 40, sy: 40 }]));
    const ents = buildNsMapEntities(spec, info);
    expect(ents.conflicts).toEqual([]);
    expect(new Set(ents.transitions.map((t) => t.kind))).toEqual(new Set(['stairs', 'portal']));
    expect(ents.markers.length).toBe(2);
    expect(spec.homebrew.counts).toEqual({ creatures: 1, items: 1 });
  });
});

describe('DM-Marker und mitgeliefertes Homebrew', () => {
  const withMarkers = {
    ...FILE,
    homebrew: {
      _meta: { sources: [{ json: 'TESTABENTEUER' }] },
      monster: [{ name: 'Wärter Grimm', size: ['M'], hp: { average: 22 }, cr: '1', disposition: 'Neutral' }],
      item: [{ name: 'Rostiger Schlüssel', type: 'G' }],
    },
    levels: FILE.levels.map((l) => (l.id !== 'eg' ? l : {
      ...l,
      markers: [
        {
          at: [5.5, 4.5], title: 'Kammer', icon: 'NPC', remindFt: 15, pin: { title: 'Tür', text: 'Abgeschlossen' },
          entries: [
            'Geruch nach Schwefel erwähnen',
            { type: 'roll', skill: 'Perception', dc: 15, label: 'Falltür' },
            { type: 'creature', ref: 'Wärter Grimm', note: 'redet nur gegen Gold' },
            { type: 'item', ref: 'Rostiger Schlüssel' },
            { type: 'handout', title: 'Brief', body: '**Geh nicht in den Keller.**', language: 'elvish' },
            { type: 'journal', journalId: 'x' },
            { type: 'quatsch' },
            { type: 'item' },
          ],
        },
        { title: 'ohne Ort' },
      ],
    })),
  };
  const spec = parseNsMap(withMarkers);

  it('liest Marker mit Einträgen, meldet Unbrauchbares', () => {
    const eg = spec.levels.find((l) => l.key === 'eg');
    expect(eg.markers).toHaveLength(1);
    const m = eg.markers[0];
    expect(m).toMatchObject({ at: { x: 5.5, y: 4.5 }, title: 'Kammer', icon: 'npc', remindFt: 15, pin: { title: 'Tür', text: 'Abgeschlossen' } });
    expect(m.entries.map((e) => e.type)).toEqual(['note', 'roll', 'creature', 'item', 'handout']);
    expect(m.entries[0].text).toBe('Geruch nach Schwefel erwähnen');
    const w = spec.warnings.join('\n');
    expect(w).toMatch(/Journal-Verweise/);
    expect(w).toMatch(/type „quatsch"/);
    expect(w).toMatch(/Item braucht "ref"/);
    expect(w).toMatch(/at \[x, y\] fehlt/);
  });

  it('liest das mitgelieferte Homebrew', () => {
    expect(spec.homebrew.counts).toEqual({ creatures: 1, items: 1 });
    const npc = spec.homebrew.entries.find((e) => e.kind === 'creatures').entry;
    expect(npc).toMatchObject({ source: 'TESTABENTEUER', disposition: 'neutral' });
  });

  it('rechnet Marker in Pixel der Ebene um', () => {
    const info = { eg: { id: 'L0', sx: 70, sy: 70 }, og: { id: 'L1', sx: 50, sy: 50 }, k: { id: 'L2', sx: 70, sy: 70 } };
    const e = buildNsMapEntities(spec, info);
    expect(e.markers).toHaveLength(1);
    expect(e.markers[0]).toMatchObject({ x: 385, y: 315, level: 'L0', title: 'Kammer' });
    expect(e.markers[0].at).toBeUndefined();
  });

  it('Datei ohne Marker bleibt wie bisher', () => {
    const plain = parseNsMap(FILE);
    expect(plain.homebrew).toBeNull();
    expect(plain.levels.every((l) => l.markers.length === 0)).toBe(true);
  });
});

describe('Wandprüfungen', () => {
  const lvl = (extra) => ({ walls: [], lights: [], markers: [], tokens: [], ...extra });

  it('meldet eine Lücke zwischen Wandende und Wand genau einmal', () => {
    const w = wallChecks(lvl({ walls: [
      { type: 'wall', points: [[2, 2], [10, 2]] },
      { type: 'wall', points: [[5, 2.3], [5, 8]] },
    ] }), 20, 20, [], 'E');
    expect(w).toHaveLength(1);
    expect(w[0]).toMatch(/Wand 2: Lücke von 0\.30 Feldern/);
  });

  it('angeschlossene, überstehende und frei stehende Wände sind in Ordnung', () => {
    const w = wallChecks(lvl({ walls: [
      { type: 'wall', points: [[2, 2], [10, 2]] },
      { type: 'wall', points: [[5, 2], [5, 8]] },        // genau angeschlossen
      { type: 'wall', points: [[7, 1.8], [7, 8]] },      // läuft drüber hinaus
      { type: 'wall', points: [[15, 10], [15, 14]] },    // frei stehend
      { type: 'wall', points: [[0, 5], [3, 5]] },        // am Kartenrand
    ] }), 20, 20, [], 'E');
    expect(w).toEqual([]);
  });

  it('meldet ein Licht in der Wand', () => {
    const w = wallChecks(lvl({ walls: [{ type: 'wall', points: [[2, 2], [10, 2]] }], lights: [{ at: [4, 2.05] }] }), 20, 20, [], 'E');
    expect(w.join()).toMatch(/Licht 1: sitzt in einer Wand/);
  });

  it('meldet einen geschlossenen Raum mit Inhalt, aber ohne Zugang', () => {
    const room = { type: 'wall', points: [[2, 2], [8, 2], [8, 6], [2, 6]], closed: true };
    const marker = { at: [4, 4] };
    expect(wallChecks(lvl({ walls: [room], markers: [marker] }), 20, 20, [], 'E').join()).toMatch(/geschlossener Raum/);
    // mit Tür, mit Treppe hinein oder leer: kein Hinweis
    expect(wallChecks(lvl({ walls: [room, { type: 'door', from: [4, 2], to: [5, 2] }], markers: [marker] }), 20, 20, [], 'E')).toEqual([]);
    expect(wallChecks(lvl({ walls: [room], markers: [marker] }), 20, 20, [[3, 3]], 'E')).toEqual([]);
    expect(wallChecks(lvl({ walls: [room] }), 20, 20, [], 'E')).toEqual([]);
  });

  it('die Beispieldatei bleibt ohne Wandhinweise', () => {
    const { warnings } = parseNsMap(FILE);
    expect(warnings.filter((w) => /Lücke|sitzt in einer Wand|geschlossener Raum/.test(w))).toEqual([]);
  });
});
