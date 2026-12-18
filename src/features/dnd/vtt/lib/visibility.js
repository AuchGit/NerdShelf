// Line-of-sight visibility polygon (classic angular sweep / ray casting).
//
// Given an observer point, a set of light-blocking wall segments, and the map
// bounds, returns the polygon of everything the observer can see. Used to drive
// dynamic fog of war: the visible polygon is the "hole" cut in the dark overlay.
//
// Algorithm (klassisch): cast 3 rays toward each segment endpoint (the endpoint angle and
// ±epsilon, so rays slip just past corners), find the nearest wall hit along
// each ray, then sort hits by angle and connect them.
//
// Beschleunigt für wandreiche Karten (UVTT-Importe mit hunderten Segmenten):
// Statt jeden Strahl gegen JEDES Segment zu testen (O(n²)), wird jedes Segment
// in die Winkel-Eimer eingetragen, die es vom Beobachter aus überdeckt — ein
// Strahl prüft nur die Segmente seines Eimers. Innerhalb eines Eimers liegen die
// Segmente nach Abstand sortiert; sobald das nächste Segment weiter weg ist als
// der bisher nächste Treffer, endet die Suche. Das Ergebnis ist identisch zum
// Brute-Force-Sweep (Tests vergleichen beide), nur um Größenordnungen schneller.

const EPS = 0.0001;
const EXT = 1.5;
const TWO_PI = Math.PI * 2;
const BUCKETS = 512;
const BUCKET_W = TWO_PI / BUCKETS;
// Numerischer Spielraum (rad) beim Eintragen eines Segment-Bogens — deutlich
// größer als jeder Rundungsfehler des Treffertests, also garantiert Obermenge.
const ARC_PAD = 1e-6;
// Wiederverwendete Eimer (visibilityPolygon ist nicht reentrant → sicher).
const _buckets = Array.from({ length: BUCKETS }, () => []);

const bucketOf = (a) => {
  const b = Math.floor((a + Math.PI) / BUCKET_W) % BUCKETS;
  return b < 0 ? b + BUCKETS : b;
};

/**
 * @param {{x,y}} origin
 * @param {{a:{x,y}, b:{x,y}}[]} walls  light-blocking segments (map-space)
 * @param {{minX,minY,maxX,maxY}} bounds
 * @returns {{x,y}[]} visibility polygon in map space
 */
