// Wer benutzt gerade den Spieltisch-Zustand (state/store.js)? Es gibt ihn nur
// einmal: entweder der offene Spieltisch ('vtt') oder ein Spieltisch im
// Hintergrund, der eine Karte von Claude einspielt ('hintergrund').
import { useSyncExternalStore } from 'react';

let owner = null;
const listeners = new Set();
const notify = () => listeners.forEach((fn) => fn());

export const storeOwner = () => owner;

/** Belegen; false, wenn schon jemand anderes ihn hat. */
export function claimStore(who) {
  if (owner && owner !== who) return false;
  if (owner !== who) { owner = who; notify(); }
  return true;
}

export function releaseStore(who) {
  if (owner !== who) return;
  owner = null;
  notify();
}

export function subscribeStoreLock(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Wer den Zustand gerade hält (null = niemand), als React-Hook. */
export function useStoreOwner() {
  return useSyncExternalStore(subscribeStoreLock, storeOwner, () => null);
}
