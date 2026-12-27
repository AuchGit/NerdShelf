// SupabaseAdapter — real-time + persistence for the VTT, campaign-scoped.
//
// Implements the SyncAdapter contract (see SyncAdapter.js): the store calls
// send(op) for every local mutation and applies inbound ops from onMessage().
//
// Path layering (same idea as MTG's useMatchSession):
//   1. local optimistic apply (store, before send)
//   2. broadcast the op on the campaign channel — instant peer sync
//   3. durable DB write (debounced for hot token drags)
//   4. postgres_changes — backstop that converges anything a broadcast missed
//   5. snapshot hydrate on connect (late joiners get current state from the DB)
//
// Column mapping: store ops use camelCase + text ids; the DB uses snake_case
// (see scripts/vtt-schema.sql). Maps store an `image_path` in Storage; clients
// get a public URL.

import { toast } from '../lib/toast';
import { HotOps } from './hotOps';
import { selectCampaignRows } from './selectAll';

const BUCKET = 'vtt-maps';
const MOVE_DEBOUNCE_MS = 250;
// Pings gehen live an alle (Broadcast, ohne DB); ihr Auslaufen macht jeder
// Client selbst.
// marker/*: DM-Geheimnisse — gehen nie über diesen Kanal (siehe sync/markerSync.js).
const LOCAL_ONLY = (t) => !t || t.startsWith('ui/') || t.startsWith('marker/') || t === '__reqState' || t === '__snapshot' || t === 'session/set' || t === 'ruler/set' || t === 'ping/expire';

export class SupabaseAdapter {
  constructor({ supabase, campaignId, userId }) {
    this.sb = supabase;
    this.campaignId = campaignId;
    this.userId = userId;
    this.handler = null;
    this.channel = null;
    this.senderId = `${userId}:${Math.random().toString(36).slice(2)}`;
    this._moveTimers = new Map(); // tokenId -> { timer, op } (debounced position writes)
    // Drag-Updates (Licht, Zone, Wand-Endpunkt, …): Broadcast ≤20 Hz pro
    // Objekt, DB-Schreiben gebündelt statt pro Mausbewegung.
    this._hot = new HotOps({ emit: (op) => this._broadcast(op), persist: (op) => this._persistReport(op) });
    // Zuletzt gesehene campaign_state-Werte: eine Zeilen-Änderung (z.B. das
    // Würfelprotokoll) meldet nur die Felder weiter, die sich wirklich geändert
    // haben — vorher setzte JEDE Änderung u.a. die aktive Karte neu und warf
    // Spieler aus der Karte, die sie gerade ansahen.
    this._meta = {};
    // Laufende DB-Schreibvorgänge — drain() wartet darauf (Spieltisch im
    // Hintergrund: erst abbauen, wenn alles gespeichert ist).
    this._inflight = new Set();
    // Erfüllt, sobald nach dem Verbinden der zweite Snapshot geladen ist (oder
    // es keinen gibt) — danach überschreibt kein Hydrate mehr eigene Änderungen.
    this.converged = new Promise((resolve) => { this._resolveConverged = resolve; });
  }

  onMessage(fn) { this.handler = fn; }

  _track(p) {
    this._inflight.add(p);
    p.finally(() => this._inflight.delete(p));
    return p;
  }

  /** Alles Ausstehende jetzt schreiben und warten, bis es gespeichert ist. */
  async drain(timeoutMs = 30000) {
    this._hot.flush();
    this._hot.flushPersist();
    for (const id of [...this._moveTimers.keys()]) this._writeMove(id);
    const until = Date.now() + timeoutMs;
    while (this._inflight.size && Date.now() < until) {
      await Promise.race([Promise.allSettled([...this._inflight]), new Promise((r) => setTimeout(r, Math.max(0, until - Date.now())))]);
    }
    return this._inflight.size === 0;
  }

  publicUrl(path) {
    if (!path) return null;
    return this.sb.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
  }

