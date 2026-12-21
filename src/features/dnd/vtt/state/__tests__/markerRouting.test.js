// DM-Marker dürfen nie über den gemeinsamen Transport laufen (Broadcast/Relay
// erreichen jeden Spieler) — nur über die DM-only-Senke (sync/markerSync.js).
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { getState, connectSync, connectMarkerSink, apply, applyRemote, undo } from '../store';

const sent = [];
const sunk = [];
let deliver = null;
beforeAll(() => {
  connectSync({ onMessage(fn) { deliver = fn; }, send(op) { sent.push(op); } });
  connectMarkerSink((op) => sunk.push(op));
});
beforeEach(() => { sent.length = 0; sunk.length = 0; });

const marker = (id, extra = {}) => ({ id, mapId: 'm1', level: null, x: 1, y: 2, title: 'Geheimer Raum', entries: [{ id: 'e1', type: 'note', text: 'Falltür' }], ...extra });

describe('Marker-Routing', () => {
  it('lokale Marker-Ops gehen an die Senke, nicht an den Transport', () => {
    apply({ type: 'marker/add', marker: marker('mk1') });
    apply({ type: 'marker/update', id: 'mk1', patch: { title: 'Neu' } });
    apply({ type: 'marker/remove', id: 'mk1' });
    expect(sent).toEqual([]);
    expect(sunk.map((o) => o.type)).toEqual(['marker/add', 'marker/update', 'marker/remove']);
  });

  it('Rückgängig eines Markers geht ebenfalls nur an die Senke', () => {
    apply({ type: 'marker/add', marker: marker('mk2') });
    sunk.length = 0;
    undo();
    expect(getState().markers.mk2).toBeUndefined();
    expect(sent).toEqual([]);
    expect(sunk.map((o) => o.type)).toEqual(['marker/remove']);
  });

  it('Snapshot für Peers enthält keine Marker', () => {
    apply({ type: 'marker/add', marker: marker('mk3') });
    deliver({ type: '__reqState' });
    const snap = sent.find((o) => o.type === '__snapshot')?.snapshot;
    expect(snap).toBeTruthy();
    expect(snap.markers).toBeUndefined();
    expect(JSON.stringify(snap)).not.toContain('Falltür');
  });

  it('Marker-Ops von fremden Clients (ohne Kennung der Marker-Sync) werden ignoriert', () => {
    applyRemote({ type: 'marker/add', marker: marker('fremd') });
    expect(getState().markers.fremd).toBeUndefined();
    applyRemote({ type: 'marker/add', marker: marker('echt'), __marker: true });
    expect(getState().markers.echt).toBeTruthy();
  });

  it('marker/set ersetzt den Bestand (Laden der Kampagne)', () => {
    applyRemote({ type: 'marker/set', markers: { a: marker('a') }, __marker: true });
    expect(Object.keys(getState().markers)).toEqual(['a']);
  });

  it('Karte löschen nimmt ihre Marker mit', () => {
    apply({ type: 'map/add', map: { id: 'm1', name: 'Test', width: 100, height: 100, grid: {} } });
    applyRemote({ type: 'marker/set', markers: { a: marker('a'), b: marker('b', { mapId: 'm2' }) }, __marker: true });
    apply({ type: 'map/remove', id: 'm1' });
    expect(Object.keys(getState().markers)).toEqual(['b']);
  });
});

describe('Item-Karte', () => {
  it('Anfragen nur für das aktuelle Angebot, ohne Doppelte', () => {
    apply({ type: 'itemOffer/set', offer: { id: 'o1', item: { name: 'Rope' }, mode: 'one', takenBy: [], claims: [] } });
    expect(sent.some((o) => o.type === 'itemOffer/set')).toBe(true); // geht an alle
    applyRemote({ type: 'itemOffer/claim', offerId: 'o1', claim: { id: 'c1', characterId: 7 } });
    applyRemote({ type: 'itemOffer/claim', offerId: 'o1', claim: { id: 'c1', characterId: 7 } });
    applyRemote({ type: 'itemOffer/claim', offerId: 'alt', claim: { id: 'c2', characterId: 9 } });
    expect(getState().itemOffer.claims.map((c) => c.id)).toEqual(['c1']);
  });
});
