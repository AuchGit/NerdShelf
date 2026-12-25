// Spieltisch im Hintergrund: Sperre des Spieltisch-Zustands, Zurücksetzen,
// Warten auf ausstehende Schreibvorgänge und die Warteschlange für Karten.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { claimStore, releaseStore, storeOwner, subscribeStoreLock } from '../storeLock';
import { apply, connectSync, getState, resetState } from '../store';
import { SupabaseAdapter } from '../../sync/SupabaseAdapter';

const bg = vi.hoisted(() => ({ calls: [], answer: { value: null }, possible: true }));
vi.mock('../../lib/backgroundTable', () => ({
  backgroundPossible: () => bg.possible,
  withBackgroundTable: vi.fn(async (who) => { bg.calls.push(who); return bg.answer; }),
}));
vi.mock('../../../../../shared/claude/claudeBridge', () => ({
  claudeAvailable: () => true, claudeSlug: (s) => s, claudeWrite: async () => {}, markClaudeInboxDone: vi.fn(async () => {}),
  readClaudeInbox: async () => '{}', setClaudeAppState: () => {}, useClaudeInbox: () => [],
}));
vi.mock('../../../../../shared/claude/claudeImages', () => ({ useClaudeImages: () => [], waitsForImages: () => false }));

const { offerBackgroundMaps, backgroundWaiting } = await import('../../lib/claudeMaps');

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('Sperre des Spieltisch-Zustands', () => {
  beforeEach(() => { releaseStore(storeOwner()); });

  it('gibt den Zustand nur einem und meldet Wechsel', () => {
    let calls = 0;
    const off = subscribeStoreLock(() => { calls++; });
    expect(claimStore('vtt')).toBe(true);
    expect(claimStore('vtt')).toBe(true); // derselbe noch einmal: kein Wechsel
    expect(claimStore('hintergrund')).toBe(false);
    releaseStore('hintergrund'); // nicht der Besitzer: nichts
    expect(storeOwner()).toBe('vtt');
    releaseStore('vtt');
    expect(storeOwner()).toBeNull();
    expect(claimStore('hintergrund')).toBe(true);
    expect(calls).toBe(3);
    off();
    releaseStore('hintergrund');
    expect(calls).toBe(3);
  });
});

describe('resetState', () => {
  it('leert den Stand und trennt die alte Verbindung', () => {
    const sent = [];
    let handler = null;
    connectSync({ onMessage(fn) { handler = fn; }, send(op) { sent.push(op); } });
    apply({ type: 'wall/add', wall: { id: 'w_alt', mapId: 'm', a: { x: 0, y: 0 }, b: { x: 70, y: 0 } } });
    expect(getState().walls.w_alt).toBeTruthy();
    const old = handler;
    resetState();
    expect(getState().walls).toEqual({});
    expect(handler).not.toBe(old);
    // Späte Nachrichten der alten Verbindung landen nirgends.
    handler({ type: 'wall/add', wall: { id: 'w_spaet', mapId: 'm', a: { x: 0, y: 0 }, b: { x: 1, y: 0 } } });
    expect(getState().walls.w_spaet).toBeUndefined();
    const before = sent.length;
    apply({ type: 'wall/add', wall: { id: 'w_neu', mapId: 'm', a: { x: 0, y: 0 }, b: { x: 70, y: 0 } } });
    expect(sent.length).toBe(before);
  });
});

