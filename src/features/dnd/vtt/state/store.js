// Central VTT store. Single source of truth for the whole feature.
//
// Design goals:
//   - Renderer-agnostic: holds plain data, no Pixi references. The Pixi
//     renderer SUBSCRIBES and reconciles; React panels subscribe via hooks.
//   - High-frequency-safe: token drags fire many updates/sec. We use a tiny
//     external store (useSyncExternalStore) so only components selecting the
//     changed slice re-render — the canvas doesn't go through React at all.
//   - Sync-transparent: every mutation goes through `apply(op)`. Local writes
//     apply the op AND hand it to the SyncAdapter to broadcast; inbound ops
//     from the adapter call `applyRemote(op)` (same reducer, no re-broadcast).
//     UI never knows whether it's local or networked.

import { ROLES, PING_TTL_MS } from '../lib/constants';
import { segmentsIntersect } from '../lib/visibility';

// When a token moves across a "see-through" loop wall, it flips inside↔outside
// (came from outside → counts as inside, and vice versa). Odd number of wall
// crossings on the move segment = toggle. `inside` stays undefined until the
// token first crosses such a wall (then geometry no longer matters; the manual
// token-context toggle can still override). Returns the new inside value.
function nextInside(t, nx, ny, wallsMap) {
  let crossings = 0;
  for (const id in wallsMap) {
    const w = wallsMap[id];
    if (!w.seeThrough || w.mapId !== t.mapId) continue;
    if ((w.level || null) !== (t.level || null)) continue;
    if (segmentsIntersect({ x: t.x, y: t.y }, { x: nx, y: ny }, w.a, w.b)) crossings++;
  }
  if (crossings % 2 === 1) return !t.inside; // undefined → true (outside → inside)
  return t.inside;
}

let state = freshState();
const listeners = new Set();
let adapter = null; // set via connectSync()
// DM-Marker-Ops gehen NICHT an den Transport (Broadcast/Relay erreichen alle
// Spieler), sondern an diese Senke (sync/markerSync.js → DM-only-Tabelle).
let markerSink = null;
export const isDmOnlyOp = (t) => typeof t === 'string' && t.startsWith('marker/');
export function connectMarkerSink(fn) {
  markerSink = fn;
  return () => { if (markerSink === fn) markerSink = null; };
}
function sendOp(op) {
  if (isDmOnlyOp(op.type)) { markerSink?.(op); return; }
  adapter?.send(op);
}

function freshState() {
  return {
    session: { userId: 'local-dm', role: ROLES.DM, name: 'DM' },
    maps: {},          // id -> map { id, name, imageUrl, width, height, grid }
    activeMapId: null,
    tokens: {},        // id -> token
    zones: {},         // id -> zone
    walls: {},         // id -> wall { id, mapId, a:{x,y}, b:{x,y}, kind, level }
    transitions: {},   // id -> { id, mapId, level, col, row, toLevel, kind } (stairs/ladder)
    lights: {},        // id -> { id, mapId, level, x, y, brightFt, dimFt, color, enabled }
    fog: {},           // mapId -> { stamps: [{poly, mode:'reveal'|'hide'}, …] }  (ordered manual fog)
    initiative: { order: [], activeIndex: 0, round: 1, active: false }, // entries: {id, tokenId, name, value}
    journal: [],       // persisted handouts: [{id, title, imageUrl, imagePath, body, createdAt}]
    presentedHandout: null, // id of the handout the DM is currently showing to everyone
    // DM-Marker: Sammlungen pro Ort (Notizen, Würfe, Briefe, Items, NPCs).
    // NUR beim DM — laufen nie über den gemeinsamen Transport (siehe sendOp),
    // stehen in keinem Snapshot und kommen über sync/markerSync.js aus einer
    // Tabelle, die nur der DM lesen darf. Spieler sehen höchstens die
    // freigegebene Stecknadel (map.pins).
    markers: {},       // id -> marker (lib/markers.js)
    itemOffer: null,   // DM zeigt ein Item: {id, item, mode:'one'|'each', to:null|[charId], takenBy:[], claims:[]} (synct, transient)
    // DM gibt Items direkt: [{id, item, characterId, at}] — synct und (mit Spalte
    // campaign_state.gifts) persistiert. Eingetragen wird vom Client des Spielers
    // in den EIGENEN Charakter, auch wenn er erst später an den Tisch kommt.
    gifts: [],
    giftsDone: [],     // transient: ids, die ein Spieler-Client schon eingetragen hat (gift/done)
    giftAsk: 0,        // transient: ein Spieler ist dazugekommen und fragt nach offenen Geschenken
    paused: false,     // DM froze the session: players can't move/act (synced)
    pings: [],         // transient {id, x, y, mapId, color, at}
    rollRequest: null, // DM fordert einen Wurf an: {id, characterIds:[], ability, kind:'save'|'check', dc, ts} (synct, transient)
    rollLog: [],       // Würfelprotokoll {id, ts, userId, name, portrait, label, formula, mode, total, dice[]} (synct + persistiert, letzte 100)
    ruler: null,       // transient {from:{x,y}, to:{x,y}} while measuring
    ui: { tool: 'select', selectedTokenId: null, selectedTokenIds: [], selectedZoneId: null, selectedWallId: null, zoneType: 'circle', zoneColor: '#ff5252', wallKind: 'both', doorDouble: false, activeLevel: null, transitionKind: 'stairs', transitionTarget: null, selectedTransitionId: null, selectedLightId: null, viewedMapId: null, fogBrushCells: 1.5, lightMode: 'light', darkBrushCells: 2, pendingWallChain: null,
      lightDefaults: { brightFt: 20, dimFt: 40, color: '#ffd9a0', heightFt: 0 },
      zoneParams: { radiusFt: 20, sideFt: 15, lengthFt: 30, widthFt: 5, directionDeg: 0 },
      terrainSelection: [], terrainHeightFt: 5, terrainVisible: true, terrainKind: 'climb',
      selectedTerrainId: null, terrainEdgeEdit: false,
      // Targeting flow (action/spell range + target picking). Architecture for
      // the future rules layer: { originTokenId, rangeFt, area, targets:[id], label }.
      targeting: null },
  };
}

