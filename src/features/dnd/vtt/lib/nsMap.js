// NerdShelf-Kartendatei (.nsmap): ein komplettes Karten-Setup in EINER
// JSON-Datei — Ebenen mit eigenen Bildern, Raster, Wände/Türen/Fenster,
// Lichter, Gelände, Dunkelflächen, Treppen/Leitern/Portale und die
// Licht-/Fog-Einstellungen. Spezifikation: docs/kartenformat/README.md.
//
// Koordinaten stehen in FELDERN, (0,0) = linke obere Bildecke, x nach rechts,
// y nach unten, Bruchteile erlaubt (Wände/Lichter) — so muss niemand, der eine
// Datei erzeugt (von Hand, per Skript, per Konverter), mit Pixeln rechnen.
//
// Dieses Modul ist rein: prüfen + in Spieltisch-Objekte umrechnen. Bild-Upload
// und Anlegen im Store macht nsMapImport.js.
import { WALL_TYPES, LIGHT_PRESETS, LIGHT_ICONS, TRANSITION_KINDS, GRID_STYLES, DEFAULT_LIGHT } from './constants';
import { MARKER_ICONS, ENTRY_TYPES, normalizeEntry } from './markers';
import { INGAME_LANGUAGES } from './fantasyLanguage';
import { isHomebrewFile, parseHomebrewFile } from '../../homebrew/lib/homebrewFile';

export const NSMAP_FORMAT = 'nerdshelf-map';
export const NSMAP_VERSION = 1;
export const isNsMap = (data) => !!data && typeof data === 'object' && data.format === NSMAP_FORMAT;

// Bild einer vorhandenen Ebene derselben Kampagne statt neuer Bilddaten
// (so exportiert nsMapExport.js): beim Einspielen wird nichts hochgeladen.
const LEVEL_IMAGE_REF = /^nerdshelf:karte\/([^/\s]+)\/([^/\s]+)$/;
export const levelImageRef = (mapId, levelId) => `nerdshelf:karte/${mapId}/${levelId || 'basis'}`;
export function parseLevelImageRef(s) {
  const m = typeof s === 'string' ? LEVEL_IMAGE_REF.exec(s.trim()) : null;
  return m ? { mapId: m[1], levelId: m[2] === 'basis' ? null : m[2] } : null;
}

// Wohin eine Datei gehört (Kampagne, ggf. zu ersetzende Karte). Optional; setzt
// die Claude-Erweiterung bzw. der Export. Unbekannte Felder bleiben weg.
export function parseZiel(z) {
  if (!z || typeof z !== 'object') return null;
  const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const out = { kampagne: str(z.kampagne), kampagneName: str(z.kampagneName), karte: str(z.karte), karteName: str(z.karteName) };
  return out.kampagne || out.karte || out.karteName ? out : null;
}

// Lesbare Wandtypen der Datei → Wand-Arten des Spieltischs. Die internen
// Namen (both, movement, …) werden zusätzlich direkt akzeptiert.
const WALL_ALIASES = { wall: 'both', fence: 'movement', railing: 'movement' };
const wallKindOf = (type) => {
  const t = String(type || 'wall').toLowerCase();
  const k = WALL_ALIASES[t] || t;
  return WALL_TYPES[k] ? k : null;
};

// Himmelsrichtung, aus der das Licht kommt → Bildschirm-Winkel (0 = von
// rechts, 90 = von unten). Der Spieltisch speichert die Richtung, in die der
// Schatten fällt (= Gegenrichtung).
const COMPASS = { E: 0, SE: 45, S: 90, SW: 135, W: 180, NW: 225, N: 270, NE: 315 };

export class NsMapError extends Error {
  constructor(problems) {
    super(problems.slice(0, 6).join('\n') + (problems.length > 6 ? `\n… und ${problems.length - 6} weitere` : ''));
    this.problems = problems;
  }
}

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
// Punkt als [x, y] oder {x, y}.
function pt(p) {
  if (Array.isArray(p) && p.length >= 2 && isNum(+p[0]) && isNum(+p[1])) return { x: +p[0], y: +p[1] };
  if (p && typeof p === 'object' && isNum(+p.x) && isNum(+p.y)) return { x: +p.x, y: +p.y };
  return null;
}
function cellOf(c) {
  const p = pt(c);
  return p ? { col: Math.floor(p.x), row: Math.floor(p.y) } : null;
}

/**
 * Datei prüfen und normalisieren. Wirft NsMapError mit allen gefundenen
 * Problemen; kleinere Ungereimtheiten landen in `warnings`.
 */