  async connect() {
    const snapshot = await this.fetchSnapshot();
    this._snapJson = safeJson(snapshot);
    this.handler?.({ type: '__snapshot', snapshot });

    const cid = this.campaignId;
    this.channel = this.sb
      .channel(`vtt:${cid}`, { config: { broadcast: { ack: false } } })
      .on('broadcast', { event: 'op' }, ({ payload }) => {
        if (payload?.senderId === this.senderId) return; // ignore our echo
        if (payload?.op) this.handler?.(payload.op);
      });

    // postgres_changes backstop for every table (converges missed broadcasts)
    const tables = ['vtt_tokens', 'vtt_walls', 'vtt_zones', 'vtt_transitions', 'vtt_lights', 'vtt_maps', 'vtt_fog', 'vtt_campaign_state'];
    for (const table of tables) {
      this.channel.on('postgres_changes', { event: '*', schema: 'public', table, filter: `campaign_id=eq.${cid}` },
        (e) => { const op = this.rowEventToOp(table, e); if (op) this.handler?.(op); });
    }
    // The first fetchSnapshot() can race an unready session/auth/RLS on VTT entry
    // and come back empty (blank map + tokens until a manual F5). Once the
    // realtime channel is actually LIVE, re-fetch ONCE to converge — the DB is the
    // source of truth at load, and hydrate replaces state idempotently.
    this._converged = false;
    this.channel.subscribe((status) => {
      if (status === 'SUBSCRIBED' && !this._converged) {
        this._converged = true;
        this.fetchSnapshot()
          // Identisch mit dem ersten Laden (der Normalfall) → kein zweiter
          // kompletter Neuaufbau aller Licht-/Sicht-Caches.
          .then((s) => { if (safeJson(s) !== this._snapJson) this.handler?.({ type: '__snapshot', snapshot: s }); })
          .catch(() => { /* backstop + next op will still converge */ })
          .finally(() => this._resolveConverged());
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        this._resolveConverged();
      }
    });
  }

  send(op) {
    if (LOCAL_ONLY(op.type)) return;
    // Drag-Updates: gebündelt (Broadcast + DB) — siehe hotOps.js.
    if (this._hot.offer(op)) return;
    this._hot.flush(); // ausstehende Updates zuerst, Reihenfolge bleibt erhalten
    // 2) broadcast immediately
    this._broadcast(op);
    // 3) durable write (token drags debounced)
    if (op.type === 'token/move') this.debouncedMove(op);
    else this._persistReport(op);
  }

  _broadcast(op) {
    this.channel?.send({ type: 'broadcast', event: 'op', payload: { senderId: this.senderId, op } });
  }

  _persistReport(op) {
    this._track(this.persist(op)
      .then((res) => { if (res?.error) { console.warn('[vtt] persist error', op.type, res.error.message); toast(`Änderung nicht gespeichert (${op.type}) — ${res.error.message}`); } })
      .catch((err) => { console.warn('[vtt] persist failed', op.type, err?.message); toast(`Änderung nicht gespeichert (${op.type})`); }));
  }

  debouncedMove(op) {
    clearTimeout(this._moveTimers.get(op.id)?.timer);
    const timer = setTimeout(() => this._writeMove(op.id), MOVE_DEBOUNCE_MS);
    this._moveTimers.set(op.id, { timer, op });
  }

  _writeMove(id) {
    const e = this._moveTimers.get(id);
    if (!e) return;
    this._moveTimers.delete(id);
    clearTimeout(e.timer);
    this._track(Promise.resolve(this.sb.from('vtt_tokens').update({ x: e.op.x, y: e.op.y }).eq('id', id))
      .then(({ error }) => error && console.warn('[vtt] move write', error.message), (err) => console.warn('[vtt] move write', err?.message)));
  }

