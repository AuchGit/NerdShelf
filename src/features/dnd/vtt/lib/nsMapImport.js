// NerdShelf-Kartendatei importieren: Bilder aller Ebenen komprimieren und
// hochladen, Karte mit Ebenen/Gelände/Einstellungen in EINEM map/add anlegen,
// danach Wände, Lichter und Übergänge. Format + Umrechnung: nsMap.js.
//
// replaceNsMap spielt eine Datei in eine VORHANDENE Karte ein (z. B. die von
// Claude überarbeitete Fassung): Ebenen, Wände, Lichter, Gelände, Übergänge,
// Marker und Einstellungen kommen neu, Tokens, aufgedeckter Nebel und das
// Journal bleiben — die Ebenen behalten ihre Ids.
import { parseNsMap, buildNsMapEntities, dataUrlToBlob, levelGridFor, parseLevelImageRef } from './nsMap';
import { levelGeometry, mapLevels } from './nsMapExport';
import { importMapImage } from './mapImage';
import { uploadMapImage, uploadHandoutImage } from './mapStorage';
import { normalizeEntry } from './markers';
import { renderMarkdown } from './miniMarkdown';
import { sanitizeHtml } from './sanitizeHtml';
import { getState } from '../state/store';
import { findByRef } from '../../homebrew/lib/homebrewFile';
import { importHomebrewEntries } from '../../homebrew/lib/homebrewImport';
import { listHomebrew } from '../../homebrew/lib/homebrewStore';
import { loadItemIndex, loadCreatureList } from '../../character-builder/lib/dataLoader';
import { persistMapDurable } from './persistMap';
import * as A from '../state/actions';
import { DEFAULT_GRID } from './constants';
import { dataUrlToBlob as imageDataToBlob, rasterIfSvg } from '../../../../shared/images/svgImage';

const rid = (p) => p + Math.random().toString(36).slice(2, 10);

// Bilder aller Ebenen: neue Bilddaten hochladen oder ein vorhandenes Bild
// derselben Kampagne übernehmen („nerdshelf:karte/<Karte>/<Ebene>").
async function loadLevelImages(spec, campaignId, warnings, onProgress) {
  const images = {};
  for (const [i, l] of spec.levels.entries()) {
    if (!l.image) continue;
    const ref = parseLevelImageRef(l.image);
    if (ref) {
      const map = getState().maps[ref.mapId];
      const lvl = map && (ref.levelId ? (map.levels || []).find((x) => x.id === ref.levelId) : mapLevels(map)[0]);
      const geo = lvl && levelGeometry(map, lvl);
      if (!geo?.imageUrl) throw new Error(`Ebene „${l.name}": Das Bild „${l.image}" gibt es in dieser Kampagne nicht (mehr) — das Bild bitte neu mitschicken.`);
      images[l.key] = {
        imageUrl: geo.imageUrl, imagePath: geo.imagePath, width: geo.width, height: geo.height, geo,
        // Vollauflösung (LAN-Direkt) gehört zum Kartenbild der Basis.
        ...(!geo.own ? { imageUrlFull: map.imageUrlFull || null, imageFullName: map.imageFullName || null } : {}),
      };
      continue;
    }
    onProgress?.(`Bild ${i + 1}/${spec.levels.length}: ${l.name}`);
    let img;
    try { img = await importMapImage(dataUrlToBlob(l.image)); }
    catch (e) { throw new Error(`Ebene „${l.name}": Bild konnte nicht gelesen werden (${e?.message || e}).`, { cause: e }); }
    const up = await uploadMapImage(campaignId, img.blob, img.hash);
    images[l.key] = { ...up, width: img.width, height: img.height };
    const want = spec.cols / spec.rows;
    const have = img.width / img.height;
    if (Math.abs(have - want) / want > 0.03) {
      warnings.push(`Ebene „${l.name}": Seitenverhältnis des Bildes (${img.width}×${img.height}) passt nicht zu ${spec.cols}×${spec.rows} Feldern — das Raster wird gestaucht.`);
    }
  }
  return images;
}