export function parseNsMap(data) {
  const problems = [];
  const warnings = [];
  if (!isNsMap(data)) throw new NsMapError(['Keine NerdShelf-Kartendatei (format muss "nerdshelf-map" sein).']);
  if ((data.version ?? 1) > NSMAP_VERSION) warnings.push(`Dateiversion ${data.version} ist neuer als dieser Spieltisch (${NSMAP_VERSION}) — unbekannte Felder werden ignoriert.`);

  const cols = Math.round(+data.grid?.cols);
  const rows = Math.round(+data.grid?.rows);
  if (!(cols >= 1) || !(rows >= 1)) problems.push('grid.cols und grid.rows (Feldzahl der Karte) fehlen oder sind ungültig.');

  const gridStyle = {};
  const g = data.grid || {};
  if (typeof g.color === 'string') gridStyle.color = g.color;
  if (isNum(g.opacity)) gridStyle.opacity = Math.max(0, Math.min(1, g.opacity));
  if (isNum(g.thickness)) gridStyle.thickness = Math.max(0.5, Math.min(6, g.thickness));
  if (typeof g.style === 'string' && GRID_STYLES[g.style]) gridStyle.style = g.style;

  const settings = mapSettings(data.settings || {}, warnings);

  const rawLevels = Array.isArray(data.levels) ? data.levels : [];
  if (!rawLevels.length) problems.push('levels fehlt: mindestens eine Ebene mit Bild ist nötig.');
  const keys = new Set();
  const levels = rawLevels.map((l, i) => {
    const key = String(l?.id ?? `level${i}`);
    const where = `Ebene „${l?.name || key}"`;
    if (keys.has(key)) problems.push(`${where}: id „${key}" kommt doppelt vor.`);
    keys.add(key);
    const floor = Number.isInteger(l?.floor) ? l.floor : (i === 0 ? 0 : i);
    const image = typeof l?.image === 'string' && (l.image.length > 32 || parseLevelImageRef(l.image)) ? l.image.trim() : null;
    return {
      key, name: String(l?.name || `Ebene ${floor}`), floor, image,
      walls: parseWalls(l?.walls, where, cols, rows, problems, warnings),
      lights: parseLights(l?.lights, where, cols, rows, problems, warnings),
      terrain: parseTerrain(l?.terrain, where, cols, rows, problems, warnings),
      darkness: parseDarkness(l?.darkness, where, problems),
      markers: parseMarkers(l?.markers, where, cols, rows, warnings),
      tokens: parseTokens(l?.tokens, where, cols, rows, warnings),
    };
  });
  // Basis-Ebene = Stockwerk 0 (sonst die erste); sie trägt das Kartenbild.
  let base = levels.find((l) => l.floor === 0) || levels[0];
  if (base && base.floor !== 0) { warnings.push(`Keine Ebene mit floor 0 — „${base.name}" wird zur Basis-Ebene.`); base.floor = 0; }
  if (base && !base.image) problems.push(`Ebene „${base.name}": image fehlt (Basis-Ebene braucht ein Bild).`);
  if (base) { levels.splice(levels.indexOf(base), 1); levels.unshift(base); }

  const transitions = parseTransitions(data.transitions, keys, cols, rows, problems, warnings);
  const homebrew = parseHomebrewBlock(data.homebrew, warnings);
  if (cols >= 1 && rows >= 1) {
    rawLevels.forEach((l, i) => {
      const key = String(l?.id ?? `level${i}`);
      const cells = [];
      for (const t of transitions) for (const e of [t.a, t.b]) if (e.level === key) cells.push([e.col, e.row]);
      warnings.push(...wallChecks(l, cols, rows, cells, `Ebene „${l?.name || key}"`));
    });
  }

  if (problems.length) throw new NsMapError(problems);
  return { name: String(data.name || 'Karte'), cols, rows, gridStyle, settings, levels, transitions, homebrew, ziel: parseZiel(data.ziel), warnings };
}

