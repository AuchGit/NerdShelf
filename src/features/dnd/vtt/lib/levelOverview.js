// Ebenen-Übersicht (Spielleitung): alle Ebenen einer Karte nebeneinander wie
// auf einer großen Arbeitsfläche. Reine Layout-Mathe, renderer-unabhängig.
//
// Koordinaten sind Map-Koordinaten der AKTIVEN Ebene: sie liegt bei (0, 0),
// die übrigen links/rechts daneben, nach Stockwerk sortiert (Keller links,
// höhere Stockwerke rechts) und vertikal an ihr zentriert.

/** Maße + Bild einer Ebene (eigenes Kartenbild oder das der Basiskarte). */
export function levelDims(map, lvl) {
  const own = !!lvl?.imageUrl;
  return {
    w: (own && lvl.width) || map.width,
    h: (own && lvl.height) || map.height,
    imageUrl: own ? lvl.imageUrl : map.imageUrl,
  };
}

/**
 * Kacheln aller Ebenen relativ zur aktiven. Leere Liste bei < 2 Ebenen.
 * @returns {{ id, name, floor, x, y, w, h, imageUrl, active }[]}
 */
export function levelOverviewLayout(map, activeLevelId) {
  const levels = (map?.levels || []).filter(Boolean);
  if (levels.length < 2 || !map.width || !map.height) return [];
  const sorted = levels
    .map((l, i) => ({ l, i }))
    .sort((a, b) => ((a.l.floor ?? 0) - (b.l.floor ?? 0)) || (a.i - b.i))
    .map((e) => e.l);
  const dims = sorted.map((l) => levelDims(map, l));
  const gap = Math.max(...dims.map((d) => d.w)) * 0.15;
  let x = 0;
  const tiles = sorted.map((l, i) => {
    const t = { id: l.id, name: l.name || '', floor: l.floor ?? 0, x, y: 0, ...dims[i], active: false };
    x += dims[i].w + gap;
    return t;
  });
  const act = tiles.find((t) => t.id === activeLevelId) || tiles.find((t) => t.id === levels[0].id);
  const ox = act.x;
  for (const t of tiles) {
    t.x -= ox;
    t.y = (act.h - t.h) / 2;
  }
  act.active = true;
  return tiles;
}

/** Kachel (nicht die aktive) unter einem Punkt in Map-Koordinaten, sonst null. */
export function levelTileAt(tiles, x, y) {
  return tiles.find((t) => !t.active && x >= t.x && x <= t.x + t.w && y >= t.y && y <= t.y + t.h) || null;
}

/**
 * Sichtbarkeit der Übersicht (0..1) aus dem Zoom: erst wenn die aktive Ebene
 * deutlich kleiner als der Bildschirm ist, blenden die anderen ein.
 * `frac` = Anteil des Bildschirms, den die aktive Ebene (größere Achse) füllt.
 */
export const OVERVIEW_FULL_AT = 0.55;
export const OVERVIEW_GONE_AT = 0.8;
export function overviewAlpha(frac) {
  if (!(frac > 0)) return 0;
  return Math.max(0, Math.min(1, (OVERVIEW_GONE_AT - frac) / (OVERVIEW_GONE_AT - OVERVIEW_FULL_AT)));
}
