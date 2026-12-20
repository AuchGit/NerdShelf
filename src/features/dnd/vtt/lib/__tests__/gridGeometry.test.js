// Raster-Mathe: Ausrichtung am Bild (Referenz-Rechteck) und rechteckige Zellen.
import { describe, it, expect } from 'vitest';
import { gridFromCalibration, pointToCell, cellCenter, snapToGrid, gridDistanceFt } from '../geometry';

describe('gridFromCalibration', () => {
  it('trifft ein exaktes Schachbrett (8×8 à 64 px ab 100/37)', () => {
    const g = gridFromCalibration({ x: 100, y: 37, w: 512, h: 512, cols: 8, rows: 8, square: true });
    expect(g.size).toBe(64);
    expect(g.sizeX).toBeNull();
    expect(g.offsetX).toBe(100 % 64);
    expect(g.offsetY).toBe(37);
    // Die Rechteck-Ecken liegen auf Rasterlinien.
    const c = pointToCell(100 + 1, 37 + 1, { ...g });
    const tl = cellCenter(c.col, c.row, g);
    expect(tl.x).toBeCloseTo(132, 6);
    expect(tl.y).toBeCloseTo(69, 6);
  });

  it('nimmt Bruchteile von Pixeln mit (z. B. 70,4 px pro Feld)', () => {
    const g = gridFromCalibration({ x: 0, y: 0, w: 704, h: 352, cols: 10, rows: 5 });
    expect(g.size).toBeCloseTo(70.4, 3);
    expect(g.offsetX).toBeCloseTo(0, 3);
  });

  it('quadratisch: Abweichung wird um den Mittelpunkt verteilt', () => {
    // 8 Felder breit = 520 px, 8 hoch = 504 px → Mittel 64 px.
    const g = gridFromCalibration({ x: 0, y: 0, w: 520, h: 504, cols: 8, rows: 8, square: true });
    expect(g.size).toBe(64);
    // Mitte x = 260 → linke Kante 260 − 256 = 4; oben: 252 − 256 = −4 → 60.
    expect(g.offsetX).toBe(4);
    expect(g.offsetY).toBe(60);
  });

  it('rechteckig: eigene Zellgröße pro Achse', () => {
    const g = gridFromCalibration({ x: 10, y: 20, w: 520, h: 504, cols: 8, rows: 8, square: false });
    expect(g.sizeX).toBe(65);
    expect(g.sizeY).toBe(63);
    expect(g.size).toBe(64);
    expect(g.offsetX).toBe(10);
    expect(g.offsetY).toBe(20);
    const snapped = snapToGrid(10 + 65 * 2 + 3, 20 + 63 * 3 + 5, g, 1);
    expect(snapped.x).toBeCloseTo(10 + 65 * 2.5, 6);
    expect(snapped.y).toBeCloseTo(20 + 63 * 3.5, 6);
    // Ein Feld nach rechts = 5 ft, auch mit rechteckigen Zellen.
    expect(gridDistanceFt({ x: 0, y: 0 }, { x: 65, y: 0 }, g)).toBe(5);
    expect(gridDistanceFt({ x: 0, y: 0 }, { x: 0, y: 63 }, g)).toBe(5);
  });

  it('negative Ecken (Rechteck über den Kartenrand) ergeben trotzdem 0 ≤ Offset < Feld', () => {
    const g = gridFromCalibration({ x: -30, y: -10, w: 300, h: 300, cols: 5, rows: 5 });
    expect(g.offsetX).toBeGreaterThanOrEqual(0);
    expect(g.offsetX).toBeLessThan(g.size);
    expect(g.offsetX).toBe(30);
    expect(g.offsetY).toBe(50);
  });
});
