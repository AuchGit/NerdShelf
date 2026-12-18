import { describe, it, expect } from 'vitest';
import { carveOpenings } from '../wallCarve';
import { visibilityPolygon, pointInPolygon } from '../visibility';

const wall = (id, ax, ay, bx, by, extra = {}) => ({ id, a: { x: ax, y: ay }, b: { x: bx, y: by }, kind: 'both', ...extra });
const door = (id, ax, ay, bx, by, extra = {}) => ({ id, a: { x: ax, y: ay }, b: { x: bx, y: by }, kind: 'door', ...extra });

describe('carveOpenings', () => {
  it('ohne Öffnungen: dasselbe Array', () => {
    const ws = [wall('w1', 0, 0, 100, 0)];
    expect(carveOpenings(ws)).toBe(ws);
  });

  it('Tür mitten in der Wand: zwei Teilstücke mit allen Eigenschaften', () => {
    const w = wall('w1', 0, 0, 280, 0, { blockLight: false, heightFt: 10, noRoof: true, mapId: 'm', level: 'l1' });
    const d = door('d1', 70, 0, 140, 0);
    const out = carveOpenings([w, d]);
    const pieces = out.filter((x) => x.kind === 'both');
    expect(pieces).toHaveLength(2);
    expect(pieces[0].a).toEqual({ x: 0, y: 0 });
    expect(pieces[0].b).toEqual({ x: 70, y: 0 });
    expect(pieces[1].a).toEqual({ x: 140, y: 0 });
    expect(pieces[1].b).toEqual({ x: 280, y: 0 });
    for (const p of pieces) {
      expect(p.blockLight).toBe(false);
      expect(p.heightFt).toBe(10);
      expect(p.noRoof).toBe(true);
      expect(p.mapId).toBe('m');
      expect(p.level).toBe('l1');
      expect(p.id.startsWith('w1~')).toBe(true);
    }
    expect(out).toContain(d);
  });

  it('Tür rückwärts gezeichnet und am Wandende', () => {
    const out = carveOpenings([wall('w1', 0, 0, 0, 280), door('d1', 0, 280, 0, 210)]);
    const pieces = out.filter((x) => x.kind === 'both');
    expect(pieces).toHaveLength(1);
    expect(pieces[0].a).toEqual({ x: 0, y: 0 });
    expect(pieces[0].b).toEqual({ x: 0, y: 210 });
  });

  it('Tür deckt die ganze Wand ab: Wand entfällt', () => {
    const out = carveOpenings([wall('w1', 0, 0, 70, 0), door('d1', 0, 0, 70, 0)]);
    expect(out.filter((x) => x.kind === 'both')).toHaveLength(0);
  });

  it('zwei Öffnungen in einer Wand', () => {
    const out = carveOpenings([wall('w1', 0, 0, 700, 0), door('d1', 140, 0, 210, 0), { ...door('n1', 420, 0, 490, 0), kind: 'window' }]);
    const pieces = out.filter((x) => x.kind === 'both').map((p) => [p.a.x, p.b.x]);
    expect(pieces).toEqual([[0, 140], [210, 420], [490, 700]]);
  });

  it('schräge, angrenzende und parallel versetzte Türen schneiden nicht', () => {
    const ws = [
      wall('w1', 0, 0, 280, 0),
      door('d1', 280, 0, 350, 0),  // setzt die Wand fort (berührt nur)
      door('d2', 70, 20, 140, 20), // parallel daneben
      door('d3', 100, -30, 100, 30), // quer
    ];
    expect(carveOpenings(ws)).toBe(ws);
  });

  it('stabile Identität bei unveränderten Wänden (Licht-Cache)', () => {
    const w = wall('w1', 0, 0, 280, 0);
    const d = door('d1', 70, 0, 140, 0);
    const a = carveOpenings([w, d]);
    const b = carveOpenings([w, d]);
    expect(a[0]).toBe(b[0]);
    expect(a[1]).toBe(b[1]);
  });

  it('geöffnete Tür in einer Wand lässt Sicht durch', () => {
    // Raum 0..280 × 0..280, Tür in der oberen Wand; Beobachter innen.
    const top = wall('top', 0, 0, 280, 0);
    const d = door('d1', 105, 0, 175, 0, { open: true });
    const rest = [wall('r', 280, 0, 280, 280), wall('b', 280, 280, 0, 280), wall('l', 0, 280, 0, 0)];
    const blocking = (ws) => ws.filter((x) => !(x.kind === 'door' && x.open));
    const bounds = { minX: -500, minY: -500, maxX: 800, maxY: 800 };
    const o = { x: 140, y: 140 };
    const before = visibilityPolygon(o, blocking([top, d, ...rest]), bounds);
    const after = visibilityPolygon(o, blocking(carveOpenings([top, d, ...rest])), bounds);
    expect(pointInPolygon(140, -100, before)).toBe(false); // alte Daten: Wand blockt trotz offener Tür
    expect(pointInPolygon(140, -100, after)).toBe(true);
  });
});
