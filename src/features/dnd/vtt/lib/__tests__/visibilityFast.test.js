// Der beschleunigte Sichtlinien-Sweep (Winkel-Eimer + Abstands-Abbruch) muss
// exakt dieselben Polygone liefern wie der klassische Brute-Force-Sweep — hier
// als Referenz nachgebaut und gegen zufällige Wandsätze verglichen. Dazu das
// Kreis-Clipping, das im Licht-Compositor die Stencil-Masken ersetzt.
import { describe, it, expect } from 'vitest';
import { visibilityPolygon, circleClipPolygon, circlePolyArea, pointInPolygon } from '../visibility';

// ── Referenz: der ursprüngliche O(n²)-Sweep ──
function referencePolygon(origin, walls, bounds) {
  const EXT = 1.5; const EPS = 0.0001;
  const seg = (ax, ay, bx, by) => ({ ax, ay, bx, by });
  const segs = [
    ...walls.map((w) => {
      const dx = w.b.x - w.a.x, dy = w.b.y - w.a.y; const len = Math.hypot(dx, dy) || 1;
      const ex = (dx / len) * EXT, ey = (dy / len) * EXT;
      return { ax: w.a.x - ex, ay: w.a.y - ey, bx: w.b.x + ex, by: w.b.y + ey };
    }),
    seg(bounds.minX, bounds.minY, bounds.maxX, bounds.minY),
    seg(bounds.maxX, bounds.minY, bounds.maxX, bounds.maxY),
    seg(bounds.maxX, bounds.maxY, bounds.minX, bounds.maxY),
    seg(bounds.minX, bounds.maxY, bounds.minX, bounds.minY),
  ];
  const angles = [];
  for (const s of segs) {
    for (const [px, py] of [[s.ax, s.ay], [s.bx, s.by]]) {
      const a = Math.atan2(py - origin.y, px - origin.x);
      angles.push(a - EPS, a, a + EPS);
    }
  }
  const points = [];
  for (const a of angles) {
    const dx = Math.cos(a), dy = Math.sin(a);
    let closest = null, closestT = Infinity;
    for (const s of segs) {
      const sdx = s.bx - s.ax, sdy = s.by - s.ay;
      const denom = dx * sdy - dy * sdx;
      if (Math.abs(denom) < 1e-12) continue;
      const t2 = ((s.ax - origin.x) * dy - (s.ay - origin.y) * dx) / denom;
      const t1 = (sdx * (origin.y - s.ay) - sdy * (origin.x - s.ax)) / denom;
      if (t1 < 0 || t2 < 0 || t2 > 1) continue;
      if (t1 < closestT) { closestT = t1; closest = { x: origin.x + dx * t1, y: origin.y + dy * t1 }; }
    }
    if (closest) points.push({ ...closest, a });
  }
  points.sort((p, q) => p.a - q.a);
  return points.map((p) => ({ x: p.x, y: p.y }));
}

// Deterministischer Zufall (mulberry32), damit Fehlschläge reproduzierbar sind.
function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const BOUNDS = { minX: 0, minY: 0, maxX: 2000, maxY: 1400 };

function randomWalls(rand, count, gridded) {
  const walls = [];
  const snap = (v) => (gridded ? Math.round(v / 70) * 70 : v);
  for (let i = 0; i < count; i++) {
    const x = snap(rand() * 2000), y = snap(rand() * 1400);
    const len = 30 + rand() * 300; const ang = gridded ? (Math.floor(rand() * 4) * Math.PI) / 2 : rand() * Math.PI * 2;
    walls.push({ a: { x, y }, b: { x: snap(x + Math.cos(ang) * len), y: snap(y + Math.sin(ang) * len) } });
  }
  // ein paar zusammenhängende Züge (gemeinsame Endpunkte wie beim Wand-Werkzeug)
  for (let c = 0; c < 4; c++) {
    let p = { x: snap(rand() * 2000), y: snap(rand() * 1400) };
    for (let i = 0; i < 6; i++) {
      const q = { x: snap(p.x + (rand() - 0.5) * 400), y: snap(p.y + (rand() - 0.5) * 400) };
      walls.push({ a: p, b: q }); p = q;
    }
  }
  return walls;
}

const samePoly = (a, b) => {
  expect(a.length).toBe(b.length);
  for (let i = 0; i < a.length; i++) {
    expect(Math.abs(a[i].x - b[i].x)).toBeLessThan(1e-6);
    expect(Math.abs(a[i].y - b[i].y)).toBeLessThan(1e-6);
  }
};