// ---- subscription plumbing -------------------------------------------------
export function getState() { return state; }
// Dev/debug convenience: inspect live state from the console (window.__vtt()).
if (typeof window !== 'undefined') window.__vtt = getState;
export function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function emit() { state = { ...state }; listeners.forEach((fn) => fn()); }

// Leerer Stand ohne Verbindung — nach einem Spieltisch im Hintergrund, damit
// der nächste Spieltisch nicht kurz den fremden Stand zeigt.
export function resetState() {
  if (adapter) adapter.onMessage(() => {});
  adapter = null;
  markerSink = null;
  state = freshState();
  undoStack = []; redoStack = []; undoGroup = null; updateRun = [];
  versions.walls++; versions.lights++; versions.maps++;
  emit();
}

// ---- sync wiring -----------------------------------------------------------
// On connect we run a snapshot handshake so a LATE JOINER gets current state:
// the new client broadcasts `__reqState`; any existing peer replies with a full
// `__snapshot`. This mirrors how the SupabaseAdapter will hydrate from the DB
// (an existing player opening their tab after the DM set up the table).
export function connectSync(a) {
  adapter = a;
  adapter.onMessage((op) => {
    if (op.type === '__reqState') { adapter.send({ type: '__snapshot', snapshot: serialize() }); return; }
    if (op.type === '__snapshot') { hydrate(op.snapshot); return; }
    applyRemote(op);
  });
  const r = adapter.connect?.();
  adapter.send({ type: '__reqState' });
  return r;
}

// Push a full snapshot to the transport for durable persistence (relay mode:
// the host relay caches it to disk so state survives everyone disconnecting).
// No-op/harmless on Supabase (the DB is already the source of truth).
export function persistSnapshot() {
  adapter?.send({ type: '__persist', snapshot: serialize() });
}

// Serializable shared state (everything except client-local session/ui/transient).
// Bewusst OHNE markers: ein Snapshot geht an alle Peers bzw. an den Relay.
function serialize() {
  return {
    maps: state.maps,
    activeMapId: state.activeMapId,
    tokens: state.tokens,
    zones: state.zones,
    walls: state.walls,
    transitions: state.transitions,
    lights: state.lights,
    fog: state.fog,
    initiative: state.initiative,
    journal: state.journal,
    presentedHandout: state.presentedHandout,
    paused: state.paused,
    rollLog: state.rollLog,
    gifts: state.gifts,
  };
}

function hydrate(snap) {
  if (!snap) return;
  versions.walls++; versions.lights++; versions.maps++; // full replace → all caches stale
  state.maps = snap.maps || {};
  state.activeMapId = snap.activeMapId || null;
  state.tokens = snap.tokens || {};
  state.zones = snap.zones || {};
  state.walls = snap.walls || {};
  state.transitions = snap.transitions || {};
  state.lights = snap.lights || {};
  state.fog = snap.fog || {};
  state.initiative = snap.initiative || state.initiative;
  state.journal = snap.journal || [];
  state.presentedHandout = snap.presentedHandout || null;
  state.paused = !!snap.paused;
  // Würfelprotokoll: aus dem Snapshot (persistiert in campaign_state) —
  // fällt der Snapshot ohne Log aus, bleibt der lokale Stand erhalten.
  if (Array.isArray(snap.rollLog)) state.rollLog = snap.rollLog;
  if (Array.isArray(snap.gifts)) state.gifts = snap.gifts;
  if (snap.announcedRelayUrl !== undefined) state.ui = { ...state.ui, announcedRelayUrl: snap.announcedRelayUrl };
  // Für wen der Stand geladen ist: Wer automatisch etwas in den Spieltisch
  // einspielt (Karten von Claude), wartet darauf — sonst überschriebe der
  // eintreffende Snapshot die Änderung bzw. sie landete in der falschen Kampagne.
  state.ui = { ...state.ui, hydratedFor: state.session.campaignId || null };
  emit();
}

