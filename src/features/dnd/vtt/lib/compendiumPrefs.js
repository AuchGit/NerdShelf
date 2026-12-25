// Favoriten und „Zuletzt benutzt" des Kompendiums.
//
// Favoriten gehören zum Konto (wandern über user_settings auf jedes Gerät),
// „Zuletzt benutzt" beschreibt die Arbeit an diesem Gerät und bleibt lokal.
import { useSyncExternalStore } from 'react';
import { markSettingsDirty, onRemoteSettings } from '../../../../shared/settings/syncedSettings';

export const FAVORITES_KEY = 'nerdshelf:compendiumFavorites';
const RECENT_KEY = 'nerdshelf:compendiumRecent';
const RECENT_MAX = 15;

const listeners = new Set();
const emit = () => { for (const fn of listeners) fn(); };
const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

function read(key) {
  try {
    const v = JSON.parse(localStorage.getItem(key) || '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch { return {}; }
}

// Schnappschüsse je Art, damit useSyncExternalStore stabile Werte bekommt.
let favCache = null;
let recentCache = null;
const favorites = () => (favCache ||= read(FAVORITES_KEY));
const recent = () => (recentCache ||= read(RECENT_KEY));

onRemoteSettings(FAVORITES_KEY, () => { favCache = null; setCache.clear(); emit(); });

const setCache = new Map();
function favSet(kind) {
  const list = favorites()[kind];
  let hit = setCache.get(kind);
  if (!hit || hit.list !== list) { hit = { list, set: new Set(Array.isArray(list) ? list : []) }; setCache.set(kind, hit); }
  return hit.set;
}
const EMPTY = [];
const recentList = (kind) => (Array.isArray(recent()[kind]) ? recent()[kind] : EMPTY);

export function toggleFavorite(kind, key) {
  const all = { ...favorites() };
  const cur = Array.isArray(all[kind]) ? all[kind] : [];
  all[kind] = cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key];
  try { localStorage.setItem(FAVORITES_KEY, JSON.stringify(all)); } catch { /* voll — dann eben nur jetzt */ }
  favCache = all;
  markSettingsDirty();
  emit();
}

export function pushRecent(kind, key) {
  const all = { ...recent() };
  const cur = Array.isArray(all[kind]) ? all[kind] : [];
  all[kind] = [key, ...cur.filter((k) => k !== key)].slice(0, RECENT_MAX);
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(all)); } catch { /* egal */ }
  recentCache = all;
  emit();
}

/** Set der Favoriten-Schlüssel einer Art. */
export const useCompendiumFavorites = (kind) => useSyncExternalStore(subscribe, () => favSet(kind));
/** Zuletzt benutzte Schlüssel einer Art, neueste zuerst. */
export const useCompendiumRecent = (kind) => useSyncExternalStore(subscribe, () => recentList(kind));
