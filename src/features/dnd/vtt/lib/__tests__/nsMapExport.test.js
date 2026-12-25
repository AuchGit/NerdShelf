import { describe, it, expect } from 'vitest';
import { exportNsMap, levelGeometry } from '../nsMapExport';
import { parseNsMap, buildNsMapEntities, parseLevelImageRef, levelImageRef } from '../nsMap';

// Karte mit verschobenem, leicht rechteckigem Raster und einer Bild-Ebene.
const MAP = {
  id: 'map_t1', name: 'Kellergewölbe', imageUrl: 'https://x/base.webp', imagePath: 'c1/base.webp',
  width: 1430, height: 735, grid: { size: 70, offsetX: 20, offsetY: 35, color: '#112233', opacity: 0.4 },
  levels: [
    { id: 'lvl_eg', name: 'Erdgeschoss', floor: 0 },
    { id: 'lvl_k', name: 'Keller', floor: -1, imageUrl: 'https://x/k.webp', imagePath: 'c1/k.webp', width: 1000, height: 500, grid: { size: 50, offsetX: 0, offsetY: 0 } },
  ],
  lightBaseline: 'dim', enclosedDark: true, fogMode: 'dynamic', lightingEnabled: true,
  worldShadowStrength: 1, worldShadowDir: 135, worldShadowLen: 30,
  terrain: [{ id: 't1', kind: 'climb', ft: 10, visible: true, cells: ['2,3', '3,3'], disabledEdges: ['2,3:L'], level: 'lvl_eg' }],
  darkness: [{ id: 'd1', x: 160, y: 175, r: 140, level: 'lvl_k' }],
};
const px = (geo, c, r) => ({ x: geo.ox + c * geo.sx, y: geo.oy + r * geo.sy });
const g0 = levelGeometry(MAP, MAP.levels[0]);
const g1 = levelGeometry(MAP, MAP.levels[1]);
const WALLS = [
  { id: 'w1', mapId: 'map_t1', level: 'lvl_eg', kind: 'both', a: px(g0, 1, 1), b: px(g0, 5, 1) },
  { id: 'w2', mapId: 'map_t1', level: 'lvl_eg', kind: 'both', a: px(g0, 5, 1), b: px(g0, 5, 4) },
  { id: 'w3', mapId: 'map_t1', level: 'lvl_eg', kind: 'door', a: px(g0, 2, 4), b: px(g0, 3, 4), playerOpen: false, open: false },
  { id: 'w4', mapId: 'map_t1', level: 'lvl_k', kind: 'window', a: px(g1, 0, 0), b: px(g1, 0, 2), milky: true },
];
const LIGHTS = [{ id: 'l1', mapId: 'map_t1', level: 'lvl_eg', ...px(g0, 3.5, 2.5), brightFt: 20, dimFt: 40, color: '#ffb866', enabled: true, playerSwitch: true, icon: '/Assets/map/torch.svg' }];
const TRANSITIONS = [
  { id: 'tr1', mapId: 'map_t1', level: 'lvl_eg', col: 4, row: 2, kind: 'stairs', name: 'Kellertreppe', exits: [{ toLevel: 'lvl_k', col: 1, row: 1 }] },
  { id: 'tr2', mapId: 'map_t1', level: 'lvl_k', col: 1, row: 1, kind: 'stairs', name: '', exits: [{ toLevel: 'lvl_eg', col: 4, row: 2 }] },
];
const MARKERS = [{ id: 'm1', mapId: 'map_t1', level: 'lvl_k', ...px(g1, 6, 3), title: 'Truhe', icon: 'loot', entries: [{ id: 'e1', type: 'note', text: '50 gp' }] }];