// ---- undo (Ctrl+Z) ----------------------------------------------------------
// Before each local mutation we capture its inverse (read from the CURRENT
// state) and push it on a stack. undo() applies the inverse like a normal op,
// so it broadcasts/persists and every client converges. Consecutive drags of
// the same token collapse to one entry.
let undoStack = [];
let redoStack = [];
let applyingHistory = false;
// Mehrteilige Aktionen (z.B. Tür in eine Wand setzen = Wand teilen + Tür
// anlegen) landen über transact() als EIN Undo-Schritt im Verlauf.
let undoGroup = null;
// Zusammenhängende Update-Einträge oben auf dem Stack (für das Zusammenfassen
// von Drags — auch mehrerer gleichzeitig gezogener Objekte, z.B. verschweißte
// Wand-Endpunkte, die sich abwechseln).
let updateRun = []; // [{ inv, at }]
const UPDATE_COLLAPSE_MS = 1500;

function inverseOf(op) {
  const st = state;
  switch (op.type) {
    case 'token/add':    return { type: 'token/remove', id: op.token.id };
    case 'token/remove': return st.tokens[op.id] ? { type: 'token/add', token: st.tokens[op.id] } : null;
    case 'token/update': return st.tokens[op.id] ? { type: 'token/update', id: op.id, patch: pick(st.tokens[op.id], op.patch) } : null;
    case 'token/move':   return st.tokens[op.id] ? { type: 'token/move', id: op.id, x: st.tokens[op.id].x, y: st.tokens[op.id].y } : null;
    case 'zone/add':     return { type: 'zone/remove', id: op.zone.id };
    case 'zone/remove':  return st.zones[op.id] ? { type: 'zone/add', zone: st.zones[op.id] } : null;
    case 'zone/update':  return st.zones[op.id] ? { type: 'zone/update', id: op.id, patch: pick(st.zones[op.id], op.patch) } : null;
    case 'wall/add':     return { type: 'wall/remove', id: op.wall.id };
    case 'wall/remove':  return st.walls[op.id] ? { type: 'wall/add', wall: st.walls[op.id] } : null;
    case 'wall/update':  return st.walls[op.id] ? { type: 'wall/update', id: op.id, patch: pick(st.walls[op.id], op.patch) } : null;
    case 'transition/add':    return { type: 'transition/remove', id: op.transition.id };
    case 'transition/remove': return st.transitions[op.id] ? { type: 'transition/add', transition: st.transitions[op.id] } : null;
    case 'transition/update': return st.transitions[op.id] ? { type: 'transition/update', id: op.id, patch: pick(st.transitions[op.id], op.patch) } : null;
    case 'light/add':    return { type: 'light/remove', id: op.light.id };
    case 'light/remove': return st.lights[op.id] ? { type: 'light/add', light: st.lights[op.id] } : null;
    case 'light/update': return st.lights[op.id] ? { type: 'light/update', id: op.id, patch: pick(st.lights[op.id], op.patch) } : null;
    case 'map/update':   return st.maps[op.id] ? { type: 'map/update', id: op.id, patch: pick(st.maps[op.id], op.patch) } : null;
    case 'marker/add':    return { type: 'marker/remove', id: op.marker.id };
    case 'marker/remove': return st.markers[op.id] ? { type: 'marker/add', marker: st.markers[op.id] } : null;
    case 'marker/update': return st.markers[op.id] ? { type: 'marker/update', id: op.id, patch: pick(st.markers[op.id], op.patch) } : null;
    case 'initiative/set': return { type: 'initiative/set', initiative: st.initiative };
    default: return null; // addMany / fog / map-add / setActive / ui: not undoable
  }
}
function pick(obj, patch) { const o = {}; for (const k in patch) o[k] = obj[k]; return o; }

function pushUndo(op) {
  if (applyingHistory) return;
  // Collapse a run of token moves (a drag) into one undo entry.
  if (op.type === 'token/move') {
    const last = undoStack[undoStack.length - 1];
    if (!undoGroup && last && last.type === 'token/move' && last.id === op.id) return;
  }
  // Ebenso einen Lauf gleichartiger Updates desselben Objekts (Licht ziehen,
  // Wand-Endpunkt ziehen, Mausrad-Größe …): sonst füllte EIN Drag den ganzen
  // Verlauf und Strg+Z nähme nur den letzten Mausschritt zurück.
  const now = Date.now();
  const isUpdate = op.type.endsWith('/update') && !!op.patch;
  if (!undoGroup && isUpdate) {
    const keys = Object.keys(op.patch);
    const hit = updateRun.find((u) => u.inv.type === op.type && u.inv.id === op.id
      && now - u.at < UPDATE_COLLAPSE_MS && keys.every((k) => k in u.inv.patch));
    if (hit) { hit.at = now; return; }
  }
  const inv = inverseOf(op);
  if (!inv) return;
  if (undoGroup) { undoGroup.push(inv); return; }
  undoStack.push(inv);
  if (isUpdate) { updateRun.push({ inv, at: now }); if (updateRun.length > 16) updateRun.shift(); }
  else updateRun = [];
  redoStack = []; // a fresh edit invalidates the redo branch
  if (undoStack.length > 100) undoStack.shift();
}

