// Türen und Fenster, die AUF einer durchgehenden Wand liegen, schneiden ihre
// Öffnung aus dieser Wand heraus — für Licht, Sicht, Bewegung und die
// Raum-Erkennung. Die gespeicherten Wände bleiben unverändert (nicht
// destruktiv): verschiebt oder löscht der DM die Tür, schließt sich die Wand
// von selbst wieder. Vorher blieb die Wand unter der Tür einfach stehen — eine
// geöffnete Tür ließ dann weder Licht noch Sicht noch Bewegung durch.

const isOpening = (w) => w.kind === 'door' || w.kind === 'window';

// Teilstücke pro Wand-Objekt merken: unveränderte Wände/Öffnungen liefern
// dieselben Objekte (Identität) → die Licht-Caches bleiben gültig.
const memo = new WeakMap(); // wall -> { sig, pieces }

// walls: Wände EINER Karte+Ebene. tolPx: wie weit ein Tür-Endpunkt neben der
// Wand-Geraden liegen darf, um noch als „in der Wand" zu gelten.
// Liefert dasselbe Array zurück, wenn nichts zu schneiden ist.
export function carveOpenings(walls, tolPx = 2) {
  if (!walls || !walls.length) return walls;
  const openings = walls.filter(isOpening);
  if (!openings.length) return walls;
  let out = null;
  for (let i = 0; i < walls.length; i++) {
    const w = walls[i];
    const r = isOpening(w) ? w : carveOne(w, openings, tolPx);
    if (r === w) { if (out) out.push(w); continue; }
    if (!out) out = walls.slice(0, i);
    for (const p of r) out.push(p);
  }
  return out || walls;
}

function carveOne(w, openings, tol) {
  const wx = w.b.x - w.a.x;
  const wy = w.b.y - w.a.y;
  const l2 = wx * wx + wy * wy;
  if (l2 < 1) return w;
  const L = Math.sqrt(l2);
  const eps = 0.5 / L; // ein halber Pixel in Wand-Parametern
  const minX = Math.min(w.a.x, w.b.x) - tol, maxX = Math.max(w.a.x, w.b.x) + tol;
  const minY = Math.min(w.a.y, w.b.y) - tol, maxY = Math.max(w.a.y, w.b.y) + tol;
  let cuts = null;
  let sig = '';
  for (const o of openings) {
    if (Math.max(o.a.x, o.b.x) < minX || Math.min(o.a.x, o.b.x) > maxX
      || Math.max(o.a.y, o.b.y) < minY || Math.min(o.a.y, o.b.y) > maxY) continue;
    // Beide Endpunkte der Öffnung auf der Wand-Geraden?
    const dA = ((o.a.x - w.a.x) * wy - (o.a.y - w.a.y) * wx) / L;
    const dB = ((o.b.x - w.a.x) * wy - (o.b.y - w.a.y) * wx) / L;
    if (Math.abs(dA) > tol || Math.abs(dB) > tol) continue;
    const tA = ((o.a.x - w.a.x) * wx + (o.a.y - w.a.y) * wy) / l2;
    const tB = ((o.b.x - w.a.x) * wx + (o.b.y - w.a.y) * wy) / l2;
    const lo = Math.min(tA, tB);
    const hi = Math.max(tA, tB);
    // Nur berührend, daneben oder winzig → kein Schnitt.
    if (hi <= eps || lo >= 1 - eps || hi - lo <= eps) continue;
    (cuts ||= []).push({ lo, hi, pLo: tA < tB ? o.a : o.b, pHi: tA < tB ? o.b : o.a });
    sig += `${o.a.x},${o.a.y},${o.b.x},${o.b.y};`;
  }
  if (!cuts) return w;
  const m = memo.get(w);
  if (m && m.sig === sig) return m.pieces;
  cuts.sort((p, q) => p.lo - q.lo);
  const { id, a, b, ...props } = w;
  void a; void b;
  const pieces = [];
  // Die Teilstücke enden GENAU an den Endpunkten der Öffnung (nicht an deren
  // Projektion) — sonst bliebe an der Fuge ein haarfeiner Spalt für Licht.
  let curT = 0;
  let curP = w.a;
  for (const c of cuts) {
    if (c.lo > curT + eps) pieces.push({ ...props, id: `${id}~${pieces.length}`, a: { x: curP.x, y: curP.y }, b: { x: c.pLo.x, y: c.pLo.y } });
    if (c.hi > curT) { curT = c.hi; curP = c.pHi; }
  }
  if (curT < 1 - eps) pieces.push({ ...props, id: `${id}~${pieces.length}`, a: { x: curP.x, y: curP.y }, b: { x: w.b.x, y: w.b.y } });
  memo.set(w, { sig, pieces });
  return pieces;
}
