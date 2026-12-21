// Dynamic lighting compositor.
//
// Everything is composited into ONE map-sized RenderTexture per reconcile and
// shown as a single sprite (so panning/zooming moves one sprite — no per-light
// stencil masks every frame → fixes the "light lags when panning" stutter).
//
// To make overlapping lights merge into ONE area with ONE outline (instead of
// visible crossing circles) we build the light reach as a FLAT UNION:
//   • covBright / covDim — each light's reach (clipped to its line-of-sight
//     polygon) drawn as OPAQUE white into its own texture. Overlaps stay white,
//     so the union is flat (no additive build-up, no internal arcs).
//   • the main texture is filled with the baseline/region darkness, then the
//     two coverage textures ERASE it at flat strengths (dim = partial, bright =
//     full) and add a flat warm tint. The edge of each flat union reads as a
//     single clean contour around all bright / all dim area.
//
// Sources are role-agnostic {id, x, y, brightFt, dimFt, color, enabled?}.
//
// Performance: jede Licht-Reichweite ist EIN vorab geclipptes Polygon
// (Kreis ∩ Sichtpolygon, circleClipPolygon) statt „Scheibe + Stencil-Maske".
// Alle Lichter einer Union landen in EINER Graphics — keine Masken-Passes,
// kein Earcut pro Maske, und die Polygone sind pro Licht gecacht (nur Lichter,
// deren Reichweite eine geänderte Wand berührt, rechnen neu).
import { Container, Graphics, Sprite, Texture, RenderTexture, BlurFilter } from 'pixi.js';
import { feetToPx } from '../../lib/geometry';
import { visibilityPolygon, nudgeOffWalls, circleClipPolygon } from '../../lib/visibility';
import { distPointToSeg, sameSideOfSeg } from '../../lib/wallGeometry';
import { FULL_WALL_FT } from '../../lib/constants';

const BASELINE_ALPHA = { bright: 0, dim: 0.5, dark: 0.9 };
const DARKNESS_ALPHA = 0.9;   // a placed darkness region
const WARM = 0xffd9a0;        // flat warm tint colour for lit area (modern)
// Deckkraft der OPTIONALEN Dunkelsicht-Tönung (VTT-Einstellung). Ohne Tönung
// erscheint die Fläche nach den Regeln nur in Graustufen (Renderer entsättigt).
const DV_TINT_ALPHA = 0.3;
// Längste Kante (Texel) des Ruhe-RT-Satzes. Bis 4096-px-Karten (Import-
// Standard) bleibt es exakt 1:1; ältere 8192er-Karten komponieren mit halber
// Dichte — sonst bräuchte allein der RT-Satz mehrere GB Grafikspeicher.
const MAX_RT_EDGE = 4096;
// Wie viele geänderte Wände ein gezieltes Invalidieren lohnen; darüber (Map-/
// Ebenenwechsel, Snapshot) wird der Polygon-Cache komplett geleert.
const MAX_TARGETED_WALL_CHANGES = 64;

// '#rrggbb' (VTT-Einstellung) oder Zahl → Pixi-Tint-Zahl; sonst null (= keine
// Tönung, Standard).
function tintNum(v) {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string') { const m = /^#?([0-9a-f]{6})$/i.exec(v.trim()); if (m) return parseInt(m[1], 16); }
  return null;
}

export class LightLayer {
  constructor() {
    this.container = new Container();
    this.container.eventMode = 'none';
    this.sprite = new Sprite(Texture.EMPTY);
    this.container.addChild(this.sprite);
    // Maske der Fläche, die NUR dank Dunkelsicht sichtbar ist (Dunkelheit in
    // Reichweite, unbeleuchtet). Der Renderer hängt sie unter eine entsättigte
    // Kopie der Karte: dort sieht man nach den Regeln nur Graustufen.
    // dvActive sagt, ob die Maske gerade etwas enthält.
    this.dvMaskSprite = new Sprite(Texture.EMPTY);
    this.dvMaskSprite.eventMode = 'none';
    this.dvActive = false;
    this._rts = null;     // Voll-Auflösung (Ruhezustand — verlustfrei)
    this._rtKey = null;
    this._rtsLow = null;  // Interaktions-Auflösung (nur WÄHREND Bewegung sichtbar)
    this._rtLowKey = null;
    this._finalTimer = 0; // geplanter Voll-Auflösungs-Compose nach der Bewegung
    this._zoom = 1;      // aktuelle Viewport-Skalierung (für zoom-stabilen Blur)
    this._blurBase = 0;  // konfigurierter Blur in WELT-Pixeln
    // Per-Licht-Sichtbarkeitspolygon-Cache: beim Bewegen EINES leuchtenden
    // Tokens müssen nicht alle anderen Lichter ihre (teuren) Polygone neu
    // rechnen — nur das bewegte misst neu. Invalidiert über wallsRev.
    this._polyCache = new Map();
    this._polyCacheRev = null;
  }

  // RT-Satz (voll oder low-res) lazy anlegen/beschaffen. Jeder Satz trägt
  // seine eigenen Coverage-Signaturen (__covSig/__shadowSig), damit der
  // Wechsel lo↔hi die jeweils richtigen Texturen neu aufbaut.
  _getRtSet(w, h, res, low) {
    const slot = low ? '_rtsLow' : '_rts';
    const keySlot = low ? '_rtLowKey' : '_rtKey';
    const key = `${w}x${h}@${res.toFixed(2)}`;
    if (this[keySlot] !== key) {
      if (this[slot]) for (const rt of Object.values(this[slot])) rt?.destroy?.(true);
      const mk = () => RenderTexture.create({ width: w, height: h, resolution: res });
      this[slot] = {
        main: mk(), covB: mk(), covD: mk(), covShadow: mk(),
        covCB: mk(), covCD: mk(), covDV: mk(), covDVD: mk(), dark: mk(),
        __covSig: null, __shadowSig: null,
      };
      this[keySlot] = key;
    }
    return this[slot];
  }