function mapSettings(s, warnings) {
  const out = {};
  if (s.light != null) {
    if (['bright', 'dim', 'dark'].includes(s.light)) out.lightBaseline = s.light;
    else warnings.push(`settings.light „${s.light}" unbekannt (bright, dim, dark).`);
  }
  if (typeof s.roomsDark === 'boolean') out.enclosedDark = s.roomsDark;
  if (s.fog != null) {
    if (s.fog === 'dynamic' || s.fog === 'none') out.fogMode = s.fog;
    else warnings.push(`settings.fog „${s.fog}" unbekannt (dynamic, none).`);
  }
  if (typeof s.lighting === 'boolean') out.lightingEnabled = s.lighting;
  if (typeof s.worldShadow === 'boolean') out.worldShadowStrength = s.worldShadow ? 1 : 0;
  if (s.sunFrom != null) {
    const deg = isNum(s.sunFrom) ? s.sunFrom : COMPASS[String(s.sunFrom).toUpperCase()];
    if (isNum(deg)) out.worldShadowDir = (((deg + 180) % 360) + 360) % 360;
    else warnings.push(`settings.sunFrom „${s.sunFrom}" unbekannt (N, NE, E, SE, S, SW, W, NW oder Grad).`);
  }
  // Länge des Welt-Schattens in ft (0 = bis zum Kartenrand).
  if (s.shadowLength != null) {
    if (isNum(s.shadowLength) && s.shadowLength >= 0) out.worldShadowLen = Math.min(500, s.shadowLength);
    else warnings.push(`settings.shadowLength „${s.shadowLength}" ungültig (ft, 0 = bis zum Kartenrand).`);
  }
  if (isNum(s.contrast)) out.lightContrast = Math.max(0, Math.min(1, s.contrast));
  if (isNum(s.softness)) out.lightBlur = Math.max(0, Math.min(12, Math.round(s.softness)));
  return out;
}

function inBounds(p, cols, rows) {
  return p.x >= -0.5 && p.y >= -0.5 && p.x <= cols + 0.5 && p.y <= rows + 0.5;
}

function parseWalls(list, where, cols, rows, problems, warnings) {
  const out = [];
  (Array.isArray(list) ? list : []).forEach((w, i) => {
    const kind = wallKindOf(w?.type);
    const tag = `${where}, Wand ${i + 1}`;
    if (!kind) { problems.push(`${tag}: unbekannter type „${w?.type}" (wall, door, window, fence, cover, shadow).`); return; }
    let pts = Array.isArray(w.points) ? w.points.map(pt) : [pt(w.from), pt(w.to)];
    if (pts.some((p) => !p) || pts.length < 2) { problems.push(`${tag}: points bzw. from/to fehlen oder sind ungültig.`); return; }
    if (w.closed && pts.length > 2) pts = [...pts, pts[0]];
    if (pts.some((p) => !inBounds(p, cols, rows))) warnings.push(`${tag}: liegt teilweise außerhalb der Karte.`);
    const props = { kind };
    if (kind === 'door' || kind === 'window') {
      if (w.open) props.open = true;
      if (w.locked) props.playerOpen = false;
    }
    if (kind === 'window') {
      if (w.milky) props.milky = true;
      if (typeof w.color === 'string') props.color = w.color;
    }
    // Anzeigebreite des Tür-/Fenstersymbols in Feldern (wie im Wand-Editor).
    if ((kind === 'door' || kind === 'window') && isNum(w.widthCells)) props.widthCells = Math.max(0.2, Math.min(2, w.widthCells));
    if (isNum(w.heightFt) && w.heightFt > 0) props.heightFt = w.heightFt;
    if (w.noRoof) props.noRoof = true;
    if (w.seeThrough) props.seeThrough = true;
    if (isNum(w.seeOutFt)) props.seeOutFt = Math.max(0, w.seeOutFt);
    if (isNum(w.seeFarFt) && w.seeFarFt > 0) props.seeFarFt = w.seeFarFt;
    if (w.blocks && typeof w.blocks === 'object') {
      if (typeof w.blocks.move === 'boolean') props.blockMove = w.blocks.move;
      if (typeof w.blocks.light === 'boolean') props.blockLight = w.blocks.light;
      if (typeof w.blocks.sight === 'boolean') props.blockSight = w.blocks.sight;
    }
    for (let k = 0; k < pts.length - 1; k++) {
      const a = pts[k], b = pts[k + 1];
      if (a.x === b.x && a.y === b.y) continue;
      out.push({ a, b, ...props });
    }
  });
  return out;
}

function parseLights(list, where, cols, rows, problems, warnings) {
  const out = [];
  (Array.isArray(list) ? list : []).forEach((l, i) => {
    const tag = `${where}, Licht ${i + 1}`;
    const at = pt(l?.at);
    if (!at) { problems.push(`${tag}: at [x, y] fehlt.`); return; }
    if (!inBounds(at, cols, rows)) warnings.push(`${tag}: liegt außerhalb der Karte.`);
    const pre = l.preset ? LIGHT_PRESETS[l.preset] : null;
    if (l.preset && !pre) warnings.push(`${tag}: preset „${l.preset}" unbekannt (${Object.keys(LIGHT_PRESETS).join(', ')}).`);
    const light = { at, brightFt: DEFAULT_LIGHT.brightFt, dimFt: DEFAULT_LIGHT.dimFt, color: DEFAULT_LIGHT.color, enabled: true };
    if (pre) Object.assign(light, { brightFt: pre.brightFt, dimFt: pre.dimFt, color: pre.color, icon: pre.icon || null, playerSwitch: pre.playerSwitch !== false, preset: l.preset });
    if (isNum(l.bright)) light.brightFt = Math.max(0, l.bright);
    if (isNum(l.dim)) light.dimFt = Math.max(0, l.dim);
    if (light.dimFt < light.brightFt) light.dimFt = light.brightFt;
    if (typeof l.color === 'string') light.color = l.color;
    if (typeof l.on === 'boolean') light.enabled = l.on;
    if (typeof l.switchable === 'boolean') light.playerSwitch = l.switchable;
    if (isNum(l.heightFt)) light.heightFt = Math.max(0, l.heightFt);
    if (l.icon != null) {
      const key = l.icon === 'switch' ? '' : String(l.icon);
      if (LIGHT_ICONS[key]) light.icon = key === '' ? null : LIGHT_ICONS[key].src;
      else warnings.push(`${tag}: icon „${l.icon}" unbekannt.`);
    }
    out.push(light);
  });
  return out;
}

