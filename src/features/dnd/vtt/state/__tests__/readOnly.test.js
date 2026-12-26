// Abgeschlossene Kampagne: Spieler sehen alles wie die Spielleitung, aber der
// Store verwirft jede gemeinsame Änderung (session.readOnly) — nichts wird
// lokal angewandt, nichts gesendet. Messen und Pings bleiben erlaubt; Karten
// lassen sich lokal ansehen, ohne den Tisch zu ändern.
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { getState, connectSync, connectMarkerSink, apply, applyLocal, applyRemote, undo, isReadOnly, setReadOnlyNotice } from '../store';
import { viewMapLocally } from '../actions';

const sent = [];
const sunk = [];
const notices = [];
beforeAll(() => {
  connectSync({ onMessage() {}, send(op) { sent.push(op); } });
  connectMarkerSink((op) => sunk.push(op));
  setReadOnlyNotice((t) => notices.push(t));
  applyRemote({ type: 'map/add', map: { id: 'm1', name: 'Taverne', playerVisible: true } });
  applyRemote({ type: 'map/add', map: { id: 'm2', name: 'Keller', playerVisible: false } });
  applyRemote({ type: 'map/setActive', mapId: 'm1' });
  applyRemote({ type: 'token/add', token: { id: 't1', mapId: 'm1', x: 10, y: 10 } });
  applyLocal({ type: 'session/set', session: { role: 'dm', readOnly: true } });
});
afterAll(() => { applyLocal({ type: 'session/set', session: { readOnly: false } }); });
beforeEach(() => { sent.length = 0; sunk.length = 0; });

describe('Nur ansehen (abgeschlossene Kampagne)', () => {
  it('verwirft gemeinsame Änderungen: weder lokal noch gesendet', () => {
    expect(isReadOnly()).toBe(true);
    apply({ type: 'token/move', id: 't1', x: 99, y: 99 });
    apply({ type: 'wall/add', wall: { id: 'w1', mapId: 'm1', a: { x: 0, y: 0 }, b: { x: 1, y: 1 } } });
    apply({ type: 'roll/log', entry: { id: 'r1', total: 20 } });
    apply({ type: 'journal/set', journal: [{ id: 'j1', title: 'Brief' }] });
    expect(getState().tokens.t1.x).toBe(10);
    expect(getState().walls.w1).toBeUndefined();
    expect(getState().journal).toEqual([]);
    expect(sent).toEqual([]);
  });

  it('DM-Marker gehen nicht an die Senke (nichts wird gespeichert)', () => {
    apply({ type: 'marker/add', marker: { id: 'mk1', mapId: 'm1', entries: [] } });
    expect(sunk).toEqual([]);
    expect(getState().markers.mk1).toBeUndefined();
  });

  it('meldet das Verwerfen (gedrosselt) als Hinweis', () => {
    expect(notices.length).toBe(1);
    expect(notices[0]).toMatch(/Abgeschlossen/);
  });

  it('Messen und Pings bleiben erlaubt', () => {
    apply({ type: 'ruler/set', ruler: { from: { x: 0, y: 0 }, to: { x: 5, y: 5 } } });
    expect(getState().ruler).toBeTruthy();
    expect(sent.map((o) => o.type)).toEqual(['ruler/set']);
  });

  it('Rückgängig macht nichts', () => {
    undo();
    expect(sent).toEqual([]);
  });

  it('Änderungen der Spielleitung kommen weiter an', () => {
    applyRemote({ type: 'token/move', id: 't1', x: 42, y: 7 });
    expect(getState().tokens.t1.x).toBe(42);
  });

  it('Karten lokal ansehen: auch versteckte, ohne den Tisch zu ändern', () => {
    viewMapLocally('m2');
    expect(getState().activeMapId).toBe('m2');
    expect(getState().maps.m2.playerVisible).toBe(false);
    expect(sent).toEqual([]);
    viewMapLocally('gibt-es-nicht');
    expect(getState().activeMapId).toBe('m2');
  });
});