  // Arbeitskopien der Unionstexturen für BEWEGTE Quellen — lazy und nur für
  // die Fenstergröße, die sie braucht (praktisch der Low-Res-Interaktionssatz;
  // Final-/Ruhe-Composes haben nie bewegte Quellen). Bewegte Lichter werden
  // pro Compose OPAK in diese Kopien eingeblendet: die Flat-Union-Eigenschaft
  // bleibt erhalten und alle Downstream-Stempel rechnen mit exakt derselben
  // Mathematik wie im Stand — keine Doppel-Erases/-Farben beim Bewegen mehr.
  _getWorkRts(w, h, res) {
    const key = `${w}x${h}@${res.toFixed(2)}`;
    if (this._workKey !== key) {
      if (this._work) for (const rt of Object.values(this._work)) rt?.destroy?.(true);
      const mk = () => RenderTexture.create({ width: w, height: h, resolution: res });
      this._work = { covBW: mk(), covDW: mk(), covCBW: mk(), covCDW: mk() };
      this._workKey = key;
    }
    return this._work;
  }

  // Pixi-BlurFilter arbeitet in SCREEN-Pixeln: beim Rauszoomen frisst ein
  // fixer Blur ganze Schatten-/Dunkelflächen auf (sie wirken kleiner als sie
  // sind). Wir skalieren die Stärke mit dem Zoom, damit der Blur in
  // Welt-Einheiten konstant bleibt. Der Renderer ruft setZoom bei jedem
  // Zoom-Schritt + Reconcile auf.
  setZoom(z) {
    if (!(z > 0) || z === this._zoom) return;
    this._zoom = z;
    this._applyBlur();
  }

  _applyBlur() {
    // Nur beim RAUSzoomen herunterskalieren (fixer Screen-Blur frisst dort
    // Dunkelflächen); beim Reinzoomen bleibt die Stärke wie früher konstant.
    const eff = this._blurBase * Math.min(1, this._zoom);
    if (eff > 0.05) {
      if (!this._blur) this._blur = new BlurFilter({ strength: eff });
      else this._blur.strength = eff;
      if (!this.sprite.filters?.length) this.sprite.filters = [this._blur];
    } else if (this.sprite.filters?.length) {
      this.sprite.filters = [];
    }
  }

  // Sichtbarkeits-Polygone EINER Quelle (dim + bright getrennt geclippt).
  // Height-aware shadows: a wall only blocks this light if it's at least as
  // tall as the light's height (full-height walls = heightFt 0/null always
  // block). A light raised above a low wall shines over it.
  // A light placed ON a wall sits exactly on the blocking segment, so the
  // shadow caster can't tell which side it's on → light leaks through. Nudge
  // the sample point a few px off any wall it's touching (toward the side it's
  // already on) so the wall blocks properly.
  // Dim reach is clipped to `walls`; bright reach to `brightWalls` (which
  // adds milky/frosted windows). So a milky window passes DIM light but stops
  // the BRIGHT band — light beyond it is dimmed by one step.
  _srcPolys(s, walls, brightWalls, bounds, rangePx = 0) {
    const lh = s.heightFt || 0;
    // Reichweiten-Culling: das Polygon maskiert nur eine Scheibe mit Radius
    // rangePx — Wände außerhalb der Reichweite können den beleuchteten Bereich
    // nicht beeinflussen und fliegen VOR dem O(n²)-Winkel-Sweep raus; die
    // Rand-Segmente schrumpfen auf die Licht-Box (unabhängig vom Compose-
    // Fenster, damit gecachte Polygone für jedes Fenster gültig bleiben).
    // Auf wandreichen Maps (UVTT-Import) macht das aus hunderten Segmenten
    // eine Handvoll — der Sweep pro Frame wird von ~10-50ms zu <1ms.
    const R = rangePx + 12; // kleiner Rand: Nudge-Versatz + tangentiale Scheibenkante
    const b = rangePx > 0
      ? { minX: s.x - R, minY: s.y - R, maxX: s.x + R, maxY: s.y + R }
      : bounds;
    const inReach = rangePx > 0 ? (wl) => distPointToSeg(s, wl.a, wl.b) <= R : () => true;
    // „Von außen einsehbar" (Schatten nur dahinter): wie bei der Sicht fällt
    // die nahe Wand eines solchen Loops weg, wenn das Licht außerhalb steht —
    // es scheint hinein, Schatten wirft nur die Wand auf der anderen Seite.
    // Steht das Licht im Loop (gleiche Seite wie dessen Mitte, oder Token mit
    // „inside"), begrenzt der Loop es normal.
    const stc = this._stCentroids;
    const oneSided = (wl) => !!(stc && wl.seeThrough && s.inside !== true && stc.has(wl.id)
      && !sameSideOfSeg(s, stc.get(wl.id), wl.a, wl.b));
    const blocks = (wl) => inReach(wl) && !(wl.heightFt > 0 && lh >= wl.heightFt) && !oneSided(wl);
    // Tageslicht durch eine Öffnung (s.gate = Fenster/Tür-Strecke): die
    // Öffnung selbst sperrt nach außen — das Licht fällt nur in den Raum,
    // statt draußen wie eine Lampe zu leuchten.
    const withGate = (arr) => (s.gate ? arr.concat(s.gate) : arr);
    const lightWallsForSrc = withGate(walls.filter(blocks));
    const origin = nudgeOffWalls(s.x, s.y, lightWallsForSrc);
    const poly = visibilityPolygon(origin, lightWallsForSrc, b);
    const brightPoly = brightWalls === walls
      ? poly
      : visibilityPolygon(origin, withGate(brightWalls.filter(blocks)), b);
    return { poly, brightPoly, origin };
  }