function parseTerrain(list, where, cols, rows, problems, warnings) {
  const out = [];
  (Array.isArray(list) ? list : []).forEach((t, i) => {
    const tag = `${where}, Gelände ${i + 1}`;
    const kind = t?.kind === 'climb' ? 'climb' : t?.kind === 'difficult' ? 'difficult' : null;
    if (!kind) { problems.push(`${tag}: kind muss "difficult" oder "climb" sein.`); return; }
    const cells = new Set();
    for (const c of Array.isArray(t.cells) ? t.cells : []) {
      const p = cellOf(c);
      if (p) cells.add(`${p.col},${p.row}`);
    }
    for (const r of Array.isArray(t.rects) ? t.rects : []) {
      if (!Array.isArray(r) || r.length < 4 || !r.every((v) => isNum(+v))) continue;
      const [c0, r0, w, h] = r.map((v) => Math.round(+v));
      for (let dx = 0; dx < w; dx++) for (let dy = 0; dy < h; dy++) cells.add(`${c0 + dx},${r0 + dy}`);
    }
    const inside = [...cells].filter((k) => { const [c, r] = k.split(',').map(Number); return c >= 0 && r >= 0 && c < cols && r < rows; });
    if (inside.length < cells.size) warnings.push(`${tag}: Felder außerhalb der Karte ignoriert.`);
    if (!inside.length) { warnings.push(`${tag}: keine Felder — übersprungen.`); return; }
    const obj = { kind, ft: kind === 'climb' ? (isNum(t.heightFt) ? t.heightFt : 5) : 0, visible: t.visible !== false, cells: inside };
    const open = parseOpenEdges(t.openEdges, new Set(inside), tag, warnings);
    if (open.length) obj.disabledEdges = open;
    out.push(obj);
  });
  return out;
}

// Offene Kanten einer Kletterfläche (Rampe, Treppe, Leiter): dort kostet das
// Hinauf/Hinunter nichts extra. Datei: [Spalte, Zeile, "N"|"E"|"S"|"W"]
// (auch "T"/"R"/"B"/"L") → Spieltisch: 'Spalte,Zeile:T|R|B|L'.
const EDGE_SIDES = { N: 'T', E: 'R', S: 'B', W: 'L', T: 'T', R: 'R', B: 'B', L: 'L' };
function parseOpenEdges(list, cells, tag, warnings) {
  const out = new Set();
  (Array.isArray(list) ? list : []).forEach((e) => {
    const side = Array.isArray(e) ? EDGE_SIDES[String(e[2] || '').toUpperCase()] : null;
    const p = Array.isArray(e) ? cellOf(e) : null;
    if (!p || !side) { warnings.push(`${tag}: openEdges-Eintrag ${JSON.stringify(e)} ungültig ([Spalte, Zeile, "N"|"E"|"S"|"W"]).`); return; }
    if (!cells.has(`${p.col},${p.row}`)) { warnings.push(`${tag}: offene Kante an Feld ${p.col},${p.row} liegt nicht auf diesem Gelände.`); return; }
    out.add(`${p.col},${p.row}:${side}`);
  });
  return [...out];
}

function parseDarkness(list, where, problems) {
  const out = [];
  (Array.isArray(list) ? list : []).forEach((d, i) => {
    const at = pt(d?.at);
    if (!at || !isNum(d.radius) || d.radius <= 0) { problems.push(`${where}, Dunkelfläche ${i + 1}: at und radius (in Feldern) nötig.`); return; }
    out.push({ at, radius: d.radius });
  });
  return out;
}