describe('exportNsMap', () => {
  const { data } = exportNsMap({ map: MAP, walls: WALLS, lights: LIGHTS, transitions: TRANSITIONS, markers: MARKERS, ziel: { kampagne: 'c1', kampagneName: 'Test' } });

  it('schreibt eine gültige Datei mit Verweisen auf die vorhandenen Bilder', () => {
    expect(Object.keys(data)[0]).toBe('ziel');
    expect(data.ziel).toMatchObject({ kampagne: 'c1', karte: 'map_t1', karteName: 'Kellergewölbe' });
    expect(data.grid).toMatchObject({ cols: 20, rows: 10, color: '#112233' });
    expect(data.levels.map((l) => l.image)).toEqual([levelImageRef('map_t1', 'lvl_eg'), levelImageRef('map_t1', 'lvl_k')]);
    expect(parseLevelImageRef(data.levels[1].image)).toEqual({ mapId: 'map_t1', levelId: 'lvl_k' });
    // Zusammenhängende Wandstücke → ein Linienzug; Tür abgeschlossen.
    expect(data.levels[0].walls[0]).toEqual({ type: 'wall', points: [[1, 1], [5, 1], [5, 4]] });
    expect(data.levels[0].walls[1]).toMatchObject({ type: 'door', locked: true });
    expect(data.levels[0].lights[0]).toMatchObject({ at: [3.5, 2.5], icon: 'torch', switchable: true });
    expect(data.levels[0].terrain[0]).toMatchObject({ kind: 'climb', heightFt: 10, openEdges: [[2, 3, 'W']] });
    expect(data.settings).toMatchObject({ light: 'dim', roomsDark: true, sunFrom: 'NE', shadowLength: 30 });
    // Gegenseitige Treppe → EINE Verbindung ohne oneWay.
    expect(data.transitions).toEqual([{ kind: 'stairs', from: { level: 'lvl_eg', cell: [4, 2] }, to: { level: 'lvl_k', cell: [1, 1] }, name: 'Kellertreppe' }]);
    expect(data.levels[1].markers[0]).toMatchObject({ at: [6, 3], title: 'Truhe', entries: [{ type: 'note', text: '50 gp' }] });
  });

  it('übersteht Prüfung und Rückrechnung mit dem Raster der Karte ohne Versatz', () => {
    const spec = parseNsMap(JSON.parse(JSON.stringify(data)));
    expect(spec.ziel).toMatchObject({ kampagne: 'c1', karte: 'map_t1' });
    const info = {
      lvl_eg: { id: 'lvl_eg', sx: g0.sx, sy: g0.sy, ox: g0.ox, oy: g0.oy },
      lvl_k: { id: 'lvl_k', sx: g1.sx, sy: g1.sy, ox: g1.ox, oy: g1.oy },
    };
    const ents = buildNsMapEntities(spec, info);
    const seg = (w) => [w.a.x, w.a.y, w.b.x, w.b.y];
    expect(ents.walls.map(seg)).toEqual(WALLS.map(seg));
    expect(ents.walls[2]).toMatchObject({ kind: 'door', playerOpen: false });
    expect(ents.walls[3]).toMatchObject({ kind: 'window', milky: true, level: 'lvl_k' });
    expect(ents.lights[0]).toMatchObject({ x: LIGHTS[0].x, y: LIGHTS[0].y, playerSwitch: true });
    expect(ents.darkness[0]).toMatchObject({ x: 160, y: 175, r: 140, level: 'lvl_k' });
    expect(ents.markers[0]).toMatchObject({ x: MARKERS[0].x, y: MARKERS[0].y, level: 'lvl_k' });
    expect(ents.terrain[0]).toMatchObject({ cells: ['2,3', '3,3'], disabledEdges: ['2,3:L'], ft: 10 });
    const fields = ents.transitions.map((t) => `${t.level}:${t.col},${t.row}>${t.exits.map((e) => `${e.toLevel}:${e.col},${e.row}`).join('|')}`);
    expect(fields.sort()).toEqual(['lvl_eg:4,2>lvl_k:1,1', 'lvl_k:1,1>lvl_eg:4,2']);
  });

  it('kommt mit alten Karten ohne Ebenen-Liste zurecht', () => {
    const { data: d } = exportNsMap({ map: { id: 'm0', name: 'Alt', imageUrl: 'u', width: 700, height: 700, grid: { size: 70 } }, walls: [{ kind: 'both', a: { x: 0, y: 0 }, b: { x: 70, y: 0 } }] });
    expect(d.levels).toHaveLength(1);
    expect(d.levels[0]).toMatchObject({ id: 'basis', floor: 0, image: 'nerdshelf:karte/m0/basis', walls: [{ type: 'wall', points: [[0, 0], [1, 0]] }] });
    expect(() => parseNsMap(d)).not.toThrow();
  });
});
