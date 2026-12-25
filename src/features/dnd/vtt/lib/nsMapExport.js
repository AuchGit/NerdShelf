// Bestehende Karte → NerdShelf-Kartendatei (.nsmap), die Umkehrung von
// buildNsMapEntities (nsMap.js). Damit lässt sich eine Karte weitergeben
// (z. B. an Claude), bearbeiten und als Ersatz wieder einspielen.
//
// Koordinaten werden im Raster der jeweiligen Ebene in Felder umgerechnet
// (mit Raster-Versatz), Bilder stehen als Verweis „nerdshelf:karte/<Karte>/<Ebene>"
// in der Datei: beim Einspielen in dieselbe Kampagne bleibt das vorhandene
// Bild, ohne neu hochzuladen. Rein, ohne Store-Zugriff.
import { DEFAULT_GRID, LIGHT_ICONS, WALL_TYPES } from './constants';
import { NSMAP_FORMAT, NSMAP_VERSION, levelImageRef } from './nsMap';
import { normalizeEntry } from './markers';

const r3 = (v) => Math.round(v * 1000) / 1000;
const WALL_NAMES = { both: 'wall', movement: 'fence' };
const EDGE_NAMES = { T: 'N', R: 'E', B: 'S', L: 'W' };
const COMPASS_BY_DEG = { 0: 'E', 45: 'SE', 90: 'S', 135: 'SW', 180: 'W', 225: 'NW', 270: 'N', 315: 'NE' };

/** Bild + Raster einer Ebene (eigenes Bild oder das der Basiskarte). */
export function levelGeometry(map, level) {
  const own = !!(level && level.imageUrl);
  const grid = { ...DEFAULT_GRID, ...((own && level.grid) || map.grid || {}) };
  const width = own ? level.width : map.width;
  const height = own ? level.height : map.height;
  const sx = grid.sizeX || grid.size;
  const sy = grid.sizeY || grid.size;
  const ox = grid.offsetX || 0;
  const oy = grid.offsetY || 0;
  return {
    own,
    imageUrl: own ? level.imageUrl : map.imageUrl,
    imagePath: own ? level.imagePath || null : map.imagePath || null,
    width, height, grid, sx, sy, ox, oy,
    cols: Math.max(1, Math.round((width - ox) / sx)),
    rows: Math.max(1, Math.round((height - oy) / sy)),
  };
}

/** Ebenen einer Karte; ältere Karten ohne Ebenen-Liste haben nur die Basis. */
export function mapLevels(map) {
  return map.levels?.length ? map.levels : [{ id: null, name: 'Erdgeschoss', floor: 0 }];
}

function wallProps(w) {
  const p = { type: WALL_NAMES[w.kind] || (WALL_TYPES[w.kind] ? w.kind : 'wall') };
  if ((w.kind === 'door' || w.kind === 'window') && w.open) p.open = true;
  if ((w.kind === 'door' || w.kind === 'window') && w.playerOpen === false) p.locked = true;
  if (w.kind === 'window' && w.milky) p.milky = true;
  if (w.kind === 'window' && w.color) p.color = w.color;
  if ((w.kind === 'door' || w.kind === 'window') && w.widthCells != null) p.widthCells = w.widthCells;
  if (w.heightFt != null && w.heightFt > 0) p.heightFt = w.heightFt;
  if (w.noRoof) p.noRoof = true;
  if (w.seeThrough) p.seeThrough = true;
  if (w.seeOutFt != null) p.seeOutFt = w.seeOutFt;
  if (w.seeFarFt != null && w.seeFarFt > 0) p.seeFarFt = w.seeFarFt;
  const blocks = {};
  if (typeof w.blockMove === 'boolean') blocks.move = w.blockMove;
  if (typeof w.blockLight === 'boolean') blocks.light = w.blockLight;
  if (typeof w.blockSight === 'boolean') blocks.sight = w.blockSight;
  if (Object.keys(blocks).length) p.blocks = blocks;
  return p;
}