describe('visibilityPolygon (Winkel-Eimer) = Referenz-Sweep', () => {
  it('zufällige freie Wände, viele Beobachter', () => {
    const rand = rng(1234);
    for (let round = 0; round < 12; round++) {
      const walls = randomWalls(rand, 40 + round * 10, false);
      for (let o = 0; o < 6; o++) {
        const origin = { x: 5 + rand() * 1990, y: 5 + rand() * 1390 };
        samePoly(visibilityPolygon(origin, walls, BOUNDS), referencePolygon(origin, walls, BOUNDS));
      }
    }
  });

  it('Raster-Wände mit Beobachtern auf Zellmitten und Gitterpunkten', () => {
    const rand = rng(99);
    for (let round = 0; round < 8; round++) {
      const walls = randomWalls(rand, 60, true);
      for (let o = 0; o < 6; o++) {
        const onVertex = o % 2 === 0;
        const origin = { x: Math.round(rand() * 28) * 70 + (onVertex ? 0 : 35), y: Math.round(rand() * 19) * 70 + (onVertex ? 0 : 35) };
        samePoly(visibilityPolygon(origin, walls, BOUNDS), referencePolygon(origin, walls, BOUNDS));
      }
    }
  });

  it('Beobachter direkt AUF einer Wand und auf dem Kartenrand', () => {
    const walls = [{ a: { x: 100, y: 500 }, b: { x: 900, y: 500 } }, { a: { x: 500, y: 100 }, b: { x: 500, y: 450 } }];
    for (const origin of [{ x: 300, y: 500 }, { x: 0, y: 700 }, { x: 2000, y: 0 }, { x: 500, y: 300 }]) {
      samePoly(visibilityPolygon(origin, walls, BOUNDS), referencePolygon(origin, walls, BOUNDS));
    }
  });
});

