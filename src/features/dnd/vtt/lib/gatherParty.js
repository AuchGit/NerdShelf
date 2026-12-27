// DM: die Spielerfiguren einer Karte um eine Stelle aufstellen (Rechtsklick
// auf die Karte → „Gruppe hierher holen").
import { getState, transact } from '../state/store';
import * as A from '../state/actions';
import { snapToGrid } from './geometry';
import { toast } from './toast';

/** Die Spielerfiguren der Karte rund um eine Stelle aufstellen (Feld für Feld, von innen nach außen). */
export function gatherParty(mapId, level, at) {
  const s = getState();
  const map = s.maps[mapId];
  if (!map) return 0;
  const grid = A.levelGridOf(map, level) || map.grid;
  const party = Object.values(s.tokens).filter((t) => t.mapId === mapId && (t.kind === 'player' || t.characterId != null));
  if (!party.length) { toast('Auf dieser Karte stehen keine Spielerfiguren.', 'info'); return 0; }
  const cx = grid.sizeX || grid.size, cy = grid.sizeY || grid.size;
  const ring = [];
  for (let r = 0; ring.length < party.length && r < 6; r++) {
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) === r) ring.push([dx, dy]);
    }
  }
  transact(() => {
    party.forEach((t, i) => {
      const [dx, dy] = ring[i] || [0, 0];
      const spot = snapToGrid(at.x + dx * cx, at.y + dy * cy, grid, t.sizeCells || 1);
      A.updateToken(t.id, { x: spot.x, y: spot.y, level: level || null });
    });
  });
  return party.length;
}