function parseTransitions(list, levelKeys, cols, rows, problems, warnings) {
  const out = [];
  (Array.isArray(list) ? list : []).forEach((t, i) => {
    const tag = `Übergang ${i + 1}${t?.name ? ` („${t.name}")` : ''}`;
    const kind = String(t?.kind || '');
    if (!TRANSITION_KINDS[kind]) { problems.push(`${tag}: kind muss ${Object.keys(TRANSITION_KINDS).join(', ')} sein.`); return; }
    const end = (e, which) => {
      const cell = cellOf(e?.cell);
      const lvl = e?.level != null ? String(e.level) : null;
      if (!lvl || !levelKeys.has(lvl)) { problems.push(`${tag}: ${which}.level „${e?.level}" ist keine Ebene der Datei.`); return null; }
      if (!cell) { problems.push(`${tag}: ${which}.cell [Spalte, Zeile] fehlt.`); return null; }
      if (cell.col < 0 || cell.row < 0 || cell.col >= cols || cell.row >= rows) warnings.push(`${tag}: ${which} liegt außerhalb der Karte.`);
      return { level: lvl, ...cell };
    };
    const a = end(t.from, 'from');
    const b = end(t.to, 'to');
    if (!a || !b) return;
    if (a.level === b.level && a.col === b.col && a.row === b.row) { problems.push(`${tag}: from und to sind dasselbe Feld.`); return; }
    if (kind !== 'portal' && a.level === b.level) warnings.push(`${tag}: ${TRANSITION_KINDS[kind]} auf derselben Ebene — gemeint war vermutlich ein Portal.`);
    out.push({ kind, name: t.name ? String(t.name) : '', a, b, oneWay: !!t.oneWay });
  });
  return out;
}

/**
 * Geprüfte Datei → Spieltisch-Objekte in Pixeln.
 * @param spec      Ergebnis von parseNsMap
 * @param levelInfo key → { id, sx, sy, ox?, oy? } (Ebenen-Id, Pixel pro Feld,
 *                  Raster-Versatz in Pixeln — beim Ersetzen einer Karte mit
 *                  verschobenem Raster)
 */
export function buildNsMapEntities(spec, levelInfo) {
  const walls = []; const lights = []; const terrain = []; const darkness = []; const markers = []; const tokens = [];
  const rid = (p) => p + Math.random().toString(36).slice(2, 10);
  for (const l of spec.levels) {
    const info = levelInfo[l.key];
    const ox = info.ox || 0; const oy = info.oy || 0;
    const P = (p) => ({ x: Math.round((ox + p.x * info.sx) * 100) / 100, y: Math.round((oy + p.y * info.sy) * 100) / 100 });
    for (const w of l.walls) walls.push({ ...w, a: P(w.a), b: P(w.b), level: info.id });
    for (const lt of l.lights) { const { at, ...rest } = lt; lights.push({ ...rest, ...P(at), level: info.id }); }
    for (const t of l.terrain) terrain.push({ id: rid('terr_'), ...t, level: info.id, disabledEdges: t.disabledEdges || [] });
    const r = (info.sx + info.sy) / 2;
    for (const d of l.darkness) darkness.push({ id: rid('dark_'), ...P(d.at), r: d.radius * r, level: info.id });
    for (const m of l.markers || []) { const { at, ...rest } = m; markers.push({ ...rest, ...P(at), level: info.id }); }
    for (const t of l.tokens || []) { const { at, ...rest } = t; tokens.push({ ...rest, ...P(at), level: info.id }); }
  }
  // Übergänge: ein Feld je (Ebene, Spalte, Zeile); mehrere Verbindungen am
  // selben Feld sammeln ihre Ausgänge (der Spieler wählt dann beim Betreten).
  const fields = new Map();
  const field = (end, kind, name) => {
    const k = `${end.level}|${end.col}|${end.row}`;
    let f = fields.get(k);
    if (!f) { f = { level: levelInfo[end.level].id, col: end.col, row: end.row, kind, name: name || '', exits: [] }; fields.set(k, f); }
    else if (!f.name && name) f.name = name;
    return f;
  };
  const conflicts = [];
  for (const t of spec.transitions) {
    const fa = field(t.a, t.kind, t.name);
    const fb = field(t.b, t.kind, t.name);
    if (fa.kind !== t.kind || fb.kind !== t.kind) conflicts.push(`${t.name || t.kind}: Feld wird schon von einem anderen Übergangs-Typ benutzt.`);
    const exit = (f) => ({ toLevel: f.level, col: f.col, row: f.row });
    const add = (from, to) => { if (!from.exits.some((e) => e.toLevel === to.level && e.col === to.col && e.row === to.row)) from.exits.push(exit(to)); };
    add(fa, fb);
    if (!t.oneWay) add(fb, fa);
  }
  return { walls, lights, terrain, darkness, markers, tokens, transitions: [...fields.values()], conflicts };
}

// DM-Marker einer Ebene (nur der DM sieht sie; siehe lib/markers.js). Item-
// und NPC-Einträge dürfen per Name verweisen („ref") — aufgelöst wird beim
// Import (Homebrew der Datei, eigenes Homebrew, Kompendium).
function parseMarkers(list, where, cols, rows, warnings) {
  const out = [];
  if (list != null && !Array.isArray(list)) { warnings.push(`${where}: markers ist keine Liste — ignoriert.`); return out; }
  (list || []).forEach((m, i) => {
    const tag = `${where}, Marker ${i + 1}${m?.title ? ` „${m.title}"` : ''}`;
    const at = pt(m?.at);
    if (!at) { warnings.push(`${tag}: at [x, y] fehlt — übersprungen.`); return; }
    if (!inBounds(at, cols, rows)) warnings.push(`${tag}: liegt außerhalb der Karte.`);
    const iconKey = String(m.icon || '').toLowerCase();
    const icon = MARKER_ICONS[iconKey] ? iconKey : null;
    if (m.icon != null && !icon) warnings.push(`${tag}: icon „${m.icon}" unbekannt (${Object.keys(MARKER_ICONS).join(', ')}).`);
    const marker = { at, title: typeof m.title === 'string' ? m.title : '', entries: [] };
    if (icon) marker.icon = icon;
    if (typeof m.color === 'string') marker.color = m.color;
    if (isNum(m.remindFt)) marker.remindFt = Math.max(0, m.remindFt);
    if (typeof m.done === 'boolean') marker.done = m.done;
    if (m.pin && typeof m.pin === 'object') marker.pin = { title: String(m.pin.title || marker.title || ''), text: String(m.pin.text || '') };
    else if (m.pin === true) marker.pin = { title: marker.title, text: '' };
    (Array.isArray(m.entries) ? m.entries : []).forEach((e, j) => {
      const etag = `${tag}, Eintrag ${j + 1}`;
      if (typeof e === 'string') { marker.entries.push(normalizeEntry({ type: 'note', text: e })); return; }
      if (!e || typeof e !== 'object' || !ENTRY_TYPES[e.type]) { warnings.push(`${etag}: type „${e?.type}" unbekannt (${Object.keys(ENTRY_TYPES).join(', ')}) — übersprungen.`); return; }
      if (e.type === 'roll' && e.skill && !normalizeEntry(e).skill && e.mode !== 'save') warnings.push(`${etag}: Fertigkeit „${e.skill}" unbekannt — wird als Attributs-Check angelegt.`);
      if (e.type === 'item' && !e.ref && !(e.item && typeof e.item === 'object')) { warnings.push(`${etag}: Item braucht "ref" (Name) oder "item" (Daten) — übersprungen.`); return; }
      if (e.type === 'creature' && !e.ref && !(e.statblock && typeof e.statblock === 'object')) { warnings.push(`${etag}: NPC braucht "ref" (Name) oder "statblock" (Daten) — übersprungen.`); return; }
      if (e.type === 'handout' && e.image != null && !(typeof e.image === 'string' && /^(data:image\/|https?:\/\/)/i.test(e.image))) warnings.push(`${etag}: image muss eine data:image-URL oder https-Adresse sein — ignoriert.`);
      if (e.type === 'handout' && e.language && !INGAME_LANGUAGES.some((x) => x.id === e.language)) warnings.push(`${etag}: language „${e.language}" unbekannt (${INGAME_LANGUAGES.map((x) => x.id).join(', ')}).`);
      if (e.type === 'journal') { warnings.push(`${etag}: Journal-Verweise gehen in Kartendateien nicht (die Einträge gibt es dort noch nicht) — nimm "handout".`); return; }
      // ref/image bleiben roh stehen; normalisiert wird nach dem Auflösen beim Import.
      marker.entries.push({ ...e, _raw: true });
    });
    out.push(marker);
  });
  return out;
}

// Fertig aufgestellte NPCs und Monster einer Ebene. Verweis per Name
// („ref"; aufgelöst wie bei Markern) oder mit eigenem Statblock. at ist die
// Mitte der Figur in Feldern.
const TOKEN_DISPOSITIONS = ['hostile', 'neutral', 'friendly'];
function parseTokens(list, where, cols, rows, warnings) {
  const out = [];
  if (list != null && !Array.isArray(list)) { warnings.push(`${where}: tokens ist keine Liste — ignoriert.`); return out; }
  (list || []).forEach((t, i) => {
    const tag = `${where}, Token ${i + 1}${t?.name || t?.ref ? ` „${t.name || t.ref}"` : ''}`;
    const at = pt(t?.at);
    if (!at) { warnings.push(`${tag}: at [x, y] fehlt — übersprungen.`); return; }
    if (!inBounds(at, cols, rows)) warnings.push(`${tag}: liegt außerhalb der Karte.`);
    const ref = typeof t.ref === 'string' ? t.ref.trim() : '';
    const statblock = t.statblock && typeof t.statblock === 'object' ? t.statblock : null;
    if (!ref && !statblock) { warnings.push(`${tag}: braucht "ref" (Name eines NPCs/Monsters) oder "statblock" — übersprungen.`); return; }
    const tok = { at };
    if (ref) tok.ref = ref;
    if (statblock) tok.statblock = statblock;
    if (typeof t.name === 'string' && t.name.trim()) tok.name = t.name.trim().slice(0, 80);
    if (t.hidden === true) tok.hidden = true;
    if (t.disposition != null) {
      const d = String(t.disposition).toLowerCase();
      if (TOKEN_DISPOSITIONS.includes(d)) tok.disposition = d;
      else warnings.push(`${tag}: disposition „${t.disposition}" unbekannt (${TOKEN_DISPOSITIONS.join(', ')}).`);
    }
    out.push(tok);
  });
  return out;
}

// ── Typische Versehen beim Wändeziehen (gleiche Regeln wie nsmap.py) ──
// Wandenden knapp neben einer Wand (Licht und Sicht fallen durch die Lücke),
// Lichter in einer Wand, geschlossene Räume mit Inhalt, aber ohne Zugang.
const BLOCKING = ['wall', 'both'];
const GAP_MAX = 0.75; // Felder
const TOUCH = 0.04;
const LIGHT_IN_WALL = 0.12;
const typeOf = (w) => String(w?.type || 'wall');
function rawPts(w) {
  const pts = Array.isArray(w?.points) ? w.points.map(pt) : [pt(w?.from), pt(w?.to)];
  return pts.length >= 2 && pts.every(Boolean) ? pts : null;
}
function distSeg(p, a, b) {
  const dx = b.x - a.x; const dy = b.y - a.y; const l2 = dx * dx + dy * dy;
  const t = l2 < 1e-12 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}
function crosses(a, b, c, d) {
  const o = (p, q, r) => { const v = (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x); return Math.abs(v) < 1e-9 ? 0 : Math.sign(v); };
  return o(a, b, c) !== o(a, b, d) && o(c, d, a) !== o(c, d, b);
}
function insidePoly(p, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]; const b = poly[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < a.x + ((p.y - a.y) * (b.x - a.x)) / (b.y - a.y)) inside = !inside;
  }
  return inside;
}
function closedPts(w) {
  const pts = Array.isArray(w?.points) ? w.points.map(pt) : [];
  if (pts.length < 3 || !pts.every(Boolean)) return null;
  if (w.closed) return pts;
  const f = pts[0]; const l = pts[pts.length - 1];
  return Math.abs(f.x - l.x) < 1e-6 && Math.abs(f.y - l.y) < 1e-6 ? pts.slice(0, -1) : null;
}
const polyArea = (p) => Math.abs(p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a.x * b.y - b.x * a.y; }, 0)) / 2;
function liesOn(p, q, a, b, tol = 0.03) {
  const dx = b.x - a.x; const dy = b.y - a.y; const l2 = dx * dx + dy * dy;
  if (l2 < 1e-9) return false;
  const ln = Math.sqrt(l2);
  return [p, q].every((v) => {
    if (Math.abs((v.x - a.x) * dy - (v.y - a.y) * dx) / ln > tol) return false;
    const t = ((v.x - a.x) * dx + (v.y - a.y) * dy) / l2;
    return t >= -tol / ln && t <= 1 + tol / ln;
  });
}
const f2 = (n) => n.toFixed(2);