  async persist(op) {
    const sb = this.sb, cid = this.campaignId;
    switch (op.type) {
      case 'map/add':       return upsertMapResilient(sb, mapToRow(op.map, cid)).then((r) => (r.ok ? {} : { error: r.error }));
      // Resilient: fehlt eine neue Spalte (Migration noch nicht ausgeführt), wird
      // nur sie weggelassen — die übrigen Felder des Patches landen trotzdem.
      case 'map/update':    return writeResilient(sb, 'vtt_maps', mapPatchToRow(op.patch), { id: op.id });
      case 'map/setGrid':   return sb.from('vtt_maps').update({ grid: op.grid }).eq('id', op.mapId);
      case 'map/remove':    return sb.from('vtt_maps').delete().eq('id', op.id); // FK cascade clears children
      case 'map/setActive': return sb.from('vtt_campaign_state').upsert({ campaign_id: cid, active_map_id: op.mapId });

      case 'token/add':     return writeResilient(sb, 'vtt_tokens', tokenToRow(op.token, cid));
      case 'token/update':  return writeResilient(sb, 'vtt_tokens', tokenPatchToRow(op.patch), { id: op.id });
      case 'token/remove':  return sb.from('vtt_tokens').delete().eq('id', op.id);

      case 'zone/add':      return sb.from('vtt_zones').upsert(zoneToRow(op.zone, cid));
      case 'zone/update':   return sb.from('vtt_zones').update(zonePatchToRow(op.patch)).eq('id', op.id);
      case 'zone/remove':   return sb.from('vtt_zones').delete().eq('id', op.id);

      case 'wall/add':      return writeResilient(sb, 'vtt_walls', wallToRow(op.wall, cid));
      case 'wall/addMany':  return writeResilient(sb, 'vtt_walls', op.walls.map((w) => wallToRow(w, cid)));
      case 'wall/update':   return writeResilient(sb, 'vtt_walls', wallPatchToRow(op.patch), { id: op.id });
      case 'wall/remove':   return sb.from('vtt_walls').delete().eq('id', op.id);
      case 'wall/removeMany': return sb.from('vtt_walls').delete().in('id', op.ids || []);

      case 'transition/add':    return sb.from('vtt_transitions').upsert(transitionToRow(op.transition, cid));
      case 'transition/update': return sb.from('vtt_transitions').update(transitionPatchToRow(op.patch)).eq('id', op.id);
      case 'transition/remove': return sb.from('vtt_transitions').delete().eq('id', op.id);

      case 'light/add':     return sb.from('vtt_lights').upsert(lightToRow(op.light, cid));
      case 'light/addMany': return sb.from('vtt_lights').upsert(op.lights.map((l) => lightToRow(l, cid)));
      case 'light/update':  return sb.from('vtt_lights').update(lightPatchToRow(op.patch)).eq('id', op.id);
      case 'light/remove':  return sb.from('vtt_lights').delete().eq('id', op.id);
      case 'light/removeMany': return sb.from('vtt_lights').delete().in('id', op.ids || []);

      case 'fog/reveal':    return sb.from('vtt_fog').insert({ id: op.id || 'fog_' + Math.random().toString(36).slice(2), campaign_id: cid, map_id: op.mapId, polygon: op.polygon, mode: 'reveal' });
      case 'fog/hide':      return sb.from('vtt_fog').insert({ id: op.id || 'fog_' + Math.random().toString(36).slice(2), campaign_id: cid, map_id: op.mapId, polygon: op.polygon, mode: 'hide' });
      case 'fog/reset':     return sb.from('vtt_fog').delete().eq('map_id', op.mapId);

      case 'initiative/set': return sb.from('vtt_campaign_state').upsert({ campaign_id: cid, initiative: op.initiative });
      case 'journal/set':    return sb.from('vtt_campaign_state').upsert({ campaign_id: cid, journal: op.journal });
      case 'handout/present': return sb.from('vtt_campaign_state').upsert({ campaign_id: cid, presented_handout: op.id });
      case 'session/pause':  return sb.from('vtt_campaign_state').upsert({ campaign_id: cid, paused: op.paused });
      // Geschenke des DM: fehlt die Spalte (scripts/vtt-gifts.sql nicht gelaufen),
      // laufen sie nur live (der Spieler-Client fragt beim Beitritt nach).
      case 'gifts/set':      return writeResilient(sb, 'vtt_campaign_state', { campaign_id: cid, gifts: op.gifts || [] });

      // Würfelprotokoll: eigene Würfe debounced sammeln und per Read-Merge-Write
      // (Dedupe über entry.id) in campaign_state.roll_log persistieren — so
      // überschreiben sich DM und Spieler nicht gegenseitig. Fehlende Spalte /
      // Fehler sind unkritisch (Sitzungs-Log bleibt dann eben nur live).
      case 'roll/log': {
        (this._pendingRolls ||= []).push(op.entry);
        clearTimeout(this._rollLogTimer);
        this._rollLogTimer = setTimeout(() => this.flushRollLog(), 1500);
        return Promise.resolve();
      }
      default: return Promise.resolve();
    }
  }

  async flushRollLog() {
    const pending = this._pendingRolls || [];
    if (!pending.length) return;
    this._pendingRolls = [];
    try {
      const { data, error } = await this.sb.from('vtt_campaign_state')
        .select('roll_log').eq('campaign_id', this.campaignId).maybeSingle();
      if (error) return; // Spalte fehlt (Migration nicht gelaufen) → nur live
      const cur = Array.isArray(data?.roll_log) ? data.roll_log : [];
      const have = new Set(cur.map((e) => e?.id));
      const merged = [...cur, ...pending.filter((e) => !have.has(e.id))].slice(-100);
      await writeResilient(this.sb, 'vtt_campaign_state', { campaign_id: this.campaignId, roll_log: merged });
    } catch { /* Sitzungs-Log — Verlust unkritisch */ }
  }