// Wandstücke mit gleichen Eigenschaften, die aneinander anschließen, zu einem
// Linienzug zusammenfassen — kürzer und für Menschen (und Claude) lesbarer.
function exportWalls(walls, C) {
  const out = [];
  let cur = null; let curKey = '';
  for (const w of walls) {
    const props = wallProps(w);
    const key = JSON.stringify(props);
    const a = C(w.a); const b = C(w.b);
    const last = cur?.points[cur.points.length - 1];
    if (cur && key === curKey && last[0] === a[0] && last[1] === a[1]) { cur.points.push(b); continue; }
    cur = { ...props, points: [a, b] };
    curKey = key;
    out.push(cur);
  }
  return out;
}

function exportLight(l, C) {
  const out = { at: C(l), bright: l.brightFt, dim: l.dimFt, color: l.color };
  if (l.enabled === false) out.on = false;
  if (l.playerSwitch) out.switchable = true;
  if (l.heightFt != null) out.heightFt = l.heightFt;
  const icon = Object.entries(LIGHT_ICONS).find(([k, v]) => k && v.src === l.icon);
  if (icon) out.icon = icon[0];
  return out;
}

function exportTerrain(t) {
  const cells = (t.cells || []).map((k) => k.split(',').map(Number));
  const out = { kind: t.kind, cells };
  if (t.kind === 'climb') out.heightFt = t.ft ?? 5;
  if (t.visible === false) out.visible = false;
  const edges = (t.disabledEdges || []).map((e) => {
    const [cell, side] = String(e).split(':');
    const [c, r] = cell.split(',').map(Number);
    return [c, r, EDGE_NAMES[side] || side];
  });
  if (edges.length) out.openEdges = edges;
  return out;
}

function exportMarker(m, C) {
  const out = { at: C(m), title: m.title || '' };
  if (m.icon) out.icon = m.icon;
  if (m.color) out.color = m.color;
  if (m.remindFt != null) out.remindFt = m.remindFt;
  if (m.done) out.done = true;
  if (m.pin) out.pin = { title: m.pin.title || '', text: m.pin.text || '' };
  // Einträge so, wie sie gespeichert sind (Items/NPCs mit vollen Daten), nur
  // ohne interne Ids und Journal-Verweise (die gibt es in Dateien nicht).
  out.entries = (m.entries || []).filter((e) => e && e.type !== 'journal').map((e) => {
    const { id: _id, ...rest } = normalizeEntry(e); void _id;
    return rest;
  });
  return out;
}

// Übergangsfelder (je Feld mit Ausgängen) → Verbindungen von Feld zu Feld.
function exportTransitions(transitions, levelKey) {
  const out = [];
  const seen = new Set();
  const k = (lvl, col, row) => `${lvl}|${col}|${row}`;
  const fields = new Map(transitions.map((t) => [k(t.level, t.col, t.row), t]));
  for (const t of transitions) {
    for (const e of t.exits || []) {
      const pair = [k(t.level, t.col, t.row), k(e.toLevel, e.col, e.row)];
      if (seen.has(pair.join('>'))) continue;
      seen.add(pair.join('>'));
      const back = fields.get(pair[1]);
      const twoWay = !!back?.exits?.some((x) => x.toLevel === t.level && x.col === t.col && x.row === t.row);
      if (twoWay) seen.add(`${pair[1]}>${pair[0]}`);
      const item = {
        kind: t.kind || 'stairs',
        from: { level: levelKey(t.level), cell: [t.col, t.row] },
        to: { level: levelKey(e.toLevel), cell: [e.col, e.row] },
      };
      if (t.name || back?.name) item.name = t.name || back.name;
      if (!twoWay) item.oneWay = true;
      out.push(item);
    }
  }
  return out;
}

function exportSettings(map) {
  const s = {};
  if (map.lightBaseline) s.light = map.lightBaseline;
  if (typeof map.enclosedDark === 'boolean') s.roomsDark = map.enclosedDark;
  s.fog = map.fogMode === 'none' ? 'none' : 'dynamic';
  if (typeof map.lightingEnabled === 'boolean') s.lighting = map.lightingEnabled;
  if (map.worldShadowStrength != null) s.worldShadow = map.worldShadowStrength > 0;
  if (map.worldShadowDir != null) {
    const from = (((map.worldShadowDir + 180) % 360) + 360) % 360;
    s.sunFrom = COMPASS_BY_DEG[from] || from;
  }
  if (map.worldShadowLen != null) s.shadowLength = map.worldShadowLen;
  if (map.lightContrast != null) s.contrast = map.lightContrast;
  if (map.lightBlur != null) s.softness = map.lightBlur;
  return s;
}