// Vorhandene Bilder behalten ihr Raster (samt Versatz), solange die Feldzahl
// der Datei zur Basis passt — so liegen exportierte Wände nach dem Einspielen
// exakt wieder an derselben Stelle.
function keepsGrid(spec, images) {
  const geo = images[spec.levels[0].key]?.geo;
  return !!geo && geo.cols === spec.cols && geo.rows === spec.rows;
}
function levelTransform(img, spec, keep) {
  if (keep && img.geo) {
    const { grid, sx, sy, ox, oy } = img.geo;
    return { sx, sy, ox, oy, grid };
  }
  const { sx, sy, ...grid } = levelGridFor(img.width, img.height, spec.cols, spec.rows);
  return { sx, sy, ox: 0, oy: 0, grid };
}
const levelImageFields = (img, t, spec) => ({
  imageUrl: img.imageUrl, imagePath: img.imagePath, width: img.width, height: img.height,
  grid: { ...DEFAULT_GRID, ...t.grid, ...spec.gridStyle },
});

/**
 * @param data        geparstes JSON der Datei
 * @param campaignId  Ziel-Kampagne (Bild-Upload)
 * @param onProgress  optional (text) => void
 * @param [opts.activate=true]  neue Karte allen zeigen (false: automatischer
 *                    Import im Hintergrund, Ansicht der Spielleitung bleibt)
 * @returns {{ mapId, warnings, counts }}
 */
export async function importNsMap(data, campaignId, onProgress, { activate = true } = {}) {
  const spec = parseNsMap(data);
  const warnings = [...spec.warnings];
  const images = await loadLevelImages(spec, campaignId, warnings, onProgress);

  const base = spec.levels[0];
  const baseImg = images[base.key];
  const keep = keepsGrid(spec, images);
  const levelInfo = {};
  const levels = spec.levels.map((l, i) => {
    const t = levelTransform(images[l.key] || baseImg, spec, keep);
    const id = rid('lvl_');
    levelInfo[l.key] = { id, sx: t.sx, sy: t.sy, ox: t.ox, oy: t.oy, grid: t.grid };
    const lvl = { id, name: l.name, floor: l.floor };
    if (i > 0 && images[l.key]) Object.assign(lvl, levelImageFields(images[l.key], t, spec));
    return lvl;
  });

  const ents = buildNsMapEntities(spec, levelInfo);
  warnings.push(...ents.conflicts);

  onProgress?.('Karte anlegen');
  const prevLevel = getState().ui.activeLevel;
  const mapId = A.addMap({
    name: spec.name,
    imageUrl: baseImg.imageUrl,
    imagePath: baseImg.imagePath,
    imageUrlFull: baseImg.imageUrlFull || null,
    imageFullName: baseImg.imageFullName || null,
    width: baseImg.width,
    height: baseImg.height,
    grid: { ...levelInfo[base.key].grid, ...spec.gridStyle },
    extra: { ...spec.settings, levels, terrain: ents.terrain, darkness: ents.darkness },
  });
  if (activate) A.setActiveMap(mapId);
  else A.setActiveLevel(prevLevel); // addMap wählt die neue Basis-Ebene aus
  // Erst die Kartenzeile sicher speichern — Wände/Lichter/Übergänge verweisen
  // per Fremdschlüssel darauf.
  await persistMapDurable(mapId, campaignId);

  if (ents.walls.length) A.addWalls(mapId, ents.walls);
  if (ents.lights.length) A.addLights(mapId, ents.lights);
  for (const t of ents.transitions) A.addTransition({ mapId, ...t });

  const { homebrewCount, markerCount, tokenCount } = await addHomebrewAndMarkers(spec, ents, mapId, campaignId, warnings, onProgress);

  return {
    mapId,
    warnings,
    counts: { levels: levels.length, walls: ents.walls.length, lights: ents.lights.length, transitions: ents.transitions.length, terrain: ents.terrain.length, markers: markerCount, tokens: tokenCount, homebrew: homebrewCount },
  };
}