  async fetchSnapshot() {
    const sb = this.sb, cid = this.campaignId;
    // Seitenweise: Supabase liefert pro Anfrage höchstens 1000 Zeilen.
    const eq = (t) => selectCampaignRows(sb, t, cid);
    const [maps, tokens, zones, walls, transitions, lights, fog, meta] = await Promise.all([
      eq('vtt_maps'), eq('vtt_tokens'), eq('vtt_zones'), eq('vtt_walls'), eq('vtt_transitions'), eq('vtt_lights'), eq('vtt_fog'),
      sb.from('vtt_campaign_state').select('*').eq('campaign_id', cid).maybeSingle(),
    ]);
    const errs = [maps, tokens, zones, walls, transitions, lights, fog, meta].filter((r) => r.error);
    if (errs.length) {
      console.warn('[vtt] snapshot load errors:', errs.map((r) => r.error.message).join('; '));
      toast('Kampagnen-Daten unvollständig geladen — wird automatisch erneut versucht', 'warning');
    }
    if (meta.data) this._noteMeta(meta.data);
    return {
      maps: keyBy((maps.data || []).map((r) => this.rowToMap(r))),
      tokens: keyBy((tokens.data || []).map(rowToToken)),
      zones: keyBy((zones.data || []).map(rowToZone)),
      walls: keyBy((walls.data || []).map(rowToWall)),
      transitions: keyBy((transitions.data || []).map(rowToTransition)),
      lights: keyBy((lights.data || []).map(rowToLight)),
      fog: foldFog(fog.data || []),
      activeMapId: meta.data?.active_map_id || null,
      initiative: meta.data?.initiative || undefined,
      journal: meta.data?.journal || [],
      presentedHandout: meta.data?.presented_handout || null,
      paused: !!meta.data?.paused,
      rollLog: Array.isArray(meta.data?.roll_log) ? meta.data.roll_log : [],
      gifts: Array.isArray(meta.data?.gifts) ? meta.data.gifts : undefined,
      announcedRelayUrl: meta.data?.relay_url || null,
    };
  }

  // campaign_state-Feld seit der letzten Zeile geändert? (merkt sich den Wert)
  _metaChanged(field, value) {
    const v = safeJson(value ?? null);
    if (this._meta[field] === v) return false;
    this._meta[field] = v;
    return true;
  }

  _noteMeta(row) {
    this._metaChanged('active', row.active_map_id || null);
    this._metaChanged('journal', row.journal || null);
    this._metaChanged('handout', row.presented_handout || null);
    this._metaChanged('paused', !!row.paused);
    this._metaChanged('relay', row.relay_url || null);
    this._metaChanged('initiative', row.initiative || null);
    this._metaChanged('gifts', row.gifts || null);
  }

  // postgres_changes row event → store op (for the backstop path).
  // `__db` markiert die Herkunft: der Store schützt damit frisch geänderte
  // Felder vor veralteten Rückmeldungen und überspringt identische.
  rowEventToOp(table, e) {
    const op = this._rowEventToOp(table, e);
    if (op) op.__db = true;
    return op;
  }

