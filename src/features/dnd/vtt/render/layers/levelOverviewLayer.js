// Ebenen-Übersicht (nur Spielleitung): beim weiten Rauszoomen liegen die
// anderen Ebenen der Karte als beschriftete Kacheln neben der aktiven — wie auf
// einer großen Arbeitsfläche. Die aktive Ebene zeichnet der Renderer wie immer
// live; hier entstehen nur Bild, Abdunklung, Token-Punkte, Rahmen und Namen.
import { Container, Sprite, Graphics, Text, Texture } from 'pixi.js';
import { loadTexture } from '../textures';

const LABEL_STYLE = { fill: '#ffffff', fontSize: 18, fontWeight: '700', stroke: { color: '#000000', width: 4 } };
const ACTIVE_COLOR = 0x53e08a;

export class LevelOverviewLayer {
  constructor() {
    this.container = new Container();
    this.container.eventMode = 'none';
    this.container.visible = false;
    this.bgGfx = new Graphics();    // Platzhalter, solange ein Bild lädt
    this.sprites = new Container();
    this.dimGfx = new Graphics();   // Abdunklung + Token-Punkte
    this.frameGfx = new Graphics(); // Rahmen (Linienbreite hängt am Zoom)
    this.labels = new Container();
    this.container.addChild(this.bgGfx, this.sprites, this.dimGfx, this.frameGfx, this.labels);
    this.tiles = [];
    this._sprites = new Map(); // levelId -> Sprite
    this._labels = new Map();  // levelId -> Text
    this._key = null;
    this._scale = 1;
    this.onLoaded = null; // () => void — Renderer zeichnet neu
  }

  /**
   * @param tiles   aus levelOverviewLayout (leer = aus)
   * @param tokens  levelId -> [[x, y, r, color], …] (Map-Koordinaten der Ebene)
   */
  update(tiles, tokens) {
    const key = JSON.stringify([tiles.map((t) => [t.id, t.name, t.x, t.y, t.w, t.h, t.imageUrl, t.active]), tokens]);
    if (key === this._key) return;
    this._key = key;
    this.tiles = tiles;

    const keep = new Set();
    for (const t of tiles) {
      if (t.active) continue;
      keep.add(t.id);
      let sp = this._sprites.get(t.id);
      if (!sp) {
        sp = new Sprite(Texture.EMPTY);
        sp._url = null;
        this._sprites.set(t.id, sp);
        this.sprites.addChild(sp);
      }
      sp._w = t.w; sp._h = t.h;
      sp.position.set(t.x, t.y);
      if (sp.texture !== Texture.EMPTY) { sp.width = t.w; sp.height = t.h; }
      if (sp._url !== t.imageUrl) {
        sp._url = t.imageUrl;
        sp.texture = Texture.EMPTY;
        const want = t.imageUrl;
        loadTexture(want).then((tex) => {
          if (sp.destroyed || sp._url !== want || !tex) return;
          sp.texture = tex;
          sp.width = sp._w; sp.height = sp._h;
          this.onLoaded?.();
        });
      }
    }
    for (const [id, sp] of this._sprites) {
      if (keep.has(id)) continue;
      sp.destroy();
      this._sprites.delete(id);
    }

    const keepL = new Set();
    for (const t of tiles) {
      keepL.add(t.id);
      let lb = this._labels.get(t.id);
      if (!lb) {
        lb = new Text({ text: '', style: LABEL_STYLE });
        lb.anchor.set(0, 1);
        this._labels.set(t.id, lb);
        this.labels.addChild(lb);
      }
      lb.text = t.active ? `${t.name} · aktiv` : t.name;
      lb.style.fill = t.active ? '#53e08a' : '#ffffff';
    }
    for (const [id, lb] of this._labels) {
      if (keepL.has(id)) continue;
      lb.destroy();
      this._labels.delete(id);
    }

    this.bgGfx.clear();
    this.dimGfx.clear();
    for (const t of tiles) {
      if (t.active) continue;
      this.bgGfx.rect(t.x, t.y, t.w, t.h).fill({ color: 0x1e1e1e, alpha: 1 });
      this.dimGfx.rect(t.x, t.y, t.w, t.h).fill({ color: 0x000000, alpha: 0.28 });
      for (const [x, y, r, color] of tokens[t.id] || []) {
        if (x < 0 || y < 0 || x > t.w || y > t.h) continue;
        this.dimGfx.circle(t.x + x, t.y + y, r).fill({ color, alpha: 0.95 }).stroke({ width: Math.max(2, r * 0.15), color: 0x000000, alpha: 0.7 });
      }
    }
    this.setZoom(this._scale, this.container.alpha);
  }

  /** Zoom + Sichtbarkeit (0..1) setzen: Rahmen und Namen bleiben bildschirmgroß. */
  setZoom(scale, alpha) {
    this._scale = scale || 1;
    const on = this.tiles.length > 1 && alpha > 0.01;
    this.container.visible = on;
    this.container.alpha = alpha;
    if (!on) return;
    const k = 1 / this._scale;
    this.frameGfx.clear();
    for (const t of this.tiles) {
      this.frameGfx.rect(t.x, t.y, t.w, t.h).stroke({ width: (t.active ? 3 : 2) * k, color: t.active ? ACTIVE_COLOR : 0xffffff, alpha: t.active ? 0.95 : 0.55 });
      const lb = this._labels.get(t.id);
      if (lb) { lb.scale.set(k); lb.position.set(t.x, t.y - 6 * k); }
    }
  }
}