  // Vollständige Geometrie EINER Quelle: Sichtpolygone + die fertig auf
  // hell/dämmrig geclippten Reichweiten-Polygone. Gecacht pro Licht, Position,
  // Höhe und BEIDEN Radien (wallsRev-gültig, gezielt invalidiert).
  _lightGeom(s, walls, brightWalls, bounds, dimPx, brightPx, useCache) {
    const key = `${s.id}|${Math.round(s.x)}|${Math.round(s.y)}|${s.heightFt || 0}|${Math.round(dimPx)}|${Math.round(brightPx)}|${s.inside ? 1 : 0}`;
    if (useCache) {
      const hit = this._polyCache.get(key);
      if (hit) { this._polyCache.delete(key); this._polyCache.set(key, hit); return hit; } // LRU
    }
    const rangePx = Math.max(dimPx, brightPx);
    const { poly, brightPoly, origin } = this._srcPolys(s, walls, brightWalls, bounds, rangePx);
    const e = {
      x: s.x, y: s.y, R: rangePx + 12, poly, brightPoly, origin,
      dimFlat: dimPx > 0 ? circleClipPolygon(poly, origin, s.x, s.y, dimPx) : null,
      brightFlat: brightPx > 0 ? circleClipPolygon(brightPoly, origin, s.x, s.y, brightPx) : null,
    };
    if (useCache) {
      this._polyCache.set(key, e);
      if (this._polyCache.size > 256) this._polyCache.delete(this._polyCache.keys().next().value);
    }
    return e;
  }

  // Wände haben sich geändert (wallsRev neu): nur die gecachten Lichter
  // verwerfen, deren Reichweite eine hinzugekommene/entfernte/geänderte Wand
  // berührt. Store-Objekte werden bei jeder Änderung ersetzt → Identitäts-Diff.
  // Vorher löste JEDE Wand (z.B. jeder Klick beim Wände-Zeichnen) einen
  // Neuaufbau ALLER Lichtpolygone der Karte aus.
  _invalidateForWalls(walls, brightWalls) {
    const cur = new Set(walls);
    for (const w of brightWalls) cur.add(w);
    const prev = this._prevWallSet;
    this._prevWallSet = cur;
    if (!prev) { this._polyCache.clear(); return; }
    const changed = [];
    for (const w of cur) if (!prev.has(w)) changed.push(w);
    for (const w of prev) if (!cur.has(w)) changed.push(w);
    if (!changed.length) return; // z.B. nur Map-Einstellungen geändert
    if (changed.length > MAX_TARGETED_WALL_CHANGES) { this._polyCache.clear(); return; }
    for (const [key, e] of this._polyCache) {
      const c = { x: e.x, y: e.y };
      if (changed.some((w) => distPointToSeg(c, w.a, w.b) <= e.R + 2)) this._polyCache.delete(key);
    }
  }