/**
 * Datei in eine vorhandene Karte einspielen. Ebenen werden über ihre Id aus
 * der Datei (so exportiert) bzw. ihren Namen wiedererkannt; Tokens auf einer
 * weggefallenen Ebene kommen auf die Basis-Ebene.
 */
export async function replaceNsMap(data, campaignId, mapId, onProgress) {
  const spec = parseNsMap(data);
  if (!getState().maps[mapId]) throw new Error('Die Karte, die ersetzt werden soll, gibt es nicht mehr.');
  const warnings = [...spec.warnings];
  const images = await loadLevelImages(spec, campaignId, warnings, onProgress);
  const s = getState();
  const map = s.maps[mapId];
  if (!map) throw new Error('Die Karte, die ersetzt werden soll, gibt es nicht mehr.');

  const base = spec.levels[0];
  const baseImg = images[base.key];
  const keep = keepsGrid(spec, images);
  const old = mapLevels(map).filter((l) => l.id);
  const used = new Set();
  const pickOld = (l) => {
    const o = old.find((x) => x.id === l.key && !used.has(x.id)) || old.find((x) => !used.has(x.id) && x.name === l.name);
    if (o) used.add(o.id);
    return o;
  };
  const levelInfo = {};
  const levels = spec.levels.map((l, i) => {
    const t = levelTransform(images[l.key] || baseImg, spec, keep);
    const prev = pickOld(l);
    const id = prev?.id || rid('lvl_');
    levelInfo[l.key] = { id, sx: t.sx, sy: t.sy, ox: t.ox, oy: t.oy, grid: t.grid };
    // Übrige Ebenen-Einstellungen bleiben; Bild/Raster kommen aus der Datei.
    const { imageUrl: _u, imagePath: _p, width: _w, height: _h, grid: _g, ...rest } = prev || {};
    void _u; void _p; void _w; void _h; void _g;
    const lvl = { ...rest, id, name: l.name, floor: l.floor };
    if (i > 0 && images[l.key]) Object.assign(lvl, levelImageFields(images[l.key], t, spec));
    return lvl;
  });

  const ents = buildNsMapEntities(spec, levelInfo);
  warnings.push(...ents.conflicts);

  onProgress?.('Karte ersetzen');
  const patch = {
    name: spec.name, levels, terrain: ents.terrain, darkness: ents.darkness, ...spec.settings,
    grid: { ...DEFAULT_GRID, ...levelInfo[base.key].grid, ...spec.gridStyle },
  };
  if (baseImg.imageUrl !== map.imageUrl || (baseImg.imagePath || null) !== (map.imagePath || null)) {
    Object.assign(patch, {
      imageUrl: baseImg.imageUrl, imagePath: baseImg.imagePath, width: baseImg.width, height: baseImg.height,
      imageUrlFull: baseImg.imageUrlFull || null, imageFullName: baseImg.imageFullName || null,
    });
  }
  const ofMap = (coll) => Object.values(coll || {}).filter((x) => x.mapId === mapId).map((x) => x.id);
  A.updateMap(mapId, patch);
  A.removeWalls(ofMap(s.walls));
  A.removeLights(ofMap(s.lights));
  ofMap(s.transitions).forEach((id) => A.removeTransition(id));
  ofMap(s.markers).forEach((id) => A.removeMarker(id));

  // Tokens auf weggefallenen Ebenen auf die Basis holen, Ansicht ebenso.
  const kept = new Set(levels.map((l) => l.id));
  const baseId = levels[0].id;
  let moved = 0;
  for (const t of Object.values(s.tokens)) {
    if (t.mapId === mapId && t.level && !kept.has(t.level)) { A.updateToken(t.id, { level: baseId }); moved++; }
  }
  if (moved) warnings.push(`${moved} Token(s) standen auf einer weggefallenen Ebene und sind jetzt auf „${levels[0].name}".`);
  const active = getState().ui.activeLevel;
  if (old.some((l) => l.id === active) && !kept.has(active)) A.setActiveLevel(baseId);

  if (ents.walls.length) A.addWalls(mapId, ents.walls);
  if (ents.lights.length) A.addLights(mapId, ents.lights);
  for (const t of ents.transitions) A.addTransition({ mapId, ...t });

  const { homebrewCount, markerCount, tokenCount } = await addHomebrewAndMarkers(spec, ents, mapId, campaignId, warnings, onProgress);

  return {
    mapId,
    warnings,
    counts: { levels: levels.length, walls: ents.walls.length, lights: ents.lights.length, transitions: ents.transitions.length, terrain: ents.terrain.length, markers: markerCount, tokens: tokenCount, homebrew: homebrewCount },
  };
}