  _rowEventToOp(table, e) {
    const del = e.eventType === 'DELETE';
    const row = del ? e.old : e.new;
    if (!row) return null;
    switch (table) {
      case 'vtt_tokens':      return del ? { type: 'token/remove', id: row.id } : { type: 'token/add', token: rowToToken(row) };
      case 'vtt_walls':       return del ? { type: 'wall/remove', id: row.id } : { type: 'wall/add', wall: rowToWall(row) };
      case 'vtt_zones':       return del ? { type: 'zone/remove', id: row.id } : { type: 'zone/add', zone: rowToZone(row) };
      case 'vtt_transitions': return del ? { type: 'transition/remove', id: row.id } : { type: 'transition/add', transition: rowToTransition(row) };
      case 'vtt_lights':      return del ? { type: 'light/remove', id: row.id } : { type: 'light/add', light: rowToLight(row) };
      case 'vtt_maps':        return del ? { type: 'map/remove', id: row.id } : { type: 'map/add', map: this.rowToMap(row) };
      case 'vtt_fog':         return del ? { type: 'fog/reset', mapId: row.map_id } : { type: row.mode === 'hide' ? 'fog/hide' : 'fog/reveal', id: row.id, mapId: row.map_id, polygon: row.polygon };
      case 'vtt_campaign_state':
        if (del) return null;
        if (row.active_map_id && this._metaChanged('active', row.active_map_id)) this.handler?.({ type: 'map/setActive', mapId: row.active_map_id });
        if (row.journal && this._metaChanged('journal', row.journal)) this.handler?.({ type: 'journal/set', journal: row.journal });
        if (this._metaChanged('handout', row.presented_handout || null)) this.handler?.({ type: 'handout/present', id: row.presented_handout || null });
        if (this._metaChanged('paused', !!row.paused)) this.handler?.({ type: 'session/pause', paused: !!row.paused });
        if (this._metaChanged('relay', row.relay_url || null)) this.handler?.({ type: 'relay/announce', url: row.relay_url || null });
        if (Array.isArray(row.gifts) && this._metaChanged('gifts', row.gifts)) this.handler?.({ type: 'gifts/set', gifts: row.gifts, __db: true });
        return row.initiative && this._metaChanged('initiative', row.initiative) ? { type: 'initiative/set', initiative: row.initiative } : null;
      default: return null;
    }
  }

  rowToMap(r) {
    return {
      id: r.id, name: r.name, imageUrl: this.publicUrl(r.image_path), imagePath: r.image_path,
      width: r.width, height: r.height, grid: r.grid, fogMode: r.fog_mode,
      levels: r.levels || [], playerVisible: r.player_visible,
      lightingEnabled: r.lighting_enabled !== false,
      lightStyle: r.light_style || 'modern',
      lightBaseline: r.light_baseline || 'bright',
      enclosedDark: r.enclosed_dark === true,
      worldShadowDir: r.world_shadow_dir ?? 135,
      worldShadowStrength: r.world_shadow_strength ?? 0,
      worldShadowLen: r.world_shadow_len ?? 0,
      darkness: r.darkness || [],
      terrain: r.terrain || [],
      pins: r.pins || [],
      memoryStyle: r.memory_style || 'darkened',
      memoryStrength: r.memory_strength ?? 0.55,
      lightContrast: r.light_contrast ?? 0.5,
      lightBlur: r.light_blur ?? 0,
      bloodyTokens: r.bloody_tokens === true,
      turnMarkerScope: r.turn_marker_scope || 'all',
      turnMarkerView: r.turn_marker_view || 'all',
      turnMarkerStyle: r.turn_marker_style || 'ring',
      tokenBadgeScale: r.token_badge_scale ?? 1,
      imageUrlFull: r.image_url_full || null,
      imageFullName: r.image_full_name || null,
    };
  }

  disconnect() {
    // Ausstehende Schreibvorgänge NICHT verwerfen, sondern jetzt schreiben —
    // sonst ging z.B. die Endposition eines gerade gezogenen Tokens verloren.
    this._hot.flush();
    this._hot.flushPersist();
    for (const id of [...this._moveTimers.keys()]) this._writeMove(id);
    if (this.channel) this.sb.removeChannel(this.channel);
  }
}

// ── op → row (camelCase → snake_case) ──
// Maps sind seltene, wichtige Kampagnen-Assets — sie dürfen NICHT nur in einem
// flüchtigen Relay-Snapshot leben (ein schnelles Schließen nach dem Import
// verlor sie). Dieser Helfer schreibt die Map-Zeile DURABEL nach Supabase
// (await + Retry), unabhängig vom Live-Transport. Beim nächsten Öffnen lädt
// der Supabase-Snapshot die Map garantiert.
// Fehlt in der Fehlermeldung eine Spalte (nicht migrierte DB), wird genau die
// aus der Zeile entfernt und erneut versucht — so persistiert die Map auch
// ohne die neuesten Migrations-Spalten (nur die betroffene Funktion, z.B. der
// Full-Res-Original-Link, fehlt dann bis zur Migration).
const MISSING_COL_RE = /Could not find the '([^']+)' column/i;