export function wallChecks(level, cols, rows, transitionCells, tag) {
  const out = [];
  const walls = Array.isArray(level?.walls) ? level.walls : [];
  const segs = [];
  walls.forEach((w, i) => {
    if (['cover', 'shadow'].includes(typeOf(w))) return;
    let pts = rawPts(w);
    if (!pts) return;
    if (w.closed && pts.length > 2) pts = [...pts, pts[0]];
    for (let k = 0; k < pts.length - 1; k++) segs.push({ a: pts[k], b: pts[k + 1], i });
  });
  const edge = (p) => p.x <= 0.05 || p.y <= 0.05 || p.x >= cols - 0.05 || p.y >= rows - 0.05;
  const gaps = [];
  walls.forEach((w, i) => {
    if (!BLOCKING.includes(typeOf(w)) || w.closed || w.seeThrough) return;
    const pts = rawPts(w);
    if (!pts) return;
    const others = segs.filter((s) => s.i !== i);
    if (!others.length) return;
    for (const [end, nxt] of [[pts[0], pts[1]], [pts[pts.length - 1], pts[pts.length - 2]]]) {
      if (edge(end)) continue;
      const dist = Math.min(...others.map((s) => distSeg(end, s.a, s.b)));
      if (dist <= TOUCH || dist >= GAP_MAX) continue;
      if (others.some((s) => crosses(nxt, end, s.a, s.b))) continue; // läuft über die andere Wand hinaus
      if (gaps.some((g) => Math.hypot(end.x - g.x, end.y - g.y) <= dist + 0.01)) continue;
      gaps.push(end);
      out.push(`${tag}, Wand ${i + 1}: Lücke von ${f2(dist)} Feldern bei (${f2(end.x)}, ${f2(end.y)}) — Licht und Sicht fallen durch. Das Ende genau auf die andere Wand legen oder etwas darüber hinaus ziehen.`);
    }
  });
  const solid = segs.filter((s) => [...BLOCKING, 'door', 'window'].includes(typeOf(walls[s.i])) && !walls[s.i].seeThrough);
  (Array.isArray(level?.lights) ? level.lights : []).forEach((l, j) => {
    const p = pt(l?.at);
    if (p && solid.length && Math.min(...solid.map((s) => distSeg(p, s.a, s.b))) < LIGHT_IN_WALL) {
      out.push(`${tag}, Licht ${j + 1}: sitzt in einer Wand (${f2(p.x)}, ${f2(p.y)}) — es leuchtet dann nur zu einer Seite. Etwas in den Raum rücken.`);
    }
  });
  const openings = walls.filter((w) => ['door', 'window'].includes(typeOf(w))).map(rawPts).filter(Boolean);
  const contents = [...(level?.markers || []), ...(level?.tokens || []), ...(level?.lights || [])].map((x) => pt(x?.at)).filter(Boolean);
  walls.forEach((w, i) => {
    if (!BLOCKING.includes(typeOf(w)) || w.seeThrough) return;
    const cp = closedPts(w);
    if (!cp || polyArea(cp) < 4) return;
    const edges = cp.map((a, k) => [a, cp[(k + 1) % cp.length]]);
    if (openings.some((o) => edges.some(([a, b]) => liesOn(o[0], o[1], a, b)))) return;
    if (transitionCells.some(([c, r]) => insidePoly({ x: c + 0.5, y: r + 0.5 }, cp))) return;
    if (!contents.some((c) => insidePoly(c, cp))) return;
    const cx = cp.reduce((s, p) => s + p.x, 0) / cp.length; const cy = cp.reduce((s, p) => s + p.y, 0) / cp.length;
    out.push(`${tag}, Wand ${i + 1}: geschlossener Raum um (${cx.toFixed(1)}, ${cy.toFixed(1)}) ohne Tür, Fenster oder Treppe, aber mit Inhalt — niemand kommt hinein. Tür auf die Wand setzen oder einen Übergang hinein.`);
  });
  return out;
}

