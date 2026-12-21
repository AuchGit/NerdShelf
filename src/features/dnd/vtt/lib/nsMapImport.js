// NerdShelf-Kartendatei importieren: Bilder aller Ebenen komprimieren und
// hochladen, Karte mit Ebenen/Gelände/Einstellungen in EINEM map/add anlegen,
// danach Wände, Lichter und Übergänge. Format + Umrechnung: nsMap.js.
import { parseNsMap, buildNsMapEntities, dataUrlToBlob, levelGridFor } from './nsMap';
import { importMapImage } from './mapImage';
import { uploadMapImage } from './mapStorage';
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

  return {
    mapId,
    warnings,
    counts: { levels: levels.length, walls: ents.walls.length, lights: ents.lights.length, transitions: ents.transitions.length, terrain: ents.terrain.length },
  };
}
