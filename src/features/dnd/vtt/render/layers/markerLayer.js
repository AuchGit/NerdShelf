// DM-Marker auf der Karte (und die für Spieler freigegebenen Stecknadeln).
// Ein runder Knopf in der Marker-Farbe mit Symbol, darunter der Titel. Beim
// Rauszoomen wachsen die Knöpfe mit, damit sie anklickbar bleiben. Marker,
// denen sich gerade ein Spieler-Token nähert, pulsieren.
//
// Eingabe: pointerdown → onMarkerDown(id, event). Ziehen/Öffnen entscheidet
// der Renderer (VttRenderer.onMarkerDown).
import { Container, Graphics, Sprite, Text } from 'pixi.js';
import { loadIcon } from '../textures';
import { MARKER_ICONS } from '../../lib/markers';

const MIN_SCREEN_R = 12; // px auf dem Schirm, mindestens
const MAX_SCALE = 6;
const PULSE_MS = 8000; // so lange pulsiert ein Marker, wenn Spieler nahe kommen
const hex = (c, d = 0xe0af68) => {
  const s = String(c || '').replace('#', '');
  const full = s.length === 3 ? s.split('').map((x) => x + x).join('') : s.slice(0, 6);
  const n = parseInt(full, 16);
  return Number.isFinite(n) ? n : d;
};

export class MarkerLayer {
  constructor() {
    this.container = new Container();
    this.container.eventMode = 'static';
    this.container.sortableChildren = true; // Hover hebt den Marker nach vorn
    this.nodes = new Map(); // id -> node
    this.onMarkerDown = null;
    this._viewScale = 1;
    this._near = new Map(); // id -> seit (ms)
    this._drag = null; // { id, x, y } Live-Position beim Ziehen
  }

  /**
   * items: [{ id, x, y, icon, color, label, sub, done, shared, kind:'marker'|'pin' }]
   * radius: Kartenpixel (abhängig vom Raster), selectedId,
   * near: Map(id -> seit wann ein Spieler-Token in der Nähe ist)
   */
  update(items, radius, selectedId, near) {
    this._near = near || new Map();
    const seen = new Set();
    for (const it of items) {
      seen.add(it.id);
      let node = this.nodes.get(it.id);
      if (!node) node = this.create(it.id);
      this.draw(node, it, radius, it.id === selectedId);
    }
    for (const [id, node] of this.nodes) {
      if (!seen.has(id)) { node.root.destroy({ children: true }); this.nodes.delete(id); }
    }
    this.applyZoom();
  }

  create(id) {
    const root = new Container();
    root.eventMode = 'static';
    root.cursor = 'pointer';
    const pulse = new Graphics();
    const body = new Graphics();
    const icon = new Sprite(); icon.anchor.set(0.5);
    const label = new Text({ text: '', style: { fill: '#ffffff', fontSize: 12, fontWeight: '700', stroke: { color: '#000000', width: 3 } } });
    label.anchor.set(0.5, 0);
    root.addChild(pulse, body, icon, label);
    root.on('pointerdown', (ev) => { ev.stopPropagation?.(); this.onMarkerDown?.(id, ev); });
    root.on('pointerover', () => { node.hover = true; root.zIndex = 10; });
    root.on('pointerout', () => { node.hover = false; root.zIndex = 0; });
    this.container.addChild(root);
    const node = { root, pulse, body, icon, label, key: null, iconKey: null, r: 0, hover: false };
    this.nodes.set(id, node);
    return node;
  }

  draw(node, it, radius, selected) {
    const drag = this._drag && this._drag.id === it.id ? this._drag : null;
    node.root.position.set(drag ? drag.x : it.x, drag ? drag.y : it.y);
    node.r = radius;
    const key = `${it.color}|${radius}|${selected ? 1 : 0}|${it.done ? 1 : 0}|${it.kind}|${it.shared ? 1 : 0}|${it.label}|${it.sub || ''}`;
    if (node.key !== key) {
      node.key = key;
      const col = hex(it.color);
      node.body.clear();
      if (selected) node.body.circle(0, 0, radius * 1.32).fill({ color: 0xffffff, alpha: 0.9 });
      node.body.circle(0, 0, radius * 1.12).fill({ color: 0x000000, alpha: 0.55 });
      node.body.circle(0, 0, radius).fill({ color: col, alpha: it.kind === 'pin' ? 0.85 : 1 });
      // Weißer Innenring = Spieler sehen diesen Marker (Stecknadel).
      if (it.kind === 'pin' || it.shared) node.body.circle(0, 0, radius * 0.86).stroke({ width: Math.max(1, radius * 0.1), color: 0xffffff, alpha: 0.7 });
      node.root.hitArea = { contains: (x, y) => x * x + y * y <= (radius * 1.3) ** 2 };
      node.root.alpha = it.done ? 0.45 : 1;
      node.label.text = it.sub ? `${it.label} · ${it.sub}` : (it.label || '');
      node.label.style.fontSize = Math.max(9, radius * 0.75);
      node.label.position.set(0, radius * 1.2);
    }
    const src = (MARKER_ICONS[it.icon] || MARKER_ICONS.event).src;
    if (node.iconKey !== `${src}|${radius}`) {
      node.iconKey = `${src}|${radius}`;
      loadIcon(src).then((tex) => {
        if (!tex || node.icon.destroyed || node.iconKey !== `${src}|${radius}`) return;
        node.icon.texture = tex;
        node.icon.width = node.icon.height = radius * 1.25;
      });
    }
  }

  // Mindestgröße auf dem Schirm halten (beim Rauszoomen wachsen die Knöpfe).
  setZoom(scale) {
    if (Math.abs(scale - this._viewScale) < 1e-4) return;
    this._viewScale = scale;
    this.applyZoom();
  }

  applyZoom() {
    for (const node of this.nodes.values()) {
      const screenR = (node.r || 1) * this._viewScale;
      const k = screenR >= MIN_SCREEN_R ? 1 : Math.min(MAX_SCALE, MIN_SCREEN_R / Math.max(0.01, screenR));
      node.root.scale.set(k);
      // Beschriftung nur, wenn sie lesbar ist (sonst überdecken sich Titel).
      node.label.visible = screenR * k >= 10 || node.hover;
    }
  }

  setDragPos(id, x, y) {
    this._drag = id ? { id, x, y } : null;
    const node = id && this.nodes.get(id);
    if (node) node.root.position.set(x, y);
  }

  // Spieler-Token in der Nähe: einige Sekunden pulsierender Ring, danach ein
  // ruhiger Ring (kein Dauer-Neuzeichnen, solange jemand danebensteht).
  tick(now) {
    let anim = false;
    for (const [id, node] of this.nodes) {
      const since = this._near.get(id);
      if (since == null) {
        if (node.pulseState) { node.pulse.clear(); node.pulseState = null; anim = true; }
        continue;
      }
      const w = Math.max(2, node.r * 0.18);
      if (now - since > PULSE_MS) {
        if (node.pulseState !== 'steady') {
          node.pulseState = 'steady';
          node.pulse.clear().circle(0, 0, node.r * 1.45).stroke({ width: w, color: 0xffe066, alpha: 0.9 });
          anim = true;
        }
        continue;
      }
      node.pulseState = 'pulse';
      anim = true;
      const t = (now % 1400) / 1400;
      node.pulse.clear().circle(0, 0, node.r * (1.2 + t * 1.4)).stroke({ width: w, color: 0xffe066, alpha: 0.85 * (1 - t) });
    }
    return anim;
  }
}