// Mitgelieferte NPCs/Items ins eigene Homebrew (danach im Kompendium und in
// Markern auswählbar), dann die DM-Marker mit aufgelösten Verweisen.
async function addHomebrewAndMarkers(spec, ents, mapId, campaignId, warnings, onProgress) {
  let homebrewCount = 0;
  // Für die Verweise die GESPEICHERTEN Einträge nehmen (mit hochgeladenem Token-Bild).
  let hbForRefs = spec.homebrew;
  if (spec.homebrew?.entries?.length) {
    onProgress?.('Homebrew übernehmen');
    try {
      const res = await importHomebrewEntries(spec.homebrew, { onProgress: (t) => onProgress?.(`Homebrew ${t}`) });
      homebrewCount = res.created + res.updated;
      if (res.saved.length) hbForRefs = { entries: res.saved };
      warnings.push(...res.failed.map((f) => `Homebrew: ${f}`), ...res.warnings.map((w) => `Homebrew: ${w}`));
    } catch (e) { warnings.push(`Homebrew nicht übernommen: ${e?.message || e}`); }
  }
  let markerCount = 0;
  if (ents.markers.length) {
    onProgress?.('DM-Marker anlegen');
    const resolver = makeResolver(hbForRefs, getState().session.edition || '5e');
    for (const m of ents.markers) {
      const entries = [];
      for (const e of m.entries) entries.push(await resolveEntry(e, resolver, campaignId, m.title, warnings));
      if (A.addMarker({ ...m, mapId, entries })) markerCount++;
    }
  }
  const tokenCount = await placeFileTokens(ents.tokens || [], hbForRefs, mapId, warnings, onProgress);
  return { homebrewCount, markerCount, tokenCount };
}

// Fertig aufgestellte NPCs/Monster. Beim Ersetzen einer Karte bleiben Figuren,
// die es dort schon gibt (gleicher Name), wo sie im Spiel hingezogen wurden;
// nur fehlende kommen dazu.
async function placeFileTokens(list, hb, mapId, warnings, onProgress) {
  if (!list.length) return 0;
  onProgress?.('Figuren aufstellen');
  const resolver = makeResolver(hb, getState().session.edition || '5e');
  const have = new Map();
  for (const t of Object.values(getState().tokens || {})) {
    if (t.mapId === mapId) have.set(t.name, (have.get(t.name) || 0) + 1);
  }
  let placed = 0;
  for (const t of list) {
    let sb = t.statblock || null;
    if (!sb) {
      const found = await resolver.creature(t.ref);
      if (!found) { warnings.push(`Token „${t.name || t.ref}": NPC/Monster „${t.ref}" nicht gefunden — nicht aufgestellt.`); continue; }
      sb = clone(found);
      delete sb.token;
      delete sb._localMeta;
    }
    const name = t.name || sb.name || t.ref || 'NPC';
    if ((have.get(name) || 0) > 0) { have.set(name, have.get(name) - 1); continue; }
    if (A.placeStatblockToken(sb, { mapId, level: t.level, x: t.x, y: t.y, name, disposition: t.disposition, hidden: t.hidden })) placed++;
  }
  return placed;
}