  // opts: { renderer, sources, grid, walls, bounds, style, baseline, darkness, contrast, blur }
  update(opts) {
    const { renderer, sources = [], grid, walls = [], brightWalls = walls, shadowWalls = walls, bounds, style = 'modern', baseline = 'bright', darkness = [], darkPolys = [], worldShadow = null, darkvision = [], contrast = 0.5, blur = 0, rev = null, wallsRev = null } = opts || {};
    if (!renderer || !grid || !bounds) { this.sprite.visible = false; this.dvActive = false; return; }

    // Einseitige Loops („Von außen einsehbar"): Mitte je Loop-Wand. Ändert
    // sich die Menge, verwerfen wir den Polygon-Cache komplett — kommt nur bei
    // Wand-Änderungen an solchen Loops vor.
    const stc = opts.stCentroids || null;
    if (stc !== this._stCentroids) {
      let stSig = '';
      if (stc) for (const [id, c] of stc) stSig += `${id}:${Math.round(c.x)},${Math.round(c.y)};`;
      if (stSig !== (this._stSig || '')) this._polyCache.clear();
      this._stSig = stSig;
      this._stCentroids = stc;
    }

    // Blur softens the whole composited lighting (safe: post-process on the
    // display sprite, not on a mask). Stärke zoom-skaliert (siehe setZoom).
    this._blurBase = blur;
    this._applyBlur();

    const w = Math.max(1, Math.round(bounds.maxX - bounds.minX));
    const h = Math.max(1, Math.round(bounds.maxY - bounds.minY));
    const ox = bounds.minX;
    const oy = bounds.minY;
    // Contrast (0..1) scales how dark the UNLIT areas are too, not just the
    // dim-band erase: higher contrast → darker baseline & darkness regions →
    // stronger separation between lit and unlit ("Kontrast zwischen allem").
    // Capped below 1 so even max-contrast darkness stays faintly readable.
    const c = Math.min(1, Math.max(0, contrast));
    const darkScale = Math.min(0.97 / 0.9, 0.55 + c * 0.55); // factor on the alphas
    const baseA = Math.min(0.97, (BASELINE_ALPHA[baseline] ?? 0) * darkScale);
    // Painted darkness regions stay a touch translucent (≤0.82) so the DM/players
    // can still make out what's underneath instead of a pure-black blob.
    const darkA = Math.min(0.82, DARKNESS_ALPHA * darkScale);
    // Directional "world shadow" (sun): light-blocking walls cast a shadow in a
    // map-wide direction. Strength 0 = off. Placed lights still cast their own
    // radial shadows (handled per-source above) and can erase this one.
    const wantDV = !!(darkvision && darkvision.length > 0);
    // Baseline light LEVEL (dark 0 < dim 1 < bright 2). A light only shows where
    // it RAISES the level above the baseline: on a bright map bright light is
    // invisible (no difference), on a dim map the dim band is invisible — only
    // the bright core shows. Drives both the erase and the colour-tint gating.
    const BL = baseline === 'bright' ? 2 : baseline === 'dim' ? 1 : 0;
    // Directional "world shadow" (sun): light-blocking walls cast a shadow that
    // is exactly ONE light step below the ambient (bright map → dim shadows,
    // dim map → dark shadows; dark map → nothing left to darken). `strength > 0`
    // is just the on/off gate; the depth is derived, not user-tuned. Placed
    // lights still cast their own radial shadows and light this one up.
    const wantShadow = !!(worldShadow && worldShadow.strength > 0 && shadowWalls.length > 0 && BL > 0);
    const shadowTargetA = Math.min(0.97, (BL === 2 ? BASELINE_ALPHA.dim : BASELINE_ALPHA.dark) * darkScale);
    // Alphas stack (1-(1-a)(1-b)) — solve for the extra alpha that lands the
    // shadowed area exactly on the next-darker level over the baseline overlay.
    const shadowA = wantShadow ? Math.max(0, (shadowTargetA - baseA) / (1 - baseA || 1)) : 0;
    // Enclosed-room interiors painted at the dark level (roofed loops always
    // dark, regardless of the outdoor baseline) — also counts as "dark present".
    const hasDark = baseA > 0 || (darkness && darkness.length > 0) || (darkPolys && darkPolys.length > 0) || wantShadow;

    const valid = sources.filter((s) => s && s.enabled !== false
      && Math.max(feetToPx(s.dimFt || 0, grid.size), feetToPx(s.brightFt || 0, grid.size)) > 0);

    if (!hasDark && valid.length === 0) {
      const dvWas = this.dvActive;
      this.dvActive = false;
      if (this.sprite.visible || dvWas) { this.sprite.visible = false; this.onComposed?.(); }
      this._sig = null;
      return;
    }
    this.sprite.visible = true;

    // Bewegte Quellen (Drag/Glide leuchtender Tokens): NICHT in die gecachten
    // Coverage-Unionen — ihr Beitrag wird pro Compose direkt in Dunkel- und
    // Szenen-Pass gestempelt (nur EIN frisches LOS-Polygon pro Frame). Die
    // statischen Unionen bleiben so über die ganze Bewegung cache-gültig;
    // vorher wurden ALLE Lichter jeden Frame neu gebaut (4 RT-Passes mit
    // Stencil-Maske pro Licht) — genau das ließ das Licht dem Token nachhängen.
    // Der Final-Pass (__final) nimmt die Quellen wieder in die Unionen auf.
    const movingIds = (!opts.__final && opts.liveMovingIds && opts.liveMovingIds.size) ? opts.liveMovingIds : null;
    const movingRev = opts.movingRev || '';
    const covSrc = movingIds ? valid.filter((s) => !movingIds.has(s.id)) : valid;
    const movingSrc = movingIds ? valid.filter((s) => movingIds.has(s.id)) : [];

    // Skip the expensive 3-RenderTexture recomposition when nothing
    // lighting-relevant changed (e.g. a peer dragging a non-luminous token, or
    // a pure-UI reconcile). Cheap signature over the actual inputs.
    // `baseSig` covers everything CPU-expensive (per-light visibility polygons +
    // coverage textures). Darkvision is split out (`dvSig`) because it follows a
    // moving token — recomputing the whole light field every WASD step caused the
    // reconcile to lag and the token to stutter back-and-forth. When only
    // darkvision changes we reuse the cached coverage and just recomposite.
    // With a caller-provided `rev` (store version counters für Wände/Lichter/
    // Maps + explizite Positionen ruhender leuchtender Tokens) the gate is one
    // string compare; the per-wall/per-light hashing below is only the
    // standalone fallback for callers without version tracking.
    // Ohne Split (Final/ruhender Tisch) gehören die bewegten Positionen mit in
    // die Coverage-Signatur, damit der Endstand wirklich neu komponiert wird.
    // Das Compose-Fenster (Größe UND Offset) steckt mit in der Signatur —
    // Reconcile- und Live-Pfad komponieren während einer Bewegung über
    // DASSELBE Fenster und teilen sich so RT-Satz + Coverage-Cache.
    const winSig = `${w}x${h}@${Math.round(ox)},${Math.round(oy)}`;
    const baseSig = rev != null ? `${winSig}|${baseline}|${style}|${contrast}|${rev}${movingIds ? '' : `|mv:${movingRev}`}` : JSON.stringify([
      winSig, baseline, style, contrast,
      valid.map((s) => [s.id, Math.round(s.x), Math.round(s.y), s.brightFt, s.dimFt, s.color, s.heightFt || 0]),
      walls.map((wl) => [wl.a.x, wl.a.y, wl.b.x, wl.b.y, wl.kind, wl.open, wl.heightFt || 0]),
      brightWalls.map((wl) => [wl.a.x, wl.a.y, wl.b.x, wl.b.y, wl.kind, wl.open, wl.heightFt || 0]),
      darkness.map((d) => [d.x, d.y, d.r, d.w, d.h]),
      darkPolys.map((p) => p.length),
      wantShadow ? [Math.round(worldShadow.dir ?? 135), Math.round(shadowA * 100), Math.round(worldShadow.lenPx || 0)] : 0,
    ]);
    // Dunkelsicht-Färbung (clientseitige Einstellung) — Teil der Signatur,
    // damit ein Farbwechsel in den VTT-Einstellungen sofort neu komponiert.
    const dvTint = tintNum(opts.dvTint);
    const dvSig = JSON.stringify(darkvision.map((d) => [Math.round(d.x), Math.round(d.y), Math.round(d.radiusPx)])) + `|t:${dvTint}`;
    // Zwei Qualitätsstufen — Snappiness OHNE Qualitätsverlust: Folge-Composes
    // innerhalb von 200ms (Token-Drag/WASD mit Licht) rendern SOFORT in einen
    // Low-Res-Satz (in Bewegung nicht unterscheidbar, 4-16× weniger GPU-Fill,
    // keine übersprungenen Frames → das Licht klebt am Token). Sobald Ruhe
    // ist, läuft ein nachgeplanter Final-Compose in voller Auflösung.
    // Interaktions-Auflösung: immer höchstens die Hälfte der vollen — auch
    // kleine Maps profitieren, sonst liefe ein lokaler Drag (Compose pro
    // Mousemove!) komplett ungebremst in voller Auflösung.
    // Interaktions-Auflösung mit FESTEM Pixel-Budget statt map-proportional:
    // die Compose-Kosten hängen an der RT-FLÄCHE, nicht an der Map-Größe. Ein
    // 8192px-Map-Compose füllt so nur ~1400px längste Kante statt ~2900px
    // (≈4× weniger GPU-Fill). EIN Budget für alle Low-Frames, damit der
    // Low-RT-Satz zwischen Live/Recent nicht neu alloziert wird.
    const nowTs = performance.now();
    // Höheres Live-Pixel-Budget: der Live-Frame komponiert nur den SICHTBAREN
    // Ausschnitt (visibleMapBounds), die Kosten hängen also an der Bildschirm-
    // statt an der Map-Größe. Darum darf die Interaktions-Auflösung deutlich
    // schärfer sein (0.72 statt 0.5) → das mitwandernde Licht sieht beim Bewegen
    // sichtbar besser aus, ohne dass große Maps teurer werden.
    const resLow = Math.max(0.2, Math.min(0.72, 1800 / Math.max(w, h)));
    // __live = Aufruf aus dem Licht-only-Drag/Glide-Pfad: IMMER low-res
    // (auch der erste Frame — kein Voll-Auflösungs-Hitch beim Drag-Start).
    const wantLow = !opts.__final && (opts.__live || nowTs - (this._lastCompose || 0) < 110);
    const sig = `${baseSig}|${movingIds ? `mv:${movingRev}` : ''}|${dvSig}|${wantLow ? 'lo' : 'hi'}`;
    if (sig === this._sig) return;
    clearTimeout(this._finalTimer);
    if (wantLow) {
      // Final-Pass in voller Auflösung UND über die GANZE Map (fullBounds) —
      // der Live-Frame kann auf den sichtbaren Ausschnitt begrenzt sein.
      // Kürzeres Settle (110ms) → volle Auflösung + Darkvision schnappen nach
      // dem Anhalten spürbar schneller zurück (weniger „Low-Res dann Pop").
      this._finalTimer = setTimeout(() => {
        try { this.update({ ...opts, bounds: opts.fullBounds || opts.bounds, __final: true, __live: false }); } catch { /* Renderer evtl. schon weg */ }
      }, 110);
      // ~60fps-Deckel für Interaktions-Composes; Zwischenstände dürfen
      // ausfallen, der Final-Pass oben fängt den Endstand garantiert.
      if (nowTs - (this._lastCompose || 0) < 15) return;
    }
    this._sig = sig;

    // Live-Frame (Drag/Glide): die Coverage-Unionen bleiben komplett gecacht
    // (bewegte Quellen sind ausgeklammert und werden unten direkt gestempelt);
    // Darkvision folgt der Live-Position über die persistenten DV-Knoten.
    const resHi = Math.min(1, MAX_RT_EDGE / Math.max(w, h));
    const rts = this._getRtSet(w, h, wantLow ? Math.min(resLow, resHi) : resHi, wantLow);
    if (this.sprite.texture !== rts.main) this.sprite.texture = rts.main;
    this.sprite.position.set(ox, oy);
    if (this.dvMaskSprite.texture !== rts.covDVD) this.dvMaskSprite.texture = rts.covDVD;
    this.dvMaskSprite.position.set(ox, oy);
    const { main, covB, covD, covShadow, covCB, covCD, covDV, covDVD } = rts;

    // Only the CPU-heavy coverage (visibility polys + light/shadow RTs) is gated
    // on the set's own __covSig; when just darkvision moved we keep the cached
    // coverage and skip straight to the cheap recomposite below.
    const coverageChanged = baseSig !== rts.__covSig;
    if (coverageChanged) {
    rts.__covSig = baseSig;

    // Polygon-Cache nur solange die Wände unverändert sind (wallsRev
    // deckt Wände + Map + Level ab). Ohne wallsRev: kein Caching. Bei einer
    // Wand-Änderung fliegen nur die betroffenen Lichter raus.
    if (wallsRev == null) {
      this._polyCache.clear();
      this._polyCacheRev = null;
      this._prevWallSet = null;
    } else if (this._polyCacheRev !== wallsRev) {
      this._invalidateForWalls(walls, brightWalls);
      this._polyCacheRev = wallsRev;
    }

    // ── 1. Flat-union coverage textures (opaque white reach per light) ──
    // White unions (covB/covD) drive the darkness erase; coloured unions
    // (covCB/covCD) carry the per-light glow colour. Colours are drawn OPAQUE so
    // overlapping lights merge (last-wins) instead of additively stacking — then
    // each union is stamped ONCE, so overlaps don't show brighter lens/rims.
    const ub = new UnionBuilder(ox, oy);
    const ud = new UnionBuilder(ox, oy);
    const ucb = new UnionBuilder(ox, oy);
    const ucd = new UnionBuilder(ox, oy);
    for (const s of covSrc) {
      const dimPx = feetToPx(s.dimFt || 0, grid.size);
      const brightPx = feetToPx(s.brightFt || 0, grid.size);
      // Geometrie gecacht pro Licht+Position+Radien (wallsRev-gültig): nur
      // das BEWEGTE bzw. von einer Wand-Änderung betroffene Licht rechnet neu.
      const pc = this._lightGeom(s, walls, brightWalls, bounds, dimPx, brightPx, wallsRev != null);
      const col = s.color || WARM;
      if (brightPx > 0) ub.reach(pc.brightFlat, s, brightPx, pc.brightPoly);
      if (dimPx > 0) ud.reach(pc.dimFlat, s, dimPx, pc.poly);
      // Colour unions — AUCH im Live-Frame (jeden Frame frisch aufgebaut, daher
      // keine Streifen mehr): so bleibt der warme Fackel-Schein beim Bewegen
      // erhalten statt bläulich/neutral zu wirken. Auf hellen Baselines nur
      // Custom-Farb-Lichter (sonst Warmton-Flächen über Erkundetem).
      const custom = !!s.color;
      if (brightPx > 0 && (BL < 2 || custom)) ucb.reach(pc.brightFlat, s, brightPx, pc.brightPoly, col);
      if (dimPx > 0 && (BL < 1 || custom)) ucd.reach(pc.dimFlat, s, dimPx, pc.poly, col);
    }
    ub.renderTo(renderer, covB);
    ud.renderTo(renderer, covD);
    ucb.renderTo(renderer, covCB);
    ucd.renderTo(renderer, covCD);

    // World-shadow coverage: each light-blocking wall sweeps a shadow quad in the
    // sun-away direction (a wall parallel to the sun naturally casts a sliver).
    // Hängt NUR an Wänden + Sonnenrichtung — nicht bei jedem Licht-/Token-
    // Move neu rendern (eigene Signatur statt coverageChanged).
    // Schattenlänge: lenPx > 0 = so weit (px) für eine volle Wand (FULL_WALL_FT),
    // Wände mit eigener Höhe anteilig; 0 = alle bis zum Kartenrand.
    const shadowLen = worldShadow && worldShadow.lenPx > 0 ? worldShadow.lenPx : 0;
    // Räume („Räume dunkel") stehen mit in der Signatur: unter ihrem Dach
    // fällt kein Sonnenschatten (siehe unten); der Schalter ändert keine Wand.
    const shadowSig = wantShadow ? `${wallsRev ?? 'x'}|${Math.round(worldShadow.dir ?? 135)}|${Math.round(shadowLen)}|r${darkPolys.length}|${winSig}` : 'off';
    if (wantShadow && shadowSig !== rts.__shadowSig) {
      const ang = ((worldShadow.dir ?? 135) * Math.PI) / 180;
      const dx = Math.cos(ang); const dy = Math.sin(ang);
      const L = shadowLen > 0 ? shadowLen : Math.hypot(w, h) * 1.5;
      const sc = new Container();
      // Only SIGHT-blocking walls cast the sun shadow (a see-through fence or
      // movement-only barrier does not darken the world behind it).
      // „Von außen einsehbar": eine Loop-Wand, deren Schatten IN den Loop
      // fiele, wirft keinen — der Schatten fällt nur dahinter (nach außen).
      const shStc = opts.shadowStCentroids || null;
      for (const wl of shadowWalls) {
        if (shStc && wl.seeThrough && shStc.has(wl.id)) {
          const probe = { x: (wl.a.x + wl.b.x) / 2 + dx, y: (wl.a.y + wl.b.y) / 2 + dy };
          if (sameSideOfSeg(probe, shStc.get(wl.id), wl.a, wl.b)) continue;
        }
        const ax = wl.a.x - ox; const ay = wl.a.y - oy; const bx = wl.b.x - ox; const by = wl.b.y - oy;
        const Lw = shadowLen > 0 && wl.heightFt > 0 ? (L * wl.heightFt) / FULL_WALL_FT : L;
        sc.addChild(new Graphics().poly([ax, ay, bx, by, bx + dx * Lw, by + dy * Lw, ax + dx * Lw, ay + dy * Lw]).fill(0xffffff));
      }
      // Überdachte Räume sind ohnehin dunkel — dort kein Sonnenschatten, sonst
      // zeichnen die Wände innen dunkle Streifen (bei begrenzter Länge sichtbar).
      for (const poly of darkPolys) {
        if (!poly || poly.length < 3) continue;
        const er = new Graphics().poly(poly.flatMap((p) => [p.x - ox, p.y - oy])).fill(0xffffff);
        er.blendMode = 'erase';
        sc.addChild(er);
      }
      renderer.render({ container: sc, target: covShadow, clear: true });
      sc.destroy({ children: true });
      rts.__shadowSig = shadowSig;
    }
    } // end coverageChanged

    // Geometrie der bewegten Quellen — jede Compose-Runde frisch (Position und
    // Schattenpolygon vom aktuellen Frame). Kreuzt der Schein kurzzeitig eine
    // statische Lichtfläche, hellt die Überlappung minimal doppelt auf — der
    // Final-Pass nach der Bewegung komponiert wieder exakt über die Unionen.
    const movingGeom = movingSrc.map((s) => {
      const dimPx = feetToPx(s.dimFt || 0, grid.size);
      const brightPx = feetToPx(s.brightFt || 0, grid.size);
      return { s, dimPx, brightPx, g: this._lightGeom(s, walls, brightWalls, bounds, dimPx, brightPx, false) };
    });

    // Effektive Unionstexturen: mit bewegten Quellen = Arbeitskopien, in die
    // die bewegten Reaches OPAK eingeblendet werden (Union bleibt flach —
    // Überlappungen mit statischem Licht addieren sich NICHT auf; das war die
    // „wird beim Bewegen heller"-Aufhellung der früheren Direkt-Stempel).
    let eB = covB; let eD = covD; let eCB = covCB; let eCD = covCD;
    if (movingGeom.length) {
      const work = this._getWorkRts(w, h, wantLow ? Math.min(resLow, resHi) : resHi);
      const blend = (baseTex, target, add) => {
        const u = new UnionBuilder(ox, oy);
        u.node(stamp(baseTex, 'normal', 1));
        for (const m of movingGeom) add(u, m);
        u.renderTo(renderer, target);
      };
      blend(covB, work.covBW, (u, m) => { if (m.brightPx > 0) u.reach(m.g.brightFlat, m.s, m.brightPx, m.g.brightPoly); });
      blend(covD, work.covDW, (u, m) => { if (m.dimPx > 0) u.reach(m.g.dimFlat, m.s, m.dimPx, m.g.poly); });
      // Farb-Unionen mit denselben Gates wie im Coverage-Aufbau.
      blend(covCB, work.covCBW, (u, m) => { if (m.brightPx > 0 && (BL < 2 || m.s.color)) u.reach(m.g.brightFlat, m.s, m.brightPx, m.g.brightPoly, m.s.color || WARM); });
      blend(covCD, work.covCDW, (u, m) => { if (m.dimPx > 0 && (BL < 1 || m.s.color)) u.reach(m.g.dimFlat, m.s, m.dimPx, m.g.poly, m.s.color || WARM); });
      eB = work.covBW; eD = work.covDW; eCB = work.covCBW; eCD = work.covCDW;
    }

    // Darkvision coverage: union of each viewer-token's reach disc, clipped to
    // its line of sight (so it can't see through walls). Läuft auch im
    // Live-Frame (Aufhellung + Wäsche verschwinden beim Bewegen nicht mehr):
    // die Scheibe folgt der Live-Position, das LOS-Polygon bleibt bis zum
    // nächsten Reconcile stehen.
    if (wantDV) {
      // Frisch pro Compose, mit dem Fenster-Versatz in die Geometrie gebacken —
      // exakt das bewährte Muster der Coverage-Renders (keine retained Nodes,
      // keine .position-Transforms in Detached-RT-Renders). Earcut über die
      // Polygon-Ecken ist bei 1-2 Beobachtern pro Frame unkritisch.
      // Die DV-Scheibe folgt der Live-Position, ihr Sichtpolygon stammt vom
      // letzten Reconcile (polyOrigin) — das Clipping braucht beide.
      const udv = new UnionBuilder(ox, oy);
      for (const d of darkvision) {
        if (!d || !(d.radiusPx > 0)) continue;
        const flat = circleClipPolygon(d.poly, d.polyOrigin || d, d.x, d.y, d.radiusPx);
        udv.reach(flat, d, d.radiusPx, d.poly);
      }
      udv.renderTo(renderer, covDV);
      // Unbeleuchtete Reichweite = DV-Reichweite MINUS alles tatsächlich
      // Beleuchtete (hell oder dämmrig, inkl. der BEWEGTEN Quellen). Daraus
      // werden nach dem Szenen-Pass die beleuchtete Reichweite und die
      // Graustufen-Maske abgeleitet (_composeDarkvision).
      const dvd = new Container();
      dvd.addChild(stamp(covDV, 'normal', 1));
      dvd.addChild(stamp(eB, 'erase', 1));
      dvd.addChild(stamp(eD, 'erase', 1));
      renderer.render({ container: dvd, target: covDVD, clear: true });
      dvd.destroy({ children: true });
    }

    // ── 2. Composite the visible lighting texture ──
    // TWO passes so light interacts correctly with BOTH kinds of darkness:
    //   • baseline pass (scene): the map-wide ambient overlay. Dim light must
    //     NOT lighten a dim/bright baseline (it matches the ambient), so its
    //     erase is gated by BL there.
    //   • deep-dark pass (rtDark): rooms ("Räume dunkel"), painted darkness and
    //     the world shadow — these are DARK regardless of the baseline, so a
    //     light's dim band ALWAYS lifts them (to the dim level) and the bright
    //     band clears them. This is what lets a lantern's dim glow spill through
    //     a window/door into a dark house on a bright map.
    const darkLevelA = Math.min(0.97, BASELINE_ALPHA.dark * darkScale);
    const dimTargetA = Math.min(0.97, BASELINE_ALPHA.dim * darkScale);
    const liftToDim = Math.max(0, 1 - dimTargetA / Math.max(0.01, darkLevelA));
    const dark = new Container();
    for (const d of darkness) {
      if (!d) continue;
      const g = new Graphics();
      if (d.r > 0) g.circle((d.x || 0) - ox, (d.y || 0) - oy, d.r);
      else if (d.w > 0 && d.h > 0) g.rect((d.x || 0) - ox, (d.y || 0) - oy, d.w, d.h);
      else continue;
      dark.addChild(g.fill({ color: 0x000000, alpha: darkA }));
    }
    for (const poly of darkPolys) {
      if (!poly || poly.length < 3) continue;
      dark.addChild(new Graphics().poly(poly.flatMap((p) => [p.x - ox, p.y - oy])).fill({ color: 0x000000, alpha: darkLevelA }));
    }
    if (wantShadow && shadowA > 0) dark.addChild(stamp(covShadow, 'normal', shadowA, 0x000000));
    // Lights carve the deep dark: dim reach down to ~the dim level, bright fully;
    // darkvision likewise lifts one step within its range.
    dark.addChild(stamp(eD, 'erase', liftToDim));
    dark.addChild(stamp(eB, 'erase', 1));
    if (wantDV) dark.addChild(stamp(covDV, 'erase', liftToDim));
    renderer.render({ container: dark, target: rts.dark, clear: true });
    dark.destroy({ children: true });

    const scene = new Container();
    // baseline ambient overlay
    if (baseA > 0) scene.addChild(new Graphics().rect(0, 0, w, h).fill({ color: 0x000000, alpha: baseA }));
    // rooms replace the baseline inside (their own constant dark lives in rtDark)
    for (const poly of darkPolys) {
      if (!poly || poly.length < 3) continue;
      const er = new Graphics().poly(poly.flatMap((p) => [p.x - ox, p.y - oy])).fill({ color: 0x000000, alpha: 1 });
      er.blendMode = 'erase';
      scene.addChild(er);
    }
    // erase the BASELINE darkness: dim union only when the baseline is dark
    // ('classic' keeps the dim band darker for a crisper step; contrast tunes it),
    // bright union always (a torch lifts a dim/dark baseline to bright).
    const dimErase = Math.max(0.2, Math.min(0.8, (style === 'classic' ? 0.7 : 0.75) - c * 0.45));
    if (baseA > 0) {
      if (BL < 1) scene.addChild(stamp(eD, 'erase', dimErase));
      scene.addChild(stamp(eB, 'erase', 1));
      if (wantDV && BL < 1) scene.addChild(stamp(covDV, 'erase', liftToDim));
      // Dunkelsicht: dämmriges Grundlicht in Reichweite wird hell.
      if (wantDV && BL === 1) scene.addChild(stamp(covDV, 'erase', 1));
    }
    // deep-dark layer (already carved by the lights) composites on top
    scene.addChild(stamp(rts.dark, 'normal', 1));
    const colourAdds = (into) => {
      const dimA = style === 'classic' ? 0.10 : 0.14;
      const brightA = style === 'classic' ? 0.16 : 0.22;
      into.addChild(stamp(eCD, 'add', BL < 1 ? dimA : dimA * 0.5));
      into.addChild(stamp(eCB, 'add', BL < 2 ? brightA : brightA * 0.5));
    };
    // Mit Dunkelsicht kommen die Farbstempel erst nach dem Dunkelsicht-Schritt.
    if (!wantDV) colourAdds(scene);
    renderer.render({ container: scene, target: main, clear: true });
    scene.destroy({ children: true });
    // Dunkelsicht — auch im Live-Frame (covDV/covDVD werden oben jede Compose-
    // Runde frisch kombiniert, inkl. Subtraktion der bewegten Quellen).
    this.dvActive = wantDV
      ? this._composeDarkvision({ renderer, rts, w, h, ox, oy, BL, darkPolys, darkness, wantShadow, dvTint, colourAdds })
      : false;
    this._lastCompose = performance.now();
    // Der Renderer zeichnet den Bildschirm nur bei Änderungen neu — ein
    // (auch nachgeplanter) Compose ist so eine Änderung.
    this.onComposed?.();
  }

