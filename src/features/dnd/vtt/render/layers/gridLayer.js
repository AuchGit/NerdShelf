// Grid layer. Redraws only when the active map's grid params change.
import { Graphics } from 'pixi.js';
import { GRID_STYLES } from '../../lib/constants';

export class GridLayer {
  constructor() {
    this.container = new Graphics();
    this.container.eventMode = 'none'; // never intercept pointer events
    this._key = null; // dirty check
  }

  update(map) {
    if (!map) { this.container.clear(); this._key = null; return; }
    const g = map.grid;
    const key = `${map.width}x${map.height}|${g.size}|${g.sizeX}|${g.sizeY}|${g.offsetX}|${g.offsetY}|${g.color}|${g.opacity}|${g.thickness}|${g.style}|${g.snapMapToGrid ? `${g.cols}x${g.rows}` : ''}`;
    if (key === this._key) return;
    this._key = key;
    this.draw(map);
  }

  draw(map) {
    const g = map.grid;
    const gfx = this.container;
    gfx.clear();
    if (g.opacity <= 0 || g.size <= 0) return;

    const dash = GRID_STYLES[g.style]?.dash || null;

    // "Auf volle Felder snappen": genau g.cols × g.rows Zellen mit den
    // per-Achsen-Zellgrößen (sizeX/sizeY) — das Raster füllt die Karte EXAKT
    // (cols·sizeX == mapWidth, rows·sizeY == mapHeight), keine halben Felder.
    if (g.snapMapToGrid && g.cols > 0 && g.rows > 0) {
      const sx = g.sizeX || g.size; const sy = g.sizeY || g.size;
      const x0 = g.offsetX; const x1 = g.offsetX + g.cols * sx;
      const y0 = g.offsetY; const y1 = g.offsetY + g.rows * sy;
      for (let c = 0; c <= g.cols; c++) addLine(gfx, x0 + c * sx, y0, x0 + c * sx, y1, dash);
      for (let r = 0; r <= g.rows; r++) addLine(gfx, x0, y0 + r * sy, x1, y0 + r * sy, dash);
      gfx.stroke({ width: g.thickness, color: g.color, alpha: g.opacity, pixelLine: false });
      return;
    }

    // Freies Raster: Zellgröße pro Achse (aus der Kalibrierung am Bild auch
    // leicht rechteckig, sonst quadratisch = grid.size).
    const sx = g.sizeX || g.size; const sy = g.sizeY || g.size;
    const cols = Math.ceil((map.width - g.offsetX) / sx);
    const rows = Math.ceil((map.height - g.offsetY) / sy);

    // Vertical lines
    for (let c = 0; c <= cols; c++) {
      const x = g.offsetX + c * sx;
      if (x < 0 || x > map.width) continue;
      addLine(gfx, x, 0, x, map.height, dash);
    }
    // Horizontal lines
    for (let r = 0; r <= rows; r++) {
      const y = g.offsetY + r * sy;
      if (y < 0 || y > map.height) continue;
      addLine(gfx, 0, y, map.width, y, dash);
    }

    gfx.stroke({ width: g.thickness, color: g.color, alpha: g.opacity, pixelLine: false });
  }
}

// Append a (possibly dashed) line's segments to a Graphics, to be stroked once.
function addLine(gfx, x1, y1, x2, y2, dash) {
  if (!dash) {
    gfx.moveTo(x1, y1).lineTo(x2, y2);
    return;
  }
  const [on, off] = dash;
  const len = Math.hypot(x2 - x1, y2 - y1);
  const ux = (x2 - x1) / len;
  const uy = (y2 - y1) / len;
  let pos = 0;
  while (pos < len) {
    const segEnd = Math.min(pos + on, len);
    gfx.moveTo(x1 + ux * pos, y1 + uy * pos).lineTo(x1 + ux * segEnd, y1 + uy * segEnd);
    pos = segEnd + off;
  }
}