export function visibilityPolygon(origin, walls, bounds) {
  const ox = origin.x, oy = origin.y;
  // Bounds become four segments so the polygon is always closed by the map edge.
  // Each wall is EXTENDED ~1.5px at both ends so the ±EPS corner rays can't slip
  // through the hairline gap where two walls meet — that gap is what let light
  // (and sight) leak through a wall a token/light sits on.
  const n = walls.length + 4;
  const ax = new Float64Array(n), ay = new Float64Array(n), bx = new Float64Array(n), by = new Float64Array(n);
  let k = 0;
  for (const w of walls) {
    const dx = w.b.x - w.a.x, dy = w.b.y - w.a.y; const len = Math.hypot(dx, dy) || 1;
    const ex = (dx / len) * EXT, ey = (dy / len) * EXT;
    ax[k] = w.a.x - ex; ay[k] = w.a.y - ey; bx[k] = w.b.x + ex; by[k] = w.b.y + ey; k++;
  }
  const setSeg = (x1, y1, x2, y2) => { ax[k] = x1; ay[k] = y1; bx[k] = x2; by[k] = y2; k++; };
  setSeg(bounds.minX, bounds.minY, bounds.maxX, bounds.minY);
  setSeg(bounds.maxX, bounds.minY, bounds.maxX, bounds.maxY);
  setSeg(bounds.maxX, bounds.maxY, bounds.minX, bounds.maxY);
  setSeg(bounds.minX, bounds.maxY, bounds.minX, bounds.minY);

  // Strahlwinkel (Reihenfolge wie beim klassischen Sweep) + Abstand jedes
  // Segments zum Beobachter (untere Schranke jeder Trefferdistanz).
  const angles = new Float64Array(n * 6);
  const minD = new Float64Array(n);
  let ai = 0;
  for (let i = 0; i < n; i++) {
    const ta = Math.atan2(ay[i] - oy, ax[i] - ox);
    const tb = Math.atan2(by[i] - oy, bx[i] - ox);
    angles[ai++] = ta - EPS; angles[ai++] = ta; angles[ai++] = ta + EPS;
    angles[ai++] = tb - EPS; angles[ai++] = tb; angles[ai++] = tb + EPS;
    minD[i] = segDist(ox, oy, ax[i], ay[i], bx[i], by[i]);
  }

  // Segmente nach Abstand sortiert in die Winkel-Eimer eintragen, die ihr
  // Bogen (vom Beobachter aus) überdeckt.
  for (let b = 0; b < BUCKETS; b++) _buckets[b].length = 0;
  const order = Array.from({ length: n }, (_, i) => i).sort((p, q) => minD[p] - minD[q]);
  for (const i of order) {
    const vax = ax[i] - ox, vay = ay[i] - oy, vbx = bx[i] - ox, vby = by[i] - oy;
    const cross = vax * vby - vay * vbx;
    const scale = Math.hypot(vax, vay) * Math.hypot(vbx, vby);
    // Beobachter (fast) auf der Segment-Geraden → Bogen numerisch unsicher:
    // in alle Eimer (selten, und weiterhin exakt per Treffertest geprüft).
    if (Math.abs(cross) <= 1e-9 * (scale + 1)) {
      for (let b = 0; b < BUCKETS; b++) _buckets[b].push(i);
      continue;
    }
    const ta = Math.atan2(vay, vax), tb = Math.atan2(vby, vbx);
    let start; let len;
    if (cross > 0) { start = ta; len = tb - ta; } else { start = tb; len = ta - tb; }
    while (len < 0) len += TWO_PI;
    while (len >= TWO_PI) len -= TWO_PI;
    if (len + 2 * ARC_PAD >= TWO_PI) { for (let b = 0; b < BUCKETS; b++) _buckets[b].push(i); continue; }
    const b0 = bucketOf(start - ARC_PAD);
    const b1 = bucketOf(start + len + ARC_PAD);
    const count = ((b1 - b0 + BUCKETS) % BUCKETS) + 1;
    for (let c = 0, b = b0; c < count; c++, b = (b + 1) % BUCKETS) _buckets[b].push(i);
  }

  const points = [];
  for (let r = 0; r < ai; r++) {
    const a = angles[r];
    const dx = Math.cos(a), dy = Math.sin(a);
    const list = _buckets[bucketOf(a)];
    let closestT = Infinity;
    for (let j = 0; j < list.length; j++) {
      const i = list[j];
      if (minD[i] > closestT + 1e-9) break; // alles Weitere liegt weiter weg
      // Ray (origin + t·dir, t≥0) vs segment.
      const sdx = bx[i] - ax[i], sdy = by[i] - ay[i];
      const denom = dx * sdy - dy * sdx;
      if (Math.abs(denom) < 1e-12) continue; // parallel
      const t2 = ((ax[i] - ox) * dy - (ay[i] - oy) * dx) / denom; // along segment [0,1]
      const t1 = (sdx * (oy - ay[i]) - sdy * (ox - ax[i])) / denom; // along ray (≥0)
      if (t1 < 0 || t2 < 0 || t2 > 1) continue;
      if (t1 < closestT) closestT = t1;
    }
    if (closestT < Infinity) points.push({ x: ox + dx * closestT, y: oy + dy * closestT, a });
  }

  points.sort((p, q) => p.a - q.a);
  return points.map((p) => ({ x: p.x, y: p.y }));
}