describe('SupabaseAdapter.drain', () => {
  function fakeDb() {
    const pending = [];
    const later = () => { let resolve; const p = new Promise((r) => { resolve = r; }); return { p, resolve }; };
    const write = (table, kind) => (row) => {
      const d = later();
      const entry = { table, kind, row, d };
      pending.push(entry);
      const q = d.p;
      q.eq = () => q;
      return q;
    };
    return { pending, sb: { from: (table) => ({ upsert: write(table, 'upsert'), update: write(table, 'update') }) } };
  }

  it('wartet, bis alle Schreibvorgänge gespeichert sind', async () => {
    const { sb, pending } = fakeDb();
    const a = new SupabaseAdapter({ supabase: sb, campaignId: 'c1', userId: 'u1' });
    a.send({ type: 'zone/add', zone: { id: 'z1', mapId: 'm', type: 'circle', x: 0, y: 0 } });
    // Eine verzögerte Token-Bewegung schreibt drain sofort.
    a.send({ type: 'token/move', id: 't1', x: 5, y: 6 });
    let result = null;
    const done = a.drain(5000).then((v) => { result = v; });
    await flush();
    expect(pending.map((p) => p.table)).toEqual(['vtt_zones', 'vtt_tokens']);
    expect(result).toBeNull();
    pending[0].d.resolve({ error: null });
    await flush();
    expect(result).toBeNull();
    pending[1].d.resolve({ error: null });
    await done;
    expect(result).toBe(true);
  });

  it('gibt nach der Wartezeit false zurück, wenn etwas hängt', async () => {
    const { sb } = fakeDb();
    const a = new SupabaseAdapter({ supabase: sb, campaignId: 'c1', userId: 'u1' });
    a.send({ type: 'zone/add', zone: { id: 'z2', mapId: 'm', type: 'circle', x: 0, y: 0 } });
    expect(await a.drain(30)).toBe(false);
  });
});

describe('Karten ohne offenen Spieltisch', () => {
  const file = (name, kampagne = 'c1') => ({ name, modified: 1, ziel: { kampagne } });
  const ctx = (camps) => ({ userId: 'u1', name: 'DM', campaignOf: async (id) => camps[id] || null, tell: vi.fn() });

  beforeEach(() => {
    releaseStore(storeOwner());
    bg.calls.length = 0;
    bg.answer = { value: null };
    bg.possible = true;
  });

  it('wartet, solange ein Spieltisch offen ist, und spielt danach ein', async () => {
    claimStore('vtt');
    offerBackgroundMaps([file('a.nsmap')], ctx({ c1: { id: 'c1', name: 'Eins', edition: '5e' } }));
    await flush();
    expect(bg.calls).toHaveLength(0);
    expect(backgroundWaiting().map((f) => f.name)).toEqual(['a.nsmap']);
    releaseStore('vtt');
    await flush(); await flush();
    expect(bg.calls).toEqual([{ campaignId: 'c1', userId: 'u1', edition: '5e', name: 'DM' }]);
    expect(backgroundWaiting()).toHaveLength(0);
  });

  it('nimmt eine Datei nur einmal und überspringt Fremdes', async () => {
    const c = ctx({ c1: { id: 'c1', name: 'Eins' } });
    offerBackgroundMaps([file('b.nsmap'), file('c.nsbrew'), file('d.nsmap', 'fremd'), { name: 'e.nsmap', modified: 1 }], c);
    await flush(); await flush();
    expect(bg.calls.map((x) => x.campaignId)).toEqual(['c1']);
    offerBackgroundMaps([file('b.nsmap')], c);
    await flush();
    expect(bg.calls).toHaveLength(1);
    expect(backgroundWaiting()).toHaveLength(0);
  });

  it('versucht es später noch einmal, wenn der Zustand gerade belegt ist', async () => {
    bg.answer = { busy: true };
    offerBackgroundMaps([file('f.nsmap')], ctx({ c1: { id: 'c1', name: 'Eins' } }));
    await flush(); await flush();
    expect(bg.calls).toHaveLength(1);
    expect(backgroundWaiting().map((f) => f.name)).toEqual(['f.nsmap']);
    bg.answer = { value: null };
    claimStore('vtt'); releaseStore('vtt');
    await flush(); await flush();
    expect(bg.calls).toHaveLength(2);
    expect(backgroundWaiting()).toHaveLength(0);
  });

  it('wartet im LAN-Direkt-Modus auf den offenen Spieltisch', async () => {
    bg.possible = false;
    offerBackgroundMaps([file('g.nsmap')], ctx({ c1: { id: 'c1', name: 'Eins' } }));
    await flush(); await flush();
    expect(bg.calls).toHaveLength(0);
    expect(backgroundWaiting().map((f) => f.name)).toEqual(['g.nsmap']);
    // Aus dem Eingang gelöscht → wartet nicht mehr.
    offerBackgroundMaps([], ctx({}));
    expect(backgroundWaiting()).toHaveLength(0);
  });
});