describe('circleClipPolygon', () => {
  const area = (flat) => { let a = 0; for (let i = 0, n = flat.length / 2; i < n; i++) { const j = (i + 1) % n; a += flat[i * 2] * flat[j * 2 + 1] - flat[j * 2] * flat[i * 2 + 1]; } return Math.abs(a) / 2; };
  const toPts = (flat) => { const p = []; for (let i = 0; i < flat.length; i += 2) p.push({ x: flat[i], y: flat[i + 1] }); return p; };

  it('ohne Wände: voller Kreis', () => {
    const o = { x: 1000, y: 700 };
    const poly = visibilityPolygon(o, [], BOUNDS);
    const flat = circleClipPolygon(poly, o, o.x, o.y, 200);
    expect(Math.abs(area(flat) - Math.PI * 200 * 200) / (Math.PI * 200 * 200)).toBeLessThan(0.01);
  });

  it('entspricht Punkt-für-Punkt „im Kreis UND im Sichtpolygon"', () => {
    const rand = rng(7);
    for (let round = 0; round < 10; round++) {
      const walls = randomWalls(rand, 30, round % 2 === 0);
      const o = { x: 300 + rand() * 1400, y: 300 + rand() * 800 };
      const poly = visibilityPolygon(o, walls, BOUNDS);
      const r = 80 + rand() * 400;
      const c = { x: o.x + (rand() - 0.5) * 10, y: o.y + (rand() - 0.5) * 10 }; // leicht versetzte Mitte (Nudge)
      const clip = toPts(circleClipPolygon(poly, o, c.x, c.y, r));
      let wrong = 0; let tested = 0;
      for (let s = 0; s < 1500; s++) {
        const x = c.x + (rand() * 2 - 1) * r * 1.1, y = c.y + (rand() * 2 - 1) * r * 1.1;
        const d = Math.hypot(x - c.x, y - c.y);
        if (Math.abs(d - r) < 1.5) continue; // Kreisrand: Sehnen-Toleranz
        const expected = d < r && pointInPolygon(x, y, poly);
        tested++;
        if (pointInPolygon(x, y, clip) !== expected) wrong++;
      }
      // Polygonkanten-Nachbarschaft darf minimal abweichen (Rundung) — praktisch 0.
      expect(wrong / tested).toBeLessThan(0.003);
    }
  });

  it('Mitte außerhalb des Kreises → null (Masken-Fallback)', () => {
    const o = { x: 500, y: 500 };
    const poly = visibilityPolygon(o, [], BOUNDS);
    expect(circleClipPolygon(poly, o, 900, 500, 100)).toBeNull();
  });

  it('degeneriertes Polygon → voller Kreis wie die ungemaskte Scheibe', () => {
    const flat = circleClipPolygon([], { x: 0, y: 0 }, 0, 0, 50);
    expect(Math.abs(area(flat) - Math.PI * 2500) / (Math.PI * 2500)).toBeLessThan(0.02);
  });

  // Fehlerfall aus dem echten Betrieb: eine Wand liegt GENAU im Lichtradius
  // (tangiert den Kreis), ihr Ende direkt unter dem Licht. Früher wurde die
  // Berührung als Ein-/Austritt am selben Punkt gewertet → Fläche 0, das
  // Licht verschwand (Räume blieben schwarz).
  it('tangierende Wand verschluckt das Licht nicht', () => {
    const walls = [{ a: { x: 450, y: 350 }, b: { x: 500, y: 350 } }, { a: { x: 300, y: 450 }, b: { x: 500, y: 450 } }];
    const o = { x: 500, y: 250 }; const r = 100;
    const poly = visibilityPolygon(o, walls, { minX: o.x - r - 12, minY: o.y - r - 12, maxX: o.x + r + 12, maxY: o.y + r + 12 });
    const flat = circleClipPolygon(poly, o, o.x, o.y, r);
    expect(flat).not.toBeNull();
    expect(Math.abs(area(flat) - Math.PI * r * r) / (Math.PI * r * r)).toBeLessThan(0.02);
  });

  // Raster-Daten (Wände auf Gitterlinien, Lichter auf Zellmitten/Gitterlinien,
  // Radien in halben Zellen) erzeugen ständig exakte Berührungen. Die Fläche
  // muss der exakten Schnittfläche Kreis ∩ Sichtpolygon entsprechen.
  it('Raster-Sonderfälle: Fläche = exakte Schnittfläche', () => {
    const rand = rng(11);
    const G = 50;
    const pt = () => ({ x: Math.round(rand() * 12) * G, y: Math.round(rand() * 10) * G });
    let checked = 0;
    for (let n = 0; n < 1500; n++) {
      const walls = [];
      const k = 2 + Math.floor(rand() * 10);
      for (let i = 0; i < k; i++) {
        const a = pt(); const len = Math.round(rand() * 6) * G;
        const b = rand() < 0.5 ? { x: a.x + len, y: a.y } : { x: a.x, y: a.y + len };
        walls.push({ a, b });
        if (rand() < 0.2) walls.push({ a: { ...b }, b: { ...a } });
      }
      const o = rand() < 0.5
        ? { x: Math.round(rand() * 11) * G + G / 2, y: Math.round(rand() * 9) * G + G / 2 }
        : { x: Math.round(rand() * 11) * G + G / 2, y: Math.round(rand() * 9) * G };
      const r = [25, 50, 75, 100, 125, 175, 200][Math.floor(rand() * 7)];
      const poly = visibilityPolygon(o, walls, { minX: o.x - r - 12, minY: o.y - r - 12, maxX: o.x + r + 12, maxY: o.y + r + 12 });
      const flat = circleClipPolygon(poly, o, o.x, o.y, r);
      expect(flat).not.toBeNull();
      const want = circlePolyArea(poly, o.x, o.y, r);
      const got = flat.length >= 6 ? area(flat) : 0;
      expect(Math.abs(got - want)).toBeLessThan(Math.max(4, want * 0.02) + 0.35 * 2 * Math.PI * r);
      checked++;
    }
    expect(checked).toBe(1500);
  });
});

describe('circlePolyArea (Gegenprobe des Kreis-Clippings)', () => {
  it('Quadrat um den Kreis → Kreisfläche; Kreis um das Quadrat → Quadratfläche', () => {
    const sq = (h) => [{ x: -h, y: -h }, { x: h, y: -h }, { x: h, y: h }, { x: -h, y: h }];
    expect(circlePolyArea(sq(100), 0, 0, 50)).toBeCloseTo(Math.PI * 2500, 6);
    expect(circlePolyArea(sq(10), 0, 0, 50)).toBeCloseTo(400, 6);
  });
  it('Halbebene durch den Mittelpunkt → halber Kreis', () => {
    const half = [{ x: -100, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: -100, y: 100 }];
    expect(circlePolyArea(half, 0, 0, 50)).toBeCloseTo((Math.PI * 2500) / 2, 6);
  });
});
