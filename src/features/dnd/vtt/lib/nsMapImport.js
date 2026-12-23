// NerdShelf-Kartendatei importieren: Bilder aller Ebenen komprimieren und
// hochladen, Karte mit Ebenen/Gelände/Einstellungen in EINEM map/add anlegen,
// danach Wände, Lichter und Übergänge. Format + Umrechnung: nsMap.js.
import { parseNsMap, buildNsMapEntities, dataUrlToBlob, levelGridFor } from './nsMap';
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

const rid = (p) => p + Math.random().toString(36).slice(2, 10);

/**
 * @param data        geparstes JSON der Datei
 * @param campaignId  Ziel-Kampagne (Bild-Upload)
 * @param onProgress  optional (text) => void
 * @returns {{ mapId, warnings, counts }}
 */
export async function importNsMap(data, campaignId, onProgress) {
  const spec = parseNsMap(data);
  const warnings = [...spec.warnings];

  // Bilder: Basis-Ebene Pflicht, weitere Ebenen optional (ohne Bild teilen sie
  // das Kartenbild der Basis).
  const images = {};
  for (const [i, l] of spec.levels.entries()) {
    if (!l.image) continue;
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

  const base = spec.levels[0];
  const baseImg = images[base.key];
  const levelInfo = {};
  const levels = spec.levels.map((l, i) => {
    const img = images[l.key] || baseImg;
    const g = levelGridFor(img.width, img.height, spec.cols, spec.rows);
    const id = rid('lvl_');
    levelInfo[l.key] = { id, sx: g.sx, sy: g.sy, grid: g };
    const lvl = { id, name: l.name, floor: l.floor };
    if (i > 0 && images[l.key]) {
      const { sx: _sx, sy: _sy, ...grid } = g; void _sx; void _sy;
      Object.assign(lvl, { imageUrl: images[l.key].imageUrl, imagePath: images[l.key].imagePath, width: img.width, height: img.height, grid: { ...DEFAULT_GRID, ...spec.gridStyle, ...grid } });
    }
    return lvl;
  });

  const ents = buildNsMapEntities(spec, levelInfo);
  warnings.push(...ents.conflicts);
  const { sx: _bx, sy: _by, ...baseGrid } = levelInfo[base.key].grid; void _bx; void _by;

  onProgress?.('Karte anlegen');
  const mapId = A.addMap({
    name: spec.name,
    imageUrl: baseImg.imageUrl,
    imagePath: baseImg.imagePath,
    width: baseImg.width,
    height: baseImg.height,
    grid: { ...spec.gridStyle, ...baseGrid },
    extra: { ...spec.settings, levels, terrain: ents.terrain, darkness: ents.darkness },
  });
  A.setActiveMap(mapId);
  // Erst die Kartenzeile sicher speichern — Wände/Lichter/Übergänge verweisen
  // per Fremdschlüssel darauf.
  await persistMapDurable(mapId, campaignId);

  if (ents.walls.length) A.addWalls(mapId, ents.walls);
  if (ents.lights.length) A.addLights(mapId, ents.lights);
  for (const t of ents.transitions) A.addTransition({ mapId, ...t });

  // Mitgelieferte NPCs/Items ins eigene Homebrew (danach im Kompendium und in
  // Markern auswählbar), dann die DM-Marker mit aufgelösten Verweisen.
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

  return {
    mapId,
    warnings,
    counts: { levels: levels.length, walls: ents.walls.length, lights: ents.lights.length, transitions: ents.transitions.length, terrain: ents.terrain.length, markers: markerCount, homebrew: homebrewCount },
  };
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
        const blob = dataUrlToBlob(img);
        const ext = (blob.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
        Object.assign(out, await uploadHandoutImage(campaignId, new File([blob], `handout.${ext}`, { type: blob.type })));
      } catch (err) { warnings.push(`${where}: Bild für „${e.title || 'Handout'}" nicht hochgeladen (${err?.message || err}).`); }
    }
    return normalizeEntry(out);
  }
  return normalizeEntry(e);
}