// Generischer Schreibvorgang, der bei „Spalte fehlt"-Fehlern die betroffene
// Spalte weglässt und erneut versucht — so funktioniert z.B. das neue
// `combat`-Feld auch OHNE ausgeführte Migration (es wird dann nur nicht
// persistiert, blockiert aber kein Token-Anlegen/-Update).
async function writeResilient(supabase, table, rowOrRows, opts = {}) {
  const many = Array.isArray(rowOrRows);
  let r = many ? rowOrRows.map((x) => ({ ...x })) : { ...rowOrRows };
  const hasCol = (c) => (many ? r.some((x) => c in x) : c in r);
  const dropCol = (c) => { if (many) r.forEach((x) => delete x[c]); else delete r[c]; };
  for (let attempt = 0; attempt < 6; attempt++) {
    if (opts.id != null && Object.keys(r).length === 0) return { error: null }; // nichts mehr zu updaten
    const q = opts.id != null
      ? supabase.from(table).update(r).eq('id', opts.id)
      : supabase.from(table).upsert(r);
    const { error } = await q;
    if (!error) return { error: null };
    const m = MISSING_COL_RE.exec(error.message || '');
    if (m && hasCol(m[1])) { dropCol(m[1]); continue; }
    return { error };
  }
  return { error: new Error('zu viele fehlende Spalten') };
}

export async function upsertMapResilient(supabase, row) {
  const r = { ...row };
  for (let attempt = 0; attempt < 6; attempt++) {
    const { error } = await supabase.from('vtt_maps').upsert(r);
    if (!error) return { ok: true, dropped: Object.keys(row).filter((k) => !(k in r)) };
    const m = MISSING_COL_RE.exec(error.message || '');
    if (m && m[1] in r) { delete r[m[1]]; continue; } // Spalte weglassen, nochmal
    return { ok: false, error };
  }
  return { ok: false, error: new Error('zu viele fehlende Spalten') };
}

export async function saveMapRowDurable(supabase, map, campaignId) {
  const row = mapToRow(map, campaignId);
  let lastErr = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await upsertMapResilient(supabase, row);
      if (res.ok) {
        if (res.dropped?.length) toast(`Map gespeichert — Supabase-Migration fehlt (Spalten: ${res.dropped.join(', ')}). scripts/vtt-schema.sql ausführen für Voll-Auflösung/Direktverbindung.`, 'warning');
        else console.log('[vtt] Map durabel in Supabase gespeichert:', map.id, map.name);
        return true;
      }
      lastErr = res.error;
    } catch (e) { lastErr = e; }
    await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
  }
  toast(`Map „${map.name}" konnte nicht dauerhaft gespeichert werden: ${lastErr?.message || lastErr}`, 'error');
  return false;
}