// NPC-Figur → { ref, at, name?, hidden? } (ref = Name des Statblocks).
function exportToken(t, C) {
  const out = { ref: t.statblock.name, at: C(t) };
  if (t.name && t.name !== t.statblock.name) out.name = t.name;
  if ((t.conditions || []).includes('invisible')) out.hidden = true;
  return out;
}

/**
 * @param o.map          Karte aus dem Store
 * @param o.walls        Wände der Karte (alle Ebenen)
 * @param o.lights       Lichter der Karte
 * @param o.transitions  Übergangsfelder der Karte
 * @param o.markers      DM-Marker der Karte
 * @param [o.tokens]     Figuren der Karte; NPCs mit Statblock gehen als tokens mit
 *                       (Name als Verweis), damit Claude sieht, wer wo steht
 * @param [o.ziel]       { kampagne, kampagneName } — wohin die Datei zurück soll
 * @returns {{ data: object, levels: { key, name, geo }[] }}
 */
export function exportNsMap({ map, walls = [], lights = [], transitions = [], markers = [], tokens = [], ziel = null }) {
  const levels = mapLevels(map);
  const baseId = levels[0].id;
  const baseGeo = levelGeometry(map, levels[0]);
  // Datei-Schlüssel einer Ebene: ihre Id (bleibt beim Ersetzen erhalten).
  const key = (id) => String(id || baseId || 'basis');
  const onLevel = (list, id) => list.filter((x) => (x.level || baseId) === id || (!x.level && id === baseId));

  const outLevels = []; const info = [];
  for (const l of levels) {
    const geo = levelGeometry(map, l);
    const C = (p) => [r3((p.x - geo.ox) / geo.sx), r3((p.y - geo.oy) / geo.sy)];
    const out = { id: key(l.id), name: l.name || 'Ebene', floor: l.floor ?? 0 };
    if (l === levels[0] || geo.own) out.image = levelImageRef(map.id, l.id);
    const ws = exportWalls(onLevel(walls, l.id), C);
    if (ws.length) out.walls = ws;
    const ls = onLevel(lights, l.id).map((x) => exportLight(x, C));
    if (ls.length) out.lights = ls;
    const ts = onLevel(map.terrain || [], l.id).map(exportTerrain);
    if (ts.length) out.terrain = ts;
    const r = (geo.sx + geo.sy) / 2;
    const ds = onLevel(map.darkness || [], l.id).map((d) => ({ at: C(d), radius: r3(d.r / r) }));
    if (ds.length) out.darkness = ds;
    const ms = onLevel(markers, l.id).map((m) => exportMarker(m, C));
    if (ms.length) out.markers = ms;
    const tk = onLevel(tokens.filter((t) => t.kind === 'npc' && t.statblock?.name), l.id).map((t) => exportToken(t, C));
    if (tk.length) out.tokens = tk;
    outLevels.push(out);
    info.push({ key: out.id, id: l.id, name: out.name, geo });
  }

  const g = map.grid || {};
  const grid = { cols: baseGeo.cols, rows: baseGeo.rows };
  for (const f of ['color', 'opacity', 'thickness', 'style']) if (g[f] != null) grid[f] = g[f];

  // „ziel" zuerst: NerdShelf erkennt das Ziel, ohne die ganze Datei zu lesen.
  const data = {
    ...(ziel ? { ziel: { ...ziel, karte: map.id, karteName: map.name || '' } } : {}),
    format: NSMAP_FORMAT,
    version: NSMAP_VERSION,
    name: map.name || 'Karte',
    grid,
    settings: exportSettings(map),
    levels: outLevels,
  };
  const tr = exportTransitions(transitions, key);
  if (tr.length) data.transitions = tr;
  return { data, levels: info };
}