  // Dunkelsicht nach den Regeln: in Reichweite sieht man dämmriges Licht wie
  // helles und Dunkelheit wie dämmriges Licht, in der Dunkelheit aber nur in
  // Graustufen. Dunkel → dämmrig erledigen Dunkel- und Szenen-Pass schon
  // (covDV-Erase), hier folgt der Rest:
  //  1. L = beleuchtete Fläche in Reichweite (covDV − covDVD) wird hell: aus
  //     main radieren. Hell bleibt hell, dämmrig Beleuchtetes wird hell.
  //  2. covDVD wird zur Graustufen-Maske = unbeleuchtete DUNKELHEIT in
  //     Reichweite. Bei dunklem Grundlicht ist das die ganze unbeleuchtete
  //     Reichweite, sonst nur Räume, gemalte Dunkelheit und (bei dämmrigem
  //     Grundlicht) der Weltschatten. Auf hellem oder dämmrigem Grund ist
  //     sonst nichts dunkel, also auch nichts grau.
  // rts.dark dient als Zwischenspeicher (der Dunkel-Pass steckt schon in main).
  // Rückgabe: ob die Graustufen-Maske etwas enthalten kann.
  _composeDarkvision({ renderer, rts, w, h, ox, oy, BL, darkPolys, darkness, wantShadow, dvTint, colourAdds }) {
    const { main, covDV, covDVD, covShadow, dark: scratch } = rts;
    const lit = new Container();
    lit.addChild(stamp(covDV, 'normal', 1));
    lit.addChild(stamp(covDVD, 'erase', 1));
    renderer.render({ container: lit, target: scratch, clear: true });
    lit.destroy({ children: true });
    const post = new Container();
    post.addChild(stamp(scratch, 'erase', 1));
    colourAdds(post);
    renderer.render({ container: post, target: main, clear: false });
    post.destroy({ children: true });

    if (BL > 0) {
      const rooms = darkPolys.filter((p) => p && p.length >= 3);
      const spots = darkness.filter((d) => d && (d.r > 0 || (d.w > 0 && d.h > 0)));
      const shadowDark = BL === 1 && wantShadow;
      if (!rooms.length && !spots.length && !shadowDark) return false;
      // Komplement der unbeleuchteten Reichweite …
      const inv = new Container();
      inv.addChild(new Graphics().rect(0, 0, w, h).fill(0xffffff));
      inv.addChild(stamp(covDVD, 'erase', 1));
      renderer.render({ container: inv, target: scratch, clear: true });
      inv.destroy({ children: true });
      // … von den Dunkel-Flächen abziehen = Dunkelheit ∩ unbeleuchtete Reichweite.
      const g = new Container();
      const gfx = new Graphics();
      for (const d of spots) {
        if (d.r > 0) gfx.circle((d.x || 0) - ox, (d.y || 0) - oy, d.r);
        else gfx.rect((d.x || 0) - ox, (d.y || 0) - oy, d.w, d.h);
        gfx.fill(0xffffff);
      }
      for (const poly of rooms) gfx.poly(poly.flatMap((p) => [p.x - ox, p.y - oy])).fill(0xffffff);
      g.addChild(gfx);
      if (shadowDark) g.addChild(stamp(covShadow, 'normal', 1));
      g.addChild(stamp(scratch, 'erase', 1));
      renderer.render({ container: g, target: covDVD, clear: true });
      g.destroy({ children: true });
    }
    // Optionale Tönung (VTT-Einstellung) über der Graustufen-Fläche.
    if (dvTint != null) {
      const t = new Container();
      t.addChild(stamp(covDVD, 'normal', DV_TINT_ALPHA, dvTint));
      renderer.render({ container: t, target: main, clear: false });
      t.destroy({ children: true });
    }
    return true;
  }
}

