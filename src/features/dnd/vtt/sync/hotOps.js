// Bündelung hochfrequenter Update-Ops für den Sync-Transport.
//
// Licht ziehen, Zonen-Griffe, Wand-Endpunkte, Mausrad-Größe … erzeugen pro
// Mausbewegung ein Update (bei Gaming-Mäusen mehrere hundert pro Sekunde).
// Lokal wird jedes sofort angewendet; über die Leitung geht pro Objekt aber nur
// EIN Update je Zeitfenster (das erste sofort, die folgenden zu einem Patch
// zusammengeführt am Fensterende) — und in die Datenbank noch seltener.
// Ein Patch enthält immer den neuesten Wert jedes Felds, der Endstand kommt
// also garantiert an.

// Schlüssel pro Objekt für zusammenführbare Ops; null = nicht bündeln.
export function hotKey(op) {
  switch (op?.type) {
    case 'light/update':
    case 'zone/update':
    case 'wall/update':
    case 'token/update':
    case 'transition/update':
    case 'map/update':
      return op.id != null && op.patch ? `${op.type}:${op.id}` : null;
    case 'map/setGrid':
      return op.mapId != null ? `${op.type}:${op.mapId}` : null;
    default:
      return null;
  }
}

// Zwei Ops mit demselben Schlüssel zu einer zusammenführen (spätere Felder gewinnen).
export function mergeHot(a, b) {
  if (b.type === 'map/setGrid') return { ...b, grid: { ...a.grid, ...b.grid } };
  return { ...b, patch: { ...a.patch, ...b.patch } };
}

export class HotOps {
  // emit(op): sofort über die Leitung (Broadcast/Relay).
  // persist(op): optional, dauerhaftes Schreiben (DB) — seltener, ebenfalls gebündelt.
  constructor({ emit, persist = null, emitMs = 50, persistMs = 300, persistMaxMs = 1200 }) {
    this.emit = emit;
    this.persist = persist;
    this.emitMs = emitMs;
    this.persistMs = persistMs;
    this.persistMaxMs = persistMaxMs;
    this.fast = new Map(); // key -> { last, pending, timer }
    this.slow = new Map(); // key -> { op, first, timer }
  }

  // true = übernommen (gebündelt); false = keine Hot-Op, normal senden.
  offer(op) {
    const key = hotKey(op);
    if (!key) return false;
    this._fast(key, op);
    if (this.persist) this._slow(key, op);
    return true;
  }

  _fast(key, op) {
    let e = this.fast.get(key);
    if (!e) {
      if (this.fast.size > 400) this._prune();
      e = { last: 0, pending: null, timer: 0 };
      this.fast.set(key, e);
    }
    e.pending = e.pending ? mergeHot(e.pending, op) : op;
    if (e.timer) return;
    const wait = e.last + this.emitMs - Date.now();
    if (wait <= 0) this._fireFast(e);
    else e.timer = setTimeout(() => { e.timer = 0; this._fireFast(e); }, wait);
  }

  _fireFast(e) {
    const op = e.pending;
    e.pending = null;
    if (!op) return;
    e.last = Date.now();
    this.emit(op);
  }

  _slow(key, op) {
    const now = Date.now();
    let e = this.slow.get(key);
    if (!e) { e = { op: null, first: now, timer: 0 }; this.slow.set(key, e); }
    e.op = e.op ? mergeHot(e.op, op) : op;
    clearTimeout(e.timer);
    // Debounce, aber spätestens persistMaxMs nach der ersten Änderung schreiben
    // (ein langer Drag landet so trotzdem regelmäßig in der DB).
    const wait = Math.max(0, Math.min(this.persistMs, e.first + this.persistMaxMs - now));
    e.timer = setTimeout(() => this._fireSlow(key), wait);
  }

  _fireSlow(key) {
    const e = this.slow.get(key);
    if (!e) return;
    this.slow.delete(key);
    clearTimeout(e.timer);
    if (e.op) this.persist(e.op);
  }

  // Ausstehende Broadcasts sofort senden — vor jeder anderen Op, damit die
  // Reihenfolge bei den Peers stimmt (z.B. Update vor Löschen).
  flush() {
    for (const e of this.fast.values()) {
      if (e.timer) { clearTimeout(e.timer); e.timer = 0; }
      if (e.pending) this._fireFast(e);
    }
  }

  // Ausstehende DB-Schreibvorgänge sofort ausführen (Verbindungsende).
  flushPersist() {
    for (const key of [...this.slow.keys()]) this._fireSlow(key);
  }

  // Alte, ruhende Einträge vergessen (lange Sitzungen mit vielen Objekten).
  _prune() {
    const old = Date.now() - this.emitMs * 4;
    for (const [k, e] of this.fast) if (!e.timer && !e.pending && e.last < old) this.fast.delete(k);
  }
}
