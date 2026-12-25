// Spieltisch im Hintergrund (nur Desktop-App, nur Spielleitung, nur Cloud):
// lädt den Stand einer Kampagne, ohne dass ihr Spieltisch offen ist, führt
// eine Aufgabe darauf aus (Karte von Claude einspielen, Karte für Claude
// holen), wartet, bis alles gespeichert ist, und räumt wieder ab.
//
// Geht nur, wenn gerade kein Spieltisch offen ist — den Spieltisch-Zustand gibt
// es nur einmal (state/storeLock.js) — und nicht im LAN-Direkt-Modus: dort lebt
// der Kartenstand auf dem Rechner der Spielleitung, nicht in der Cloud.
import { supabase } from '../../../../core/supabase/client';
import { applyRemote, connectMarkerSink, connectSync, getState, resetState } from '../state/store';
import { setSession } from '../state/actions';
import { SupabaseAdapter } from '../sync/SupabaseAdapter';
import { MarkerSync } from '../sync/markerSync';
import { claimStore, releaseStore, storeOwner } from '../state/storeLock';
import { getConnectionMode } from './vttPrefs';

export const BACKGROUND = 'hintergrund';
const CONVERGE_WAIT_MS = 8000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Kann NerdShelf Karten ohne offenen Spieltisch einspielen (Cloud-Modus)? */
export const backgroundPossible = () => getConnectionMode() !== 'relay';

/** Ist der Spieltisch-Zustand gerade frei (kein Spieltisch offen, nichts im Hintergrund)? */
export const tableFree = () => storeOwner() === null;

/**
 * @param {{ campaignId: string, userId: string, edition?: string, name?: string }} who
 * @param {() => Promise<any>} task  läuft mit geladenem Stand der Kampagne
 * @returns {Promise<{ busy: true } | { value: any }>}
 *          busy: Spieltisch-Zustand belegt (später noch einmal versuchen)
 */
export async function withBackgroundTable({ campaignId, userId, edition, name }, task) {
  if (!backgroundPossible()) throw new Error('Im LAN-Direkt-Modus geht das nur bei offenem Spieltisch.');
  if (!campaignId || !userId) throw new Error('Kampagne oder Anmeldung fehlt.');
  if (!claimStore(BACKGROUND)) return { busy: true };
  let adapter = null;
  let markers = null;
  let offMarkers = null;
  let saved;
  try {
    resetState();
    setSession({ userId, role: 'dm', realGM: true, name: name || 'DM', campaignId, edition: edition || '5e' });
    adapter = new SupabaseAdapter({ supabase, campaignId, userId });
    markers = new MarkerSync({ supabase, campaignId, getMarkers: () => getState().markers, onOp: applyRemote });
    offMarkers = connectMarkerSink((op) => markers.send(op));
    await connectSync(adapter);
    // Erst weitermachen, wenn kein zweiter Snapshot mehr dazwischenfunkt.
    await Promise.all([markers.connect(), Promise.race([adapter.converged, sleep(CONVERGE_WAIT_MS)])]);
    const value = await task();
    return { value };
  } finally {
    try { saved = (await adapter?.drain()) !== false; } catch { saved = false; }
    try { await markers?.drain(); } catch { /* gemeldet */ }
    offMarkers?.();
    markers?.disconnect();
    adapter?.disconnect();
    resetState();
    releaseStore(BACKGROUND);
    if (!saved) console.warn('[vtt] Spieltisch im Hintergrund: nicht alles rechtzeitig gespeichert');
  }
}
