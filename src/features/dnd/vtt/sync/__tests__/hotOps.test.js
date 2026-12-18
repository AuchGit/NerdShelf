import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { HotOps, hotKey } from '../hotOps';

describe('HotOps', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-01-01T12:00:00Z')); });
  afterEach(() => vi.useRealTimers());

  it('nur Update-Ops werden gebündelt', () => {
    expect(hotKey({ type: 'light/update', id: 'l1', patch: {} })).toBe('light/update:l1');
    expect(hotKey({ type: 'map/setGrid', mapId: 'm', grid: {} })).toBe('map/setGrid:m');
    expect(hotKey({ type: 'light/add', light: {} })).toBeNull();
    expect(hotKey({ type: 'token/move', id: 't', x: 1, y: 1 })).toBeNull();
  });

  it('erstes Update sofort, Folge-Updates zusammengeführt am Fensterende', () => {
    const out = [];
    const h = new HotOps({ emit: (op) => out.push(op) });
    h.offer({ type: 'light/update', id: 'l1', patch: { x: 1, y: 1 } });
    expect(out).toHaveLength(1);
    for (let i = 2; i <= 30; i++) { vi.advanceTimersByTime(1); h.offer({ type: 'light/update', id: 'l1', patch: { x: i, y: i } }); }
    h.offer({ type: 'light/update', id: 'l1', patch: { brightFt: 25 } });
    expect(out).toHaveLength(1);
    vi.advanceTimersByTime(60);
    expect(out).toHaveLength(2);
    expect(out[1].patch).toEqual({ x: 30, y: 30, brightFt: 25 });
  });

  it('flush sendet Ausstehendes sofort (Reihenfolge vor anderen Ops)', () => {
    const out = [];
    const h = new HotOps({ emit: (op) => out.push(op) });
    h.offer({ type: 'wall/update', id: 'w', patch: { a: { x: 0, y: 0 } } });
    h.offer({ type: 'wall/update', id: 'w', patch: { a: { x: 5, y: 0 } } });
    h.flush();
    expect(out.map((o) => o.patch.a.x)).toEqual([0, 5]);
    vi.advanceTimersByTime(100);
    expect(out).toHaveLength(2);
  });

  it('DB-Schreiben gebündelt, spätestens nach persistMaxMs, Endstand kommt an', () => {
    const db = [];
    const h = new HotOps({ emit: () => {}, persist: (op) => db.push(op), persistMs: 300, persistMaxMs: 1200 });
    for (let i = 0; i < 100; i++) { h.offer({ type: 'zone/update', id: 'z', patch: { x: i } }); vi.advanceTimersByTime(20); }
    // 2 s Dauer-Drag → höchstens ein Schreibvorgang pro 1.2 s
    expect(db.length).toBeGreaterThanOrEqual(1);
    expect(db.length).toBeLessThanOrEqual(2);
    vi.advanceTimersByTime(400);
    expect(db[db.length - 1].patch.x).toBe(99);
  });
});