// Führt `fn` aus; alle darin per apply() gemachten Änderungen sind danach EIN
// Undo-Schritt. Verschachtelt sich (innere transact-Aufrufe zählen zur äußeren).
export function transact(fn) {
  if (undoGroup || applyingHistory) return fn();
  undoGroup = [];
  try { return fn(); }
  finally {
    const g = undoGroup;
    undoGroup = null;
    if (g.length) {
      undoStack.push(g.length === 1 ? g[0] : { type: '__group', ops: g });
      updateRun = [];
      redoStack = [];
      if (undoStack.length > 100) undoStack.shift();
    }
  }
}

// Einen Verlaufs-Eintrag anwenden (auch Gruppen, rückwärts) und den Eintrag
// für die Gegenrichtung liefern (Inverse jeweils VOR dem Anwenden gelesen).
function applyHistoryEntry(entry) {
  if (entry.type === '__group') {
    const back = [];
    for (let i = entry.ops.length - 1; i >= 0; i--) {
      const inv = applyHistoryEntry(entry.ops[i]);
      if (inv) back.push(inv);
    }
    return back.length ? { type: '__group', ops: back } : null;
  }
  const inv = inverseOf(entry);
  noteEdit(entry);
  reduce(entry);
  sendOp(entry);
  return inv;
}

export function undo() {
  if (state.session.readOnly) return;
  const entry = undoStack.pop();
  if (!entry) return;
  updateRun = [];
  let redoEntry;
  applyingHistory = true;
  try { redoEntry = applyHistoryEntry(entry); emit(); }
  finally { applyingHistory = false; }
  if (redoEntry) { redoStack.push(redoEntry); if (redoStack.length > 100) redoStack.shift(); }
}

export function redo() {
  if (state.session.readOnly) return;
  const entry = redoStack.pop();
  if (!entry) return;
  updateRun = [];
  let undoEntry;
  applyingHistory = true;
  try { undoEntry = applyHistoryEntry(entry); emit(); }
  finally { applyingHistory = false; }
  if (undoEntry) undoStack.push(undoEntry);
}

// Local mutation entry point: apply + broadcast.
// When did WE last move a token locally? The postgres_changes backstop echoes
// our own (possibly slightly stale) position back as a token/add or token/move;
// applying it yanks the token backwards mid-WASD/drag. Broadcasts already keep
// peers live, so we ignore the DB echo's POSITION for a token we just moved.
const _localMoveAt = new Map();
const LOCAL_MOVE_GUARD_MS = 2500;
// Same idea for light on/off: a player toggle is optimistic + an RPC; the
// DB/broadcast echo can arrive with the PRE-toggle value and revert it (the
// light "springs back" / needs several clicks). Ignore stale enabled echoes for
// a light we just toggled.
const _localLightAt = new Map();
const LOCAL_LIGHT_GUARD_MS = 2000;
// Same again for door/window open/closed: a player toggle is optimistic + an
// RPC (the wall write itself is GM-only under RLS), so the DB/broadcast echo can
// arrive with the PRE-toggle `open` and revert it (door "springs back" / needs
// two clicks). Ignore a stale `open` echo for a wall we just toggled.
const _localWallAt = new Map();
const LOCAL_WALL_GUARD_MS = 2000;

// Nur ansehen (abgeschlossene Kampagne, session.readOnly): gemeinsame Änderungen
// werden hier zentral verworfen — weder lokal angewandt noch gesendet. Messen
// und Pings bleiben erlaubt (sie ändern nichts am Tisch).
const READ_ONLY_ALLOWED = new Set(['ruler/set', 'ping/add', 'ping/expire']);
let _readOnlyNoticeAt = 0;
let readOnlyNotice = null; // (text) => void — setzt actions.js (Toast)
export function setReadOnlyNotice(fn) { readOnlyNotice = fn; }
export function isReadOnly() { return !!state.session.readOnly; }
function blockedByReadOnly(op) {
  if (!state.session.readOnly || READ_ONLY_ALLOWED.has(op.type)) return false;
  const now = Date.now();
  if (now - _readOnlyNoticeAt > 3000) {
    _readOnlyNoticeAt = now;
    readOnlyNotice?.('Abgeschlossene Kampagne — du kannst alles ansehen, aber nichts ändern.');
  }
  return true;
}

// Geschenk-Liste: schreibt nur der DM. Eine DB-Rückmeldung, die kurz nach der
// eigenen Änderung eintrifft, ist dafür veraltet (sonst verschwände ein
// gerade abgelegtes Geschenk wieder).
let _localGiftsAt = 0;

