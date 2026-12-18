import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { getState, subscribe, connectSync, apply, applyRemote, undo, redo, transact, versions } from '../store';

// Minimaler Transport: merkt sich gesendete Ops, liefert nichts zurück.
const sent = [];
beforeAll(() => {
  connectSync({ onMessage() {}, send(op) { sent.push(op); } });
});

let emits = 0;
let unsub = null;
beforeEach(() => {
  sent.length = 0;
  emits = 0;
  unsub = subscribe(() => { emits++; });
});
afterEach(() => { unsub?.(); vi.useRealTimers(); });

let n = 0;
const nid = (p) => `${p}${++n}`;

describe('DB-Rückmeldungen', () => {
  it('identische Rückmeldung der eigenen Änderung: kein emit, keine Versions-Erhöhung', () => {
    const id = nid('light_');
    apply({ type: 'light/add', light: { id, mapId: 'm', x: 10, y: 20, brightFt: 20, dimFt: 40, color: '#fff', enabled: true } });
    const v = versions.lights;
    emits = 0;
    // Die DB liefert leere Spalten als null und einige Felder zusätzlich.
    applyRemote({ type: 'light/add', __db: true, light: { id, mapId: 'm', level: null, x: 10, y: 20, brightFt: 20, dimFt: 40, color: '#fff', enabled: true, heightFt: null, icon: null } });
    expect(emits).toBe(0);
    expect(versions.lights).toBe(v);
  });

  it('veraltete Rückmeldung während eines Drags behält den lokalen Wert, gleicht danach ab', () => {
    vi.useFakeTimers();
    const id = nid('light_');
    apply({ type: 'light/add', light: { id, mapId: 'm', x: 0, y: 0, brightFt: 20, dimFt: 40 } });
    apply({ type: 'light/update', id, patch: { x: 100, y: 0 } });
    apply({ type: 'light/update', id, patch: { x: 200, y: 0 } });
    // Rückmeldung der Zwischen-Schreibaktion (x=100) kommt verspätet an.
    applyRemote({ type: 'light/add', __db: true, light: { id, mapId: 'm', x: 100, y: 0, brightFt: 20, dimFt: 40 } });
    expect(getState().lights[id].x).toBe(200);
    // Nach dem Schutzfenster gewinnt die JÜNGSTE Rückmeldung (Endstand der DB).
    applyRemote({ type: 'light/add', __db: true, light: { id, mapId: 'm', x: 200, y: 0, brightFt: 30, dimFt: 40 } });
    expect(getState().lights[id].brightFt).toBe(30); // nicht geschütztes Feld sofort
    vi.advanceTimersByTime(3000);
    expect(getState().lights[id].x).toBe(200);
  });

  it('Ops von Peers (Broadcast) gelten sofort', () => {
    const id = nid('wall_');
    apply({ type: 'wall/add', wall: { id, mapId: 'm', a: { x: 0, y: 0 }, b: { x: 70, y: 0 }, kind: 'door', open: false } });
    applyRemote({ type: 'wall/update', id, patch: { kind: 'door', heightFt: 10 } });
    expect(getState().walls[id].heightFt).toBe(10);
  });

  it('Nebel-Stempel derselben Id werden nicht doppelt angehängt', () => {
    const mapId = nid('map_');
    apply({ type: 'fog/reveal', id: 'fog_x1', mapId, polygon: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }] });
    emits = 0;
    applyRemote({ type: 'fog/reveal', __db: true, id: 'fog_x1', mapId, polygon: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }] });
    expect(getState().fog[mapId].stamps).toHaveLength(1);
    expect(emits).toBe(0);
  });
});

describe('Undo', () => {
  it('transact: mehrere Änderungen = ein Undo-Schritt, Redo stellt alle wieder her', () => {
    const w1 = nid('wall_');
    apply({ type: 'wall/add', wall: { id: w1, mapId: 'm', a: { x: 0, y: 0 }, b: { x: 140, y: 0 }, kind: 'both', blockLight: false } });
    const p1 = nid('wall_'); const p2 = nid('wall_');
    transact(() => {
      apply({ type: 'wall/remove', id: w1 });
      apply({ type: 'wall/add', wall: { id: p1, mapId: 'm', a: { x: 0, y: 0 }, b: { x: 70, y: 0 }, kind: 'both', blockLight: false } });
      apply({ type: 'wall/add', wall: { id: p2, mapId: 'm', a: { x: 70, y: 0 }, b: { x: 140, y: 0 }, kind: 'both', blockLight: false } });
    });
    undo();
    const s = getState();
    expect(s.walls[w1]).toBeTruthy();
    expect(s.walls[p1]).toBeUndefined();
    expect(s.walls[p2]).toBeUndefined();
    redo();
    expect(getState().walls[w1]).toBeUndefined();
    expect(getState().walls[p1]).toBeTruthy();
    expect(getState().walls[p2]).toBeTruthy();
  });

  it('ein Drag (viele Updates, auch abwechselnd mehrere Objekte) = ein Undo-Schritt', () => {
    const a = nid('wall_'); const b = nid('wall_');
    apply({ type: 'wall/add', wall: { id: a, mapId: 'm', a: { x: 0, y: 0 }, b: { x: 70, y: 0 }, kind: 'both' } });
    apply({ type: 'wall/add', wall: { id: b, mapId: 'm', a: { x: 70, y: 0 }, b: { x: 70, y: 70 }, kind: 'both' } });
    for (let i = 1; i <= 20; i++) {
      apply({ type: 'wall/update', id: a, patch: { b: { x: 70 + i, y: 0 } } });
      apply({ type: 'wall/update', id: b, patch: { a: { x: 70 + i, y: 0 } } });
    }
    undo(); undo();
    expect(getState().walls[a].b).toEqual({ x: 70, y: 0 });
    expect(getState().walls[b].a).toEqual({ x: 70, y: 0 });
  });
});

describe('Pings', () => {
  it('fremde Pings bekommen die eigene Uhrzeit und laufen lokal aus', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T12:00:00Z'));
    const id = nid('ping_');
    applyRemote({ type: 'ping/add', ping: { id, mapId: 'm', x: 1, y: 2, color: '#fff', at: 0, ttl: 1500 } });
    const p = getState().pings.find((q) => q.id === id);
    expect(p.at).toBe(Date.now());
    // Doppelt empfangen → ignoriert
    applyRemote({ type: 'ping/add', ping: { id, mapId: 'm', x: 1, y: 2, color: '#fff', at: 0, ttl: 1500 } });
    expect(getState().pings.filter((q) => q.id === id)).toHaveLength(1);
    vi.advanceTimersByTime(1600);
    expect(getState().pings.some((q) => q.id === id)).toBe(false);
  });
});