// Item-/NPC-Verweise per Name: erst die Datei selbst, dann eigenes Homebrew
// und Kompendium (Listen nur bei Bedarf laden).
function makeResolver(hb, edition) {
  const fileList = (kind) => (hb?.entries || []).filter((x) => x.kind === kind).map((x) => x.entry);
  let items = null; let creatures = null; let handouts = null;
  return {
    async handout(ref) {
      const own = findByRef(ref, fileList('handouts'));
      if (own) return own;
      handouts ||= await listHomebrew('handouts').catch(() => []);
      return findByRef(ref, handouts);
    },
    async item(ref) {
      const own = findByRef(ref, fileList('items'));
      if (own) return own;
      items ||= await loadItemIndex(edition).catch(() => []);
      return findByRef(ref, items);
    },
    async creature(ref) {
      const own = findByRef(ref, fileList('creatures'));
      if (own) return own;
      creatures ||= await loadCreatureList(edition).catch(() => []);
      return findByRef(ref, creatures);
    },
  };
}

const clone = (o) => JSON.parse(JSON.stringify(o));
async function resolveEntry(raw, resolver, campaignId, markerTitle, warnings) {
  const { _raw, ref, image, ...e } = raw; void _raw;
  const where = `Marker „${markerTitle || 'ohne Titel'}"`;
  if (e.type === 'item' && !e.item) {
    const it = await resolver.item(ref);
    if (it) return normalizeEntry({ ...e, item: clone(it) });
    warnings.push(`${where}: Item „${ref}" nicht gefunden — als Stichpunkt angelegt.`);
    return normalizeEntry({ type: 'note', text: `Item: ${ref}${e.note ? ` — ${e.note}` : ''}` });
  }
  if (e.type === 'creature' && !e.statblock) {
    const sb = await resolver.creature(ref);
    if (sb) {
      // Ein noch nicht hochgeladenes Token-Bild (data:-URL, Homebrew-Import
      // fehlgeschlagen) nicht in jeden Marker kopieren.
      const copy = clone(sb);
      delete copy.token;
      delete copy._localMeta;
      return normalizeEntry({ ...e, statblock: copy });
    }
    warnings.push(`${where}: NPC „${ref}" nicht gefunden — als Stichpunkt angelegt.`);
    return normalizeEntry({ type: 'note', text: `NPC: ${ref}${e.count > 1 ? ` ×${e.count}` : ''}${e.note ? ` — ${e.note}` : ''}` });
  }
  if (e.type === 'handout') {
    const out = { ...e };
    let img = image;
    // Verweis auf ein vorbereitetes Handout (Datei oder eigenes Homebrew).
    if (ref && !out.body && !img) {
      const h = await resolver.handout(ref);
      if (h) {
        if (!out.title) out.title = h.name;
        out.body = h.body || '';
        if (h.language && !out.language) out.language = h.language;
        img = h.imageUrl || h.image;
      } else warnings.push(`${where}: Handout „${ref}" nicht gefunden.`);
    }
    // Text: HTML bleibt (bereinigt), sonst Markdown/Klartext umwandeln.
    if (typeof out.body === 'string' && out.body) out.body = /<[a-z][\s\S]*>/i.test(out.body) ? sanitizeHtml(out.body) : sanitizeHtml(renderMarkdown(out.body));
    if (typeof img === 'string' && /^https?:\/\//i.test(img)) out.imageUrl = img;
    else if (typeof img === 'string' && /^data:image\//i.test(img)) {
      try {
        // SVG → normales Bild (der Spieltisch zeigt SVG-Quellen nicht zuverlässig).
        const blob = await rasterIfSvg(imageDataToBlob(img), 2048);
        const ext = (blob.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
        Object.assign(out, await uploadHandoutImage(campaignId, new File([blob], `handout.${ext}`, { type: blob.type })));
      } catch (err) { warnings.push(`${where}: Bild für „${e.title || 'Handout'}" nicht hochgeladen (${err?.message || err}).`); }
    }
    return normalizeEntry(out);
  }
  return normalizeEntry(e);
}