export function apply(op) {
  if (blockedByReadOnly(op)) return;
  pushUndo(op);
  noteEdit(op);
  if (op.type === 'gifts/set') _localGiftsAt = Date.now();
  if (op.type === 'token/move') _localMoveAt.set(op.id, Date.now());
  if (op.type === 'light/update' && op.patch && 'enabled' in op.patch) _localLightAt.set(op.id, Date.now());
  if (op.type === 'wall/update' && op.patch && 'open' in op.patch) _localWallAt.set(op.id, Date.now());
  reduce(op);
  emit();
  sendOp(op);
}

// Inbound from a peer / backstop: apply only, never re-broadcast (avoids echo
// loops). Position from a token echo is dropped if WE moved that token just now.
export function applyRemote(op) {
  if (!op || !op.type) return;
  // Marker kommen nur aus der DM-Marker-Synchronisation (__marker), nie über
  // den gemeinsamen Transport — ein fremder Client kann keine unterschieben.
  if (isDmOnlyOp(op.type) && !op.__marker) return;
  // Pings: mit der EIGENEN Uhr neu stempeln (die Uhren der Clients laufen nicht
  // synchron — mit fremdem Zeitstempel startete die Animation mitten drin oder
  // gar nicht) und lokal auslaufen lassen.
  if (op.type === 'ping/add') {
    const p = op.ping;
    if (!p || state.pings.some((q) => q.id === p.id)) return;
    op = { ...op, ping: { ...p, at: Date.now() } };
    setTimeout(() => applyLocal({ type: 'ping/expire', id: p.id }), p.ttl || PING_TTL_MS);
  }
  const recent = (id) => (Date.now() - (_localMoveAt.get(id) || 0)) < LOCAL_MOVE_GUARD_MS;
  if (op.type === 'token/move' && recent(op.id)) return; // our own stale echo
  if (op.type === 'token/add' && op.token && recent(op.token.id)) {
    // Keep everything the backstop refreshed EXCEPT the position we own locally.
    const { x, y, ...rest } = op.token; void x; void y;
    op = { ...op, token: rest };
  }
  // Drop a stale `enabled` echo for a light we just switched (keep other fields).
  if (op.type === 'light/update' && op.patch && 'enabled' in op.patch
    && (Date.now() - (_localLightAt.get(op.id) || 0)) < LOCAL_LIGHT_GUARD_MS) {
    const { enabled, ...rest } = op.patch; void enabled;
    if (!Object.keys(rest).length) return;
    op = { ...op, patch: rest };
  }
  // Drop a stale `open` echo for a door/window we just toggled (keep other edits).
  if (op.type === 'wall/update' && op.patch && 'open' in op.patch
    && (Date.now() - (_localWallAt.get(op.id) || 0)) < LOCAL_WALL_GUARD_MS) {
    const { open, ...rest } = op.patch; void open;
    if (!Object.keys(rest).length) return;
    op = { ...op, patch: rest };
  }
  // DB-Rückmeldung (postgres_changes): Felder, die gerade erst per Op geändert
  // wurden, behalten ihren aktuellen Wert (die Rückmeldung ist dafür veraltet);
  // die jüngste Rückmeldung wird nach dem Schutzfenster noch einmal abgeglichen.
  // Ops von Peers (Broadcast) sind dagegen frisch und markieren ihre Felder.
  if (op.type === 'gifts/set' && op.__db && Date.now() - _localGiftsAt < EDIT_GUARD_MS) return;
  if (op.__db) op = guardDbEcho(op);
  else noteEdit(op);
  // Nichts geändert (typisch: die Rückmeldung der EIGENEN Schreibaktion) →
  // kein emit, keine Versions-Erhöhung, kein Neuaufbau der Licht-/Sicht-Caches.
  if (isNoop(op)) return;
  reduce(op);
  emit();
}

// ---- Echo-Schutz & No-Op-Erkennung ----------------------------------------
const ENTITY = { token: 'tokens', wall: 'walls', light: 'lights', zone: 'zones', transition: 'transitions', map: 'maps', marker: 'markers' };
const EDIT_GUARD_MS = 2500;
const _editAt = new Map();   // `${kind}:${id}` -> Map(feld -> zeitpunkt)
const _deferred = new Map(); // `${kind}:${id}` -> timer der Wiedervorlage

function opParts(type) {
  const i = type.indexOf('/');
  return i < 0 ? [type, ''] : [type.slice(0, i), type.slice(i + 1)];
}

// Merkt sich, welche Felder eines Objekts gerade per Op geändert wurden.
function noteEdit(op) {
  const [kind, verb] = opParts(op.type);
  if (!ENTITY[kind]) return;
  let id; let fields;
  if (verb === 'update' && op.patch) { id = op.id; fields = Object.keys(op.patch); }
  else if (verb === 'move') { id = op.id; fields = ['x', 'y']; }
  else if (verb === 'setGrid') { id = op.mapId; fields = ['grid']; }
  else return;
  const key = `${kind}:${id}`;
  let m = _editAt.get(key);
  if (!m) {
    m = new Map();
    _editAt.set(key, m);
    if (_editAt.size > 2000) _editAt.delete(_editAt.keys().next().value);
  }
  const now = Date.now();
  for (const f of fields) m.set(f, now);
}