// Sammelt die Reichweiten einer Union: vorab geclippte Polygone landen
// gemeinsam in EINER Graphics (opak gefüllt → überlappende Lichter bleiben
// eine flache Union, Farb-Unionen „last wins" in Lichtreihenfolge). Nur wenn
// kein Clip-Polygon möglich war, fällt eine Quelle auf „Scheibe + Maske"
// zurück; danach beginnt eine neue Graphics, damit die Reihenfolge stimmt.
// Der Fenster-Versatz wird in die Geometrie gebacken (Detached-RT-Regel).
class UnionBuilder {
  constructor(ox, oy) { this.c = new Container(); this.g = null; this.ox = ox; this.oy = oy; }

  reach(flat, src, r, poly, color = 0xffffff) {
    if (flat) {
      if (flat.length < 6) return;
      if (!this.g) { this.g = new Graphics(); this.c.addChild(this.g); }
      this.g.poly(shiftFlat(flat, this.ox, this.oy)).fill({ color, alpha: 1 });
      return;
    }
    const mask = (poly && poly.length >= 3)
      ? new Graphics().poly(poly.flatMap((q) => [q.x - this.ox, q.y - this.oy])).fill(0xffffff)
      : null;
    this.node(reach(src.x - this.ox, src.y - this.oy, r, mask, color));
  }

