// DM-Marker-Synchronisation — getrennt vom normalen VTT-Transport.
//
// Marker enthalten Geheimnisse (Notizen, noch nicht gezeigte Briefe, NPCs).
// Darum laufen ihre Ops NIE über Broadcast oder Relay (die erreichen jeden
// Spieler), sondern nur hierher: direkt in die Tabelle vtt_markers, deren
// RLS ausschließlich den DM lesen und schreiben lässt (scripts/vtt-schema.sql).
// Ein zweites DM-Gerät bekommt Änderungen über postgres_changes — Realtime
// prüft dabei dieselbe RLS, Spieler erhalten nichts.
//
// Fehlt die Tabelle noch (SQL nicht ausgeführt), bleiben Marker im
// localStorage dieses Geräts erhalten, bis die Migration läuft.
import { toast } from '../lib/toast';
import { normalizeMarker } from '../lib/markers';
import { selectCampaignRows } from './selectAll';

const TABLE = 'vtt_markers';
const WRITE_DEBOUNCE_MS = 300;
const LS_PREFIX = 'nerdshelf:vttMarkers:';

const isMissingTable = (err) => {
  const m = `${err?.code || ''} ${err?.message || ''}`;
  return /42P01|PGRST205|does not exist|Could not find the table/i.test(m);
};

function rowToMarker(r) {
  const data = r?.data && typeof r.data === 'object' ? r.data : {};
  return normalizeMarker({ ...data, id: r.id, mapId: r.map_id, level: r.level, x: r.x, y: r.y });
}
function markerToRow(m, cid) {
  const { id, mapId, level, x, y, ...data } = m;
  return { id, campaign_id: cid, map_id: mapId, level: level || null, x, y, data, updated_at: new Date().toISOString() };
}

export class MarkerSync {
  constructor({ supabase, campaignId, getMarkers, onOp }) {
    this.sb = supabase;
    this.campaignId = campaignId;
    this.getMarkers = getMarkers; // () => state.markers
    this.onOp = onOp;             // (op) => applyRemote(op)
    this.channel = null;
    this.local = !supabase || !campaignId; // ohne Kampagne: nur lokal
    this._timers = new Map();
    this._closed = false;
    this._inflight = new Set();
  }

  _track(p) {
    const q = Promise.resolve(p);
    this._inflight.add(q);
    q.finally(() => this._inflight.delete(q));
    return q;
  }

  /** Ausstehende Marker jetzt schreiben und warten, bis sie gespeichert sind. */
  async drain(timeoutMs = 20000) {
    for (const id of [...this._timers.keys()]) { clearTimeout(this._timers.get(id)); this._write(id); }
    if (this.local) { this._saveLocal(); return true; }
    const until = Date.now() + timeoutMs;
    while (this._inflight.size && Date.now() < until) {
      await Promise.race([Promise.allSettled([...this._inflight]), new Promise((r) => setTimeout(r, Math.max(0, until - Date.now())))]);
    }
    return this._inflight.size === 0;
  }

  _lsKey() { return LS_PREFIX + (this.campaignId || 'local'); }
  _saveLocal() {
    try { localStorage.setItem(this._lsKey(), JSON.stringify(this.getMarkers() || {})); } catch { /* voll/privat */ }
  }
  _loadLocal() {
    try {
      const raw = JSON.parse(localStorage.getItem(this._lsKey()) || '{}');
      const out = {};
      for (const k in raw) { const m = normalizeMarker(raw[k]); out[m.id] = m; }
      return out;
    } catch { return {}; }
  }
  _goLocal(reason) {
    if (this.local) return;
    this.local = true;
    if (reason) toast(reason, 'warning');
  }

  async connect() {
    if (this.local) { this._emitSet(this._loadLocal()); return; }
    const { data, error } = await selectCampaignRows(this.sb, TABLE, this.campaignId);
    if (this._closed) return;
    if (error) {
      if (isMissingTable(error)) {
        this._goLocal('DM-Marker werden vorerst nur auf diesem Gerät gespeichert — Supabase-Migration (scripts/vtt-schema.sql) fehlt.');
        this._emitSet(this._loadLocal());
      } else {
        console.warn('[vtt] markers load', error.message);
        toast('DM-Marker konnten nicht geladen werden — ' + error.message, 'warning');
      }
      return;
    }
    const out = {};
    for (const r of data || []) { const m = rowToMarker(r); out[m.id] = m; }
    // Marker, die vor der Migration nur lokal lagen, einmalig hochladen.
    const pending = this._loadLocal();
    const upload = Object.values(pending).filter((m) => !out[m.id]);
    for (const m of upload) out[m.id] = m;
    this._emitSet(out);
    if (upload.length) {
      const { error: upErr } = await this.sb.from(TABLE).upsert(upload.map((m) => markerToRow(m, this.campaignId)));
      if (!upErr) { try { localStorage.removeItem(this._lsKey()); } catch { /* ignore */ } }
    }
    this.channel = this.sb
      .channel(`vtt-markers:${this.campaignId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: TABLE, filter: `campaign_id=eq.${this.campaignId}` }, (e) => {
        const del = e.eventType === 'DELETE';
        const row = del ? e.old : e.new;
        if (!row?.id) return;
        this.onOp(del
          ? { type: 'marker/remove', id: row.id, __marker: true, __db: true }
          : { type: 'marker/add', marker: rowToMarker(row), __marker: true, __db: true });
      })
      .subscribe();
  }

  _emitSet(markers) { this.onOp({ type: 'marker/set', markers, __marker: true }); }

  // Vom Store für jede lokale Marker-Op aufgerufen (nach dem Reduzieren).
  send(op) {
    if (this.local) { this._saveLocal(); return; }
    if (op.type === 'marker/remove') {
      clearTimeout(this._timers.get(op.id)); this._timers.delete(op.id);
      this._track(this.sb.from(TABLE).delete().eq('id', op.id).then(({ error }) => this._report(error)));
      return;
    }
    const id = op.type === 'marker/add' ? op.marker?.id : op.id;
    if (!id) return;
    // Ziehen / Tippen erzeugt viele Updates: pro Marker gebündelt schreiben,
    // immer den aktuellen Gesamtstand (die Zeile ist klein).
    clearTimeout(this._timers.get(id));
    this._timers.set(id, setTimeout(() => this._write(id), op.type === 'marker/add' ? 0 : WRITE_DEBOUNCE_MS));
  }

  _write(id) {
    this._timers.delete(id);
    const m = this.getMarkers()?.[id];
    if (!m) return;
    this._track(this.sb.from(TABLE).upsert(markerToRow(m, this.campaignId)).then(({ error }) => this._report(error)));
  }

  _report(error) {
    if (!error) return;
    if (isMissingTable(error)) {
      this._goLocal('DM-Marker werden vorerst nur auf diesem Gerät gespeichert — Supabase-Migration (scripts/vtt-schema.sql) fehlt.');
      this._saveLocal();
      return;
    }
    console.warn('[vtt] marker write', error.message);
    toast('DM-Marker nicht gespeichert — ' + error.message);
  }

  disconnect() {
    this._closed = true;
    // Ausstehende Schreibvorgänge jetzt erledigen statt verwerfen.
    for (const id of [...this._timers.keys()]) { clearTimeout(this._timers.get(id)); this._write(id); }
    if (this.local) this._saveLocal();
    if (this.channel) this.sb.removeChannel(this.channel);
  }
}