function guardDbEcho(op) {
  const [kind, verb] = opParts(op.type);
  if (verb !== 'add' || !ENTITY[kind]) return op;
  const ent = op[kind];
  if (!ent || ent.id == null) return op;
  const key = `${kind}:${ent.id}`;
  const edits = _editAt.get(key);
  const cur = state[ENTITY[kind]][ent.id];
  if (!edits || !cur) return op;
  const now = Date.now();
  let guarded = null;
  let until = 0;
  for (const [f, ts] of edits) {
    if (now - ts >= EDIT_GUARD_MS || !(f in ent)) continue;
    (guarded ||= {})[f] = cur[f];
    until = Math.max(until, ts + EDIT_GUARD_MS);
  }
  if (!guarded) return op;
  clearTimeout(_deferred.get(key));
  const timer = setTimeout(() => {
    if (_deferred.get(key) !== timer) return;
    _deferred.delete(key);
    applyRemote(op);
  }, until - now + 30);
  _deferred.set(key, timer);
  return { ...op, [kind]: { ...ent, ...guarded } };
}

// Strukturvergleich für Sync-Daten: null ≙ undefined (DB-Zeilen tragen leere
// Spalten als null), Zahlen mit Toleranz (real-Spalten kommen als float4 zurück).
function same(a, b) {
  if (a === b) return true;
  if (a == null || b == null) return a == null && b == null;
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b));
  if (typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!same(a[i], b[i])) return false;
    return true;
  }
  for (const k in a) if (!same(a[k], b[k])) return false;
  for (const k in b) if (!(k in a) && b[k] != null) return false;
  return true;
}

function isNoop(op) {
  const [kind, verb] = opParts(op.type);
  const coll = ENTITY[kind];
  if (coll) {
    const all = state[coll];
    switch (verb) {
      case 'add': {
        const ent = op[kind];
        const cur = ent && all[ent.id];
        if (!cur) return false;
        // token/add führt nur gesetzte Felder zusammen (siehe Reducer).
        if (kind === 'token') { for (const k in ent) if (ent[k] != null && !same(cur[k], ent[k])) return false; return true; }
        return same(cur, ent);
      }
      case 'update': {
        const cur = all[op.id];
        if (!cur) return true; // Reducer ignoriert unbekannte Objekte ohnehin
        for (const k in op.patch || {}) if (!same(cur[k], op.patch[k])) return false;
        return true;
      }
      case 'move': { const cur = all[op.id]; return !cur || (cur.x === op.x && cur.y === op.y); }
      case 'remove': return !all[op.id];
      case 'setGrid': { const cur = all[op.mapId]; return !cur || same(cur.grid, { ...cur.grid, ...op.grid }); }
      default: return false;
    }
  }
  switch (op.type) {
    case 'initiative/set': return same(state.initiative, op.initiative);
    case 'journal/set': return same(state.journal, op.journal || []);
    case 'gifts/set': return same(state.gifts, op.gifts || []);
    case 'handout/present': return (state.presentedHandout || null) === (op.id || null);
    case 'session/pause': return state.paused === !!op.paused;
    case 'relay/announce': return (state.ui.announcedRelayUrl || null) === (op.url || null);
    case 'fog/reveal':
    case 'fog/hide': return !!op.id && (state.fog[op.mapId]?.stamps || []).some((st) => st.id === op.id);
    default: return false;
  }
}

// ---- change counters --------------------------------------------------------
// Coarse per-domain versions, bumped by every op (local AND remote) that can
// affect the expensive renderer derivations (vision polygons, wall graphs,
// light field). Renderers key their caches off these instead of hashing whole
// collections every frame.
export const versions = { walls: 0, lights: 0, maps: 0 };

function bumpVersions(op) {
  const t = op.type;
  if (t.startsWith('wall/')) { versions.walls++; return; }
  if (t.startsWith('light/')) { versions.lights++; return; }
  if (t.startsWith('map/')) { versions.maps++; return; }
  // Luminous tokens are light sources: (un)light/resize/add/remove re-lights.
  // token/move bumpt bewusst NICHT: die Positionen leuchtender Tokens stehen
  // explizit in der Licht-Revision des Renderers (lumKey) — so bleibt die
  // statische Licht-Coverage über einen ganzen Drag/Glide cache-gültig statt
  // bei jedem 50ms-Move-Op komplett neu zu bauen.
  if (t === 'token/update' && op.patch && ('light' in op.patch || ('sizeCells' in op.patch && state.tokens[op.id]?.light))) versions.lights++;
  else if (t === 'token/add' && op.token?.light) versions.lights++;
  else if (t === 'token/remove' && state.tokens[op.id]?.light) versions.lights++;
}