// Mitgelieferte NPCs/Items („homebrew": wie eine Homebrew-Datei, ohne format).
function parseHomebrewBlock(block, warnings) {
  if (block == null) return null;
  if (!isHomebrewFile(block)) { warnings.push('homebrew: erwartet Listen wie "monster" und "item" — ignoriert.'); return null; }
  try {
    const hb = parseHomebrewFile(block);
    for (const w of hb.warnings) warnings.push(`homebrew: ${w}`);
    return hb;
  } catch (e) {
    warnings.push(`homebrew: ${(e?.problems || [e?.message]).join(' ')}`);
    return null;
  }
}

/** data:…;base64,… oder reines Base64 → Blob (Typ aus dem Data-URL-Kopf). */
export function dataUrlToBlob(s) {
  const m = /^data:([^;,]+)?(;base64)?,/.exec(s);
  const type = m?.[1] || 'image/png';
  const b64 = m ? s.slice(m[0].length) : s;
  const bin = atob(b64.replace(/\s+/g, ''));
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type });
}

/** Pixel pro Feld einer Ebene aus ihren Bildmaßen (exakt passend, ggf. leicht rechteckig). */
export function levelGridFor(width, height, cols, rows) {
  const sx = width / cols;
  const sy = height / rows;
  const square = Math.abs(sx - sy) / Math.max(sx, sy) < 0.005;
  return square
    ? { size: (sx + sy) / 2, sizeX: null, sizeY: null, offsetX: 0, offsetY: 0, sx: (sx + sy) / 2, sy: (sx + sy) / 2 }
    : { size: (sx + sy) / 2, sizeX: sx, sizeY: sy, offsetX: 0, offsetY: 0, sx, sy };
}