function mapToRow(m, cid) {
  return { id: m.id, campaign_id: cid, name: m.name, image_path: m.imagePath || null,
    width: m.width, height: m.height, grid: m.grid, fog_mode: m.fogMode || 'none',
    levels: m.levels || [], player_visible: !!m.playerVisible, lighting_enabled: m.lightingEnabled !== false, light_style: m.lightStyle || 'modern',
    light_baseline: m.lightBaseline || 'bright', enclosed_dark: m.enclosedDark === true, world_shadow_dir: m.worldShadowDir ?? 135, world_shadow_strength: m.worldShadowStrength ?? 0, world_shadow_len: m.worldShadowLen ?? 0, darkness: m.darkness || [], terrain: m.terrain || [], ...(m.pins?.length ? { pins: m.pins } : {}),
    memory_style: m.memoryStyle || 'darkened', memory_strength: m.memoryStrength ?? 0.55,
    light_contrast: m.lightContrast ?? 0.5, light_blur: m.lightBlur ?? 0, bloody_tokens: m.bloodyTokens === true,
    turn_marker_scope: m.turnMarkerScope || 'all', turn_marker_view: m.turnMarkerView || 'all', turn_marker_style: m.turnMarkerStyle || 'ring', token_badge_scale: m.tokenBadgeScale ?? 1,
    image_url_full: m.imageUrlFull || null, image_full_name: m.imageFullName || null };
}
function mapPatchToRow(p) {
  const r = {};
  if ('name' in p) r.name = p.name;
  if ('fogMode' in p) r.fog_mode = p.fogMode;
  if ('levels' in p) r.levels = p.levels;
  if ('playerVisible' in p) r.player_visible = p.playerVisible;
  if ('lightingEnabled' in p) r.lighting_enabled = p.lightingEnabled;
  if ('lightStyle' in p) r.light_style = p.lightStyle;
  if ('lightBaseline' in p) r.light_baseline = p.lightBaseline;
  if ('enclosedDark' in p) r.enclosed_dark = p.enclosedDark;
  if ('worldShadowDir' in p) r.world_shadow_dir = p.worldShadowDir;
  if ('worldShadowStrength' in p) r.world_shadow_strength = p.worldShadowStrength;
  if ('worldShadowLen' in p) r.world_shadow_len = p.worldShadowLen;
  if ('darkness' in p) r.darkness = p.darkness;
  if ('terrain' in p) r.terrain = p.terrain;
  if ('pins' in p) r.pins = p.pins;
  if ('memoryStyle' in p) r.memory_style = p.memoryStyle;
  if ('memoryStrength' in p) r.memory_strength = p.memoryStrength;
  if ('lightContrast' in p) r.light_contrast = p.lightContrast;
  if ('lightBlur' in p) r.light_blur = p.lightBlur;
  if ('bloodyTokens' in p) r.bloody_tokens = p.bloodyTokens;
  if ('turnMarkerScope' in p) r.turn_marker_scope = p.turnMarkerScope;
  if ('turnMarkerView' in p) r.turn_marker_view = p.turnMarkerView;
  if ('turnMarkerStyle' in p) r.turn_marker_style = p.turnMarkerStyle;
  if ('tokenBadgeScale' in p) r.token_badge_scale = p.tokenBadgeScale;
  if ('imageUrlFull' in p) r.image_url_full = p.imageUrlFull;
  if ('imageFullName' in p) r.image_full_name = p.imageFullName;
  if ('grid' in p) r.grid = p.grid;
  if ('imagePath' in p) r.image_path = p.imagePath;
  // Neues Kartenbild mit anderem Maß (Karte ersetzen).
  if ('width' in p) r.width = p.width;
  if ('height' in p) r.height = p.height;
  return r;
}
function tokenToRow(t, cid) {
  return { id: t.id, campaign_id: cid, map_id: t.mapId, level: t.level || null, kind: t.kind,
    owner_user_id: t.ownerId || null, character_id: t.characterId || null, name: t.name,
    image_url: t.imageUrl || null, color: t.color, x: t.x, y: t.y, size_cells: t.sizeCells,
    hp: t.hp ?? null, hp_max: t.hpMax ?? null, ac: t.ac ?? null, conditions: t.conditions || [], light: t.light || null, statblock: t.statblock || null, visible_to: t.visibleTo || [], auras: t.auras || [], sight_reset_at: t.sightResetAt ?? null, inside: t.inside ?? null, controllers: t.controllers || [], bloodied: t.bloodied ?? null,
    // Nur mitsenden wenn gesetzt → normale Tokens brauchen die combat-Spalte nicht.
    ...(t.combat ? { combat: t.combat } : {}) };
}
function tokenPatchToRow(p) {
  const map = { mapId: 'map_id', ownerId: 'owner_user_id', characterId: 'character_id', imageUrl: 'image_url', sizeCells: 'size_cells', hpMax: 'hp_max', visibleTo: 'visible_to', sightResetAt: 'sight_reset_at' };
  const r = {};
  for (const k in p) r[map[k] || k] = p[k];
  return r;
}
function zoneToRow(z, cid) {
  return { id: z.id, campaign_id: cid, map_id: z.mapId, level: z.level || null, created_by: z.createdBy || null,
    type: z.type, x: z.x, y: z.y, params: z.params || {}, color: z.color, opacity: z.opacity, los_walls: z.losWalls !== false };
}
function zonePatchToRow(p) {
  const map = { mapId: 'map_id', createdBy: 'created_by', losWalls: 'los_walls' };
  const r = {}; for (const k in p) r[map[k] || k] = p[k]; return r;
}
function wallToRow(w, cid) {
  return { id: w.id, campaign_id: cid, map_id: w.mapId, level: w.level || null, a: w.a, b: w.b, kind: w.kind, open: !!w.open, see_out_ft: w.seeOutFt ?? null, height_ft: w.heightFt ?? null, no_roof: !!w.noRoof, see_through: !!w.seeThrough, milky: !!w.milky, color: w.color || null, width_cells: w.widthCells ?? null,
    // Block-Overrides nur mitsenden wenn gesetzt → Wände funktionieren auch
    // ohne die neuen Spalten (Migration optional).
    ...(w.blockMove != null ? { block_move: w.blockMove } : {}),
    ...(w.blockLight != null ? { block_light: w.blockLight } : {}),
    ...(w.blockSight != null ? { block_sight: w.blockSight } : {}),
    ...(w.seeFarFt != null ? { see_far_ft: w.seeFarFt } : {}),
    ...(w.playerOpen != null ? { player_open: w.playerOpen } : {}) };
}
function wallPatchToRow(p) {
  const map = { mapId: 'map_id', seeOutFt: 'see_out_ft', heightFt: 'height_ft', noRoof: 'no_roof', seeThrough: 'see_through', widthCells: 'width_cells', blockMove: 'block_move', blockLight: 'block_light', blockSight: 'block_sight', seeFarFt: 'see_far_ft', playerOpen: 'player_open' };
  const r = {}; for (const k in p) r[map[k] || k] = p[k]; return r;
}
function transitionToRow(t, cid) {
  return { id: t.id, campaign_id: cid, map_id: t.mapId, level: t.level || null, col: t.col, row: t.row, kind: t.kind, exits: t.exits || [], name: t.name || null };
}
function transitionPatchToRow(p) {
  const map = { mapId: 'map_id' };
  const r = {}; for (const k in p) r[map[k] || k] = p[k]; return r;
}
function lightToRow(l, cid) {
  return { id: l.id, campaign_id: cid, map_id: l.mapId, level: l.level || null,
    x: l.x, y: l.y, bright_ft: l.brightFt, dim_ft: l.dimFt, color: l.color, enabled: l.enabled !== false, height_ft: l.heightFt ?? null, player_switch: !!l.playerSwitch, icon: l.icon || null };
}
function lightPatchToRow(p) {
  const map = { mapId: 'map_id', brightFt: 'bright_ft', dimFt: 'dim_ft', heightFt: 'height_ft', playerSwitch: 'player_switch' };
  const r = {}; for (const k in p) r[map[k] || k] = p[k]; return r;
}