// ---- the reducer -----------------------------------------------------------
// Ops are plain {type, ...payload}. Mutates `state` in place; emit() snapshots.
function reduce(op) {
  bumpVersions(op);
  switch (op.type) {
    case 'session/set':
      state.session = { ...state.session, ...op.session };
      break;

    case 'map/add':
      state.maps[op.map.id] = op.map;
      break;
    case 'map/update':
      if (state.maps[op.id]) state.maps[op.id] = { ...state.maps[op.id], ...op.patch };
      break;
    case 'map/setActive':
      state.activeMapId = op.mapId;
      // The active map is shown to the table, so it's player-visible by default.
      if (state.maps[op.mapId]) state.maps[op.mapId] = { ...state.maps[op.mapId], playerVisible: true };
      // DM aktiviert eine Karte → sie öffnet sich für ALLE sofort: die lokale
      // "gerade angeschaute" Auswahl wird zurückgesetzt, damit jeder Client der
      // neuen aktiven Karte folgt (Spieler können danach per Dropdown wieder
      // eine andere sichtbare Karte durchblättern).
      state.ui.viewedMapId = null;
      break;
    case 'map/viewLocal':
      // Nur ansehen (abgeschlossene Kampagne): eine Karte LOKAL öffnen — nur
      // über applyLocal, nie gesendet; ändert nichts an der Sichtbarkeit.
      if (state.maps[op.mapId]) { state.activeMapId = op.mapId; state.ui.viewedMapId = null; }
      break;
    case 'map/setGrid':
      if (state.maps[op.mapId]) {
        // New map object (not in-place) so React selectors (GridControls slider)
        // detect the change — the canvas reconciles regardless, but the controls
        // need a fresh reference to re-render.
        state.maps[op.mapId] = { ...state.maps[op.mapId], grid: { ...state.maps[op.mapId].grid, ...op.grid } };
      }
      break;
    case 'map/remove': {
      delete state.maps[op.id];
      delete state.fog[op.id];
      if (state.activeMapId === op.id) state.activeMapId = null;
      const onMap = (e) => e.mapId === op.id;
      for (const k in state.tokens) if (onMap(state.tokens[k])) delete state.tokens[k];
      for (const k in state.walls) if (onMap(state.walls[k])) delete state.walls[k];
      for (const k in state.zones) if (onMap(state.zones[k])) delete state.zones[k];
      for (const k in state.transitions) if (onMap(state.transitions[k])) delete state.transitions[k];
      for (const k in state.lights) if (onMap(state.lights[k])) delete state.lights[k];
      for (const k in state.markers) if (onMap(state.markers[k])) delete state.markers[k];
      break;
    }

    // DM-Marker (nur auf dem DM-Client vorhanden, siehe sendOp).
    case 'marker/set': // kompletter Stand aus der DM-Tabelle (Laden)
      state.markers = op.markers || {};
      break;
    case 'marker/add':
      state.markers[op.marker.id] = op.marker;
      break;
    case 'marker/update':
      if (state.markers[op.id]) state.markers[op.id] = { ...state.markers[op.id], ...op.patch };
      break;
    case 'marker/remove':
      delete state.markers[op.id];
      break;

    // DM zeigt ein Item (Karte mit „Nehmen"). Transient wie rollRequest.
    case 'itemOffer/set':
      state.itemOffer = op.offer || null;
      break;
    case 'itemOffer/claim': {
      // Ein Spieler möchte nehmen — entschieden wird auf dem DM-Client
      // (components/ItemOfferOverlay.jsx), damit ein Einzelstück nicht doppelt
      // vergeben wird. Hier nur vormerken.
      const o = state.itemOffer;
      if (!o || o.id !== op.offerId || !op.claim) break;
      if ((o.claims || []).some((c) => c.id === op.claim.id)) break;
      state.itemOffer = { ...o, claims: [...(o.claims || []), op.claim] };
      break;
    }

    case 'token/add': {
      // The realtime backstop re-adds a token from its DB row (e.g. after a
      // move). If any rich field came back null/undefined (statblock, image,
      // light, ac, …), keep the value we already have so re-selecting a token
      // doesn't lose its data.
      const ex = state.tokens[op.token.id];
      if (ex) {
        const merged = { ...ex };
        for (const k in op.token) if (op.token[k] != null) merged[k] = op.token[k];
        state.tokens[op.token.id] = merged;
      } else {
        state.tokens[op.token.id] = op.token;
      }
      break;
    }
    case 'token/update':
      if (state.tokens[op.id]) state.tokens[op.id] = { ...state.tokens[op.id], ...op.patch };
      break;
    case 'token/move': // hot path during drag
      if (state.tokens[op.id]) {
        const t = state.tokens[op.id];
        const inside = nextInside(t, op.x, op.y, state.walls);
        state.tokens[op.id] = inside === t.inside
          ? { ...t, x: op.x, y: op.y }
          : { ...t, x: op.x, y: op.y, inside };
      }
      break;
    case 'token/remove':
      delete state.tokens[op.id];
      break;

    case 'zone/add':
      state.zones[op.zone.id] = op.zone;
      break;
    case 'zone/update':
      if (state.zones[op.id]) state.zones[op.id] = { ...state.zones[op.id], ...op.patch };
      break;
    case 'zone/remove':
      delete state.zones[op.id];
      break;

    case 'wall/add':
      state.walls[op.wall.id] = op.wall;
      break;
    case 'wall/addMany':
      for (const w of op.walls) state.walls[w.id] = w;
      break;
    case 'wall/update':
      if (state.walls[op.id]) state.walls[op.id] = { ...state.walls[op.id], ...op.patch };
      break;
    case 'wall/remove':
      delete state.walls[op.id];
      break;
    case 'wall/removeMany': // z.B. Karte ersetzen: alle Wände einer Karte auf einmal
      for (const id of op.ids || []) delete state.walls[id];
      break;

    case 'transition/add':
      state.transitions[op.transition.id] = op.transition;
      break;
    case 'transition/update':
      if (state.transitions[op.id]) state.transitions[op.id] = { ...state.transitions[op.id], ...op.patch };
      break;
    case 'transition/remove':
      delete state.transitions[op.id];
      break;

    case 'light/add':
      state.lights[op.light.id] = op.light;
      break;
    case 'light/addMany':
      for (const lt of op.lights) state.lights[lt.id] = lt;
      break;
    case 'light/update':
      if (state.lights[op.id]) state.lights[op.id] = { ...state.lights[op.id], ...op.patch };
      break;
    case 'light/remove':
      delete state.lights[op.id];
      break;
    case 'light/removeMany':
      for (const id of op.ids || []) delete state.lights[id];
      break;

    // Manual fog = an ORDERED list of brush stamps; later strokes override
    // earlier ones (reveal erases a previous hide and vice-versa). The renderer
    // replays them into a bitmap mask.
    case 'fog/reveal':
    case 'fog/hide': {
      const f = state.fog[op.mapId] || { stamps: [] };
      const stamps = f.stamps || [];
      // Mit Stempel-Id: die DB-Rückmeldung desselben Stempels nicht doppelt
      // anhängen (sonst lag jeder Pinselstrich zweimal in der Liste und eine
      // verspätete Rückmeldung konnte ein späteres Verdecken wieder aufdecken).
      if (op.id && stamps.some((st) => st.id === op.id)) break;
      const stamp = { poly: op.polygon, mode: op.type === 'fog/hide' ? 'hide' : 'reveal' };
      if (op.id) stamp.id = op.id;
      state.fog[op.mapId] = { stamps: [...stamps, stamp] };
      break;
    }
    case 'fog/reset':
      state.fog[op.mapId] = { stamps: [] };
      break;

    case 'journal/set':
      state.journal = op.journal || [];
      break;
    case 'gifts/set':
      state.gifts = Array.isArray(op.gifts) ? op.gifts : [];
      break;
    case 'gift/done':
      if (op.id && !state.giftsDone.includes(op.id)) state.giftsDone = [...state.giftsDone, op.id].slice(-200);
      break;
    case 'gift/ask':
      state.giftAsk = Date.now();
      break;
    case 'handout/present':
      state.presentedHandout = op.id || null;
      break;
    case 'session/pause':
      state.paused = !!op.paused;
      break;
    case 'relay/announce':
      // GM published (or cleared) a direct-connection relay URL — players see a
      // one-click "join direct connection" prompt (handled in React).
      state.ui = { ...state.ui, announcedRelayUrl: op.url || null };
      break;
    case 'initiative/set':
      state.initiative = op.initiative;
      break;

    case 'rollRequest/set':
      // DM fordert einen Wurf von den Spielern an (oder beendet die Anforderung
      // mit null). Transient — nicht persistiert, Late-Joiner sehen nur neue.
      state.rollRequest = op.request || null;
      break;

    case 'roll/log':
      // Würfelprotokoll (wer, wann, was, Ergebnis) — synct live über den
      // Op-Broadcast und wird debounced in campaign_state.roll_log persistiert
      // (Read-Merge-Write im Adapter); Snapshot lädt es beim Beitritt.
      state.rollLog = [...(state.rollLog || []), op.entry].slice(-100);
      break;

    case 'ping/add':
      state.pings = [...state.pings, op.ping];
      break;
    case 'ping/expire':
      state.pings = state.pings.filter((p) => p.id !== op.id);
      break;

    case 'ruler/set': // transient, local-only is fine but we broadcast for "shared ruler"
      state.ruler = op.ruler;
      break;

    case 'ui/set': // local-only UI; never reaches the adapter (see apply callers)
      state.ui = { ...state.ui, ...op.ui };
      break;

    default:
      // Unknown op: ignore. Lets newer clients send ops older ones skip safely.
      break;
  }
}

// Convenience for purely-local UI state that must NOT sync.
export function applyLocal(op) { reduce(op); emit(); }