// Abstand Punkt → Strecke.
function segDist(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  let t = len2 > 0 ? ((px - x1) * dx + (py - y1) * dy) / len2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

// Feinheit eines Kreisbogens: Winkelschritt, bei dem die Sehne höchstens
// `maxErr` px vom echten Kreis abweicht.
function arcStep(r, maxErr) {
  if (r <= maxErr * 2) return Math.PI / 4;
  return Math.min(Math.PI / 8, 2 * Math.acos(1 - maxErr / r));
}

function circleFlat(cx, cy, r, step) {
  const nSeg = Math.max(8, Math.ceil(TWO_PI / step));
  const out = new Array(nSeg * 2);
  for (let i = 0; i < nSeg; i++) {
    const a = (i / nSeg) * TWO_PI;
    out[i * 2] = cx + Math.cos(a) * r; out[i * 2 + 1] = cy + Math.sin(a) * r;
  }
  return out;
}

/**
 * Schnittfläche „Kreis ∩ Sichtpolygon" als EIN flaches Polygon
 * ([x0,y0,x1,y1,…]) — ersetzt „Scheibe + Stencil-Maske" im Licht-Compositor
 * (keine Masken-Passes mehr, alle Lichter einer Union in EINER Graphics).
 *
 * `poly` muss sternförmig um `origin` sein (so liefert ihn visibilityPolygon:
 * nach Winkel um den Beobachter sortiert). Der Kreis (cx, cy, r) muss `origin`
 * enthalten; sonst null (Aufrufer fällt dann auf die Masken-Variante zurück).
 * Ein Polygon mit < 3 Punkten ergibt — wie die ungemaskte Scheibe früher — den
 * vollen Kreis.
 */
export function circleClipPolygon(poly, origin, cx, cy, r, maxErr = 0.35) {
  const out = clipCore(poly, origin, cx, cy, r, maxErr);
  if (!out || !poly || poly.length < 3 || !(r > 0)) return out;
  // Gegenprobe: die Fläche des Ergebnisses muss der exakt berechneten
  // Schnittfläche entsprechen. Weicht sie ab (ein Sonderfall, den das
  // Ereignis-Verfahren falsch auflöst), null zurückgeben — der Aufrufer
  // nimmt dann den bewährten Weg „Scheibe + Maske". So kann ein Rechenfehler
  // hier nie mehr ein Licht verschlucken.
  const want = circlePolyArea(poly, cx, cy, r);
  const got = out.length >= 6 ? flatArea(out) : 0;
  // Toleranz: die Bögen sind Sehnen-Polygone (≤ maxErr px vom Kreis).
  const tol = Math.max(4, want * 0.02) + maxErr * TWO_PI * r;
  return Math.abs(got - want) <= tol ? out : null;
}

// Fläche eines flachen Polygons [x0,y0,x1,y1,…] (Betrag).
function flatArea(f) {
  let a = 0;
  const n = f.length;
  for (let i = 0; i < n; i += 2) {
    const j = i + 2 === n ? 0 : i + 2;
    a += f[i] * f[j + 1] - f[j] * f[i + 1];
  }
  return Math.abs(a) / 2;
}

// Exakte Fläche „Kreis (cx, cy, r) ∩ einfaches Polygon": Summe der
// vorzeichenbehafteten Schnittflächen Kreis ∩ Dreieck(Mittelpunkt, p_i, p_i+1).
export function circlePolyArea(poly, cx, cy, r) {
  const r2 = r * r;
  let sum = 0;
  const m = poly.length;
  for (let i = 0; i < m; i++) {
    const p = poly[i], q = poly[i + 1 === m ? 0 : i + 1];
    sum += triCircleArea(p.x - cx, p.y - cy, q.x - cx, q.y - cy, r2);
  }
  return Math.abs(sum);
}

// Vorzeichenbehaftete Fläche Kreis(0, √r2) ∩ Dreieck(0, A, B).
function triCircleArea(ax, ay, bx, by, r2) {
  const da = ax * ax + ay * ay, db = bx * bx + by * by;
  if (da <= r2 && db <= r2) return (ax * by - ay * bx) / 2;
  const sector = (ux, uy, vx, vy) => (r2 * Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy)) / 2;
  const dx = bx - ax, dy = by - ay;
  const A = dx * dx + dy * dy;
  if (A < 1e-18) return 0;
  const B = ax * dx + ay * dy;
  const disc = B * B - A * (da - r2);
  if (disc <= 0) return sector(ax, ay, bx, by);
  const s = Math.sqrt(disc);
  const t1 = (-B - s) / A, t2 = (-B + s) / A;
  if (t2 <= 0 || t1 >= 1) return sector(ax, ay, bx, by);
  const u = t1 > 0 ? t1 : 0, v = t2 < 1 ? t2 : 1;
  const p1x = ax + dx * u, p1y = ay + dy * u;
  const p2x = ax + dx * v, p2y = ay + dy * v;
  return sector(ax, ay, p1x, p1y) + (p1x * p2y - p1y * p2x) / 2 + sector(p2x, p2y, bx, by);
}