// ── row → store object (snake_case → camelCase) ──
function rowToToken(r) {
  return { id: r.id, mapId: r.map_id, level: r.level, kind: r.kind, ownerId: r.owner_user_id,
    characterId: r.character_id, name: r.name, imageUrl: r.image_url, color: r.color,
    x: r.x, y: r.y, sizeCells: r.size_cells, hp: r.hp, hpMax: r.hp_max, ac: r.ac, conditions: r.conditions || [], light: r.light || null, statblock: r.statblock || null, visibleTo: r.visible_to || [], auras: r.auras || [], sightResetAt: r.sight_reset_at || 0, inside: r.inside ?? undefined, controllers: r.controllers || [], bloodied: r.bloodied ?? undefined, combat: r.combat ?? null };
}
function rowToZone(r) {
  return { id: r.id, mapId: r.map_id, level: r.level, createdBy: r.created_by, type: r.type,
    x: r.x, y: r.y, params: r.params || {}, color: r.color, opacity: r.opacity, losWalls: r.los_walls !== false };
}
function rowToWall(r) {
  return { id: r.id, mapId: r.map_id, level: r.level, a: r.a, b: r.b, kind: r.kind, open: r.open, seeOutFt: r.see_out_ft ?? null, heightFt: r.height_ft ?? null, noRoof: r.no_roof === true, seeThrough: r.see_through === true, milky: r.milky === true, color: r.color || null, widthCells: r.width_cells ?? null, blockMove: r.block_move ?? null, blockLight: r.block_light ?? null, blockSight: r.block_sight ?? null, seeFarFt: r.see_far_ft ?? null, playerOpen: r.player_open ?? null };
}
function rowToTransition(r) {
  return { id: r.id, mapId: r.map_id, level: r.level, col: r.col, row: r.row, kind: r.kind, exits: r.exits || [], name: r.name || '' };
}
function rowToLight(r) {
  return { id: r.id, mapId: r.map_id, level: r.level, x: r.x, y: r.y,
    brightFt: r.bright_ft, dimFt: r.dim_ft, color: r.color, enabled: r.enabled !== false, heightFt: r.height_ft ?? null, playerSwitch: r.player_switch === true, icon: r.icon || null };
}

function keyBy(arr) { const o = {}; for (const e of arr) o[e.id] = e; return o; }
function safeJson(v) { try { return JSON.stringify(v); } catch { return String(Math.random()); } }
function foldFog(rows) {
  const out = {};
  // Replay in insertion order so reveal/hide overrides are preserved on reload.
  const sorted = [...rows].sort((a, b) => new Date(a.created_at || 0) - new Date(b.created_at || 0));
  for (const r of sorted) {
    (out[r.map_id] ??= { stamps: [] }).stamps.push({ id: r.id, poly: r.polygon, mode: r.mode === 'hide' ? 'hide' : 'reveal' });
  }
  return out;
}