  node(n) { this.c.addChild(n); this.g = null; }

  renderTo(renderer, target) {
    renderer.render({ container: this.c, target, clear: true });
    this.c.destroy({ children: true });
  }
}

// Frische, um den Compose-Fensterversatz verschobene Kopie (die gecachten
// Polygone bleiben unangetastet und fensterunabhängig).
function shiftFlat(f, ox, oy) {
  const o = new Array(f.length);
  for (let i = 0; i < f.length; i += 2) { o[i] = f[i] - ox; o[i + 1] = f[i + 1] - oy; }
  return o;
}

// One light's reach: an opaque disc (white for the erase unions, or the light's
// colour for the colour unions), clipped to its line-of-sight polygon.
// (Nur noch Fallback, siehe UnionBuilder.)
function reach(x, y, r, mask, color = 0xffffff) {
  const c = new Container();
  const disc = new Graphics().circle(x, y, r).fill({ color, alpha: 1 });
  c.addChild(disc);
  if (mask) { c.addChild(mask); c.mask = mask; }
  return c;
}

// A full-texture sprite of a coverage RT, used to erase/tint at a flat strength.
function stamp(texture, blend, alpha, tint) {
  const sp = new Sprite(texture);
  sp.blendMode = blend;
  sp.alpha = alpha;
  if (tint != null) sp.tint = tint;
  return sp;
}