function clipCore(poly, origin, cx, cy, r, maxErr) {
  if (!(r > 0)) return [];
  const r2 = r * r;
  const odx = origin.x - cx, ody = origin.y - cy;
  if (odx * odx + ody * ody >= r2 * 0.998) return null;
  const step = arcStep(r, maxErr);
  if (!poly || poly.length < 3) return circleFlat(cx, cy, r, step);
  const m = poly.length;
  // Berührungen sind KEINE Schnitte: eine Ecke genau auf dem Kreis gilt als
  // außen, und eine Kante, die den Kreis nur tangiert, schneidet nicht. Sonst
  // ergäbe die Berührung ein Ein-/Austritts-Paar am selben Punkt und der
  // Bogen dazwischen hätte die Länge 0 statt eines vollen Umlaufs — das Licht
  // verschwand. Auf dem Raster ist das häufig: Wände auf Gitterlinien liegen
  // oft genau im Lichtradius (z.B. Token-Licht = Radius + halbe Zelle).
  const rIn2 = r2 * (1 - 1e-9);
  const MIN_CHORD = 1e-3; // px — kürzere „Sehnen" sind Berührungen
  const inside = new Uint8Array(m);
  for (let i = 0; i < m; i++) {
    const dx = poly[i].x - cx, dy = poly[i].y - cy;
    inside[i] = dx * dx + dy * dy < rIn2 ? 1 : 0;
  }
  // Ereignisfolge entlang des Polygonrands: Ecken innerhalb des Kreises sowie
  // Ein-/Austrittspunkte. kind: 0 = Ecke, 1 = Eintritt, 2 = Austritt.
  const ex = [], ey = [], ek = [];
  let crossings = 0;
  for (let i = 0; i < m; i++) {
    const j = i + 1 === m ? 0 : i + 1;
    const p = poly[i], q = poly[j];
    if (inside[i]) { ex.push(p.x); ey.push(p.y); ek.push(0); }
    const ip = inside[i], iq = inside[j];
    if (ip && iq) continue; // Sehne zwischen zwei Innenpunkten bleibt innen (konvex)
    const dx = q.x - p.x, dy = q.y - p.y;
    const fx = p.x - cx, fy = p.y - cy;
    const A = dx * dx + dy * dy;
    if (A < 1e-18) continue;
    const B = 2 * (fx * dx + fy * dy);
    const C = fx * fx + fy * fy - r2;
    const disc = B * B - 4 * A * C;
    const sq = disc > 0 ? Math.sqrt(disc) : 0;
    const t1 = (-B - sq) / (2 * A), t2 = (-B + sq) / (2 * A);
    const at = (t) => { const tt = t < 0 ? 0 : t > 1 ? 1 : t; return [p.x + dx * tt, p.y + dy * tt]; };
    if (ip && !iq) { const [x, y] = at(t2); ex.push(x); ey.push(y); ek.push(2); crossings++; }
    else if (!ip && iq) { const [x, y] = at(t1); ex.push(x); ey.push(y); ek.push(1); crossings++; }
    else if (disc > 0 && t1 > 0 && t2 < 1 && (t2 - t1) * Math.sqrt(A) > MIN_CHORD) {
      const [x1, y1] = at(t1); ex.push(x1); ey.push(y1); ek.push(1);
      const [x2, y2] = at(t2); ex.push(x2); ey.push(y2); ek.push(2);
      crossings += 2;
    }
  }
  if (!crossings) {
    if (inside[0]) { const out = new Array(m * 2); for (let i = 0; i < m; i++) { out[i * 2] = poly[i].x; out[i * 2 + 1] = poly[i].y; } return out; }
    // Kein Schnitt, Ecken alle draußen: der Kreis liegt komplett im Polygon
    // (beide enthalten origin) → voller Kreis.
    return circleFlat(cx, cy, r, step);
  }
  const E = ek.length;
  let s0 = 0;
  while (ek[s0] !== 1) s0++;
  const out = [];
  let lastX = 0, lastY = 0, haveExit = false;
  const arc = (x0, y0, x1, y1) => {
    const a0 = Math.atan2(y0 - cy, x0 - cx);
    let d = Math.atan2(y1 - cy, x1 - cx) - a0;
    // Umlaufsinn = Sortierrichtung des Polygons (Winkel aufsteigend). Winzige
    // negative Werte sind Rundung (Ein- = Austrittspunkt), kein Vollkreis.
    if (d < 0) d = d > -1e-7 ? 0 : d + TWO_PI;
    const nSeg = Math.ceil(d / step);
    for (let k = 1; k < nSeg; k++) {
      const a = a0 + (d * k) / nSeg;
      out.push(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    }
  };
  for (let c = 0; c < E; c++) {
    const i = (s0 + c) % E;
    if (ek[i] === 1 && haveExit) { arc(lastX, lastY, ex[i], ey[i]); haveExit = false; }
    out.push(ex[i], ey[i]);
    if (ek[i] === 2) { lastX = ex[i]; lastY = ey[i]; haveExit = true; }
  }
  if (haveExit) arc(lastX, lastY, ex[s0], ey[s0]);
  return out;
}

// Move a sample point a few px off any wall it sits on (a wall sconce placed ON
// the wall), toward the side it's already on, so the shadow caster blocks that
// wall instead of leaking light/sight through it. No-op away from walls.
export function nudgeOffWalls(x, y, walls) {
  const NUDGE = 9;
  let nx = x; let ny = y;
  for (const w of walls) {
    const ax = w.a.x; const ay = w.a.y; const bx = w.b.x; const by = w.b.y;
    const dx = bx - ax; const dy = by - ay;
    const len2 = dx * dx + dy * dy || 1;
    let t = ((nx - ax) * dx + (ny - ay) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    const cxp = ax + t * dx; const cyp = ay + t * dy;
    const dist = Math.hypot(nx - cxp, ny - cyp);
    if (dist < NUDGE) {
      const px = -dy; const py = dx; const plen = Math.hypot(px, py) || 1;
      const ux = px / plen; const uy = py / plen;
      const side = (nx - cxp) * ux + (ny - cyp) * uy; // signed dist along the normal
      const sgn = side >= 0 ? 1 : -1;
      nx += ux * sgn * (NUDGE - dist + 0.5);
      ny += uy * sgn * (NUDGE - dist + 0.5);
    }
  }
  return { x: nx, y: ny };
}

// Is a point inside a polygon (ray-cast even-odd)?
export function pointInPolygon(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, yi = poly[i].y, xj = poly[j].x, yj = poly[j].y;
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export const pointInAnyPolygon = (x, y, polys) => polys.some((p) => pointInPolygon(x, y, p));

// Do segments p1p2 and p3p4 intersect? Used for movement collision.
export function segmentsIntersect(p1, p2, p3, p4) {
  const d = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const d1 = d(p3, p4, p1), d2 = d(p3, p4, p2), d3 = d(p1, p2, p3), d4 = d(p1, p2, p4);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  return false;
}
