// Karten und Claude (nur Desktop-App, nur Spielleitung):
//  • exportMapForClaude: Karte als .nsmap plus Vorschaubilder je Ebene (mit
//    Raster, Wänden, Lichtern, Übergängen und Markern) in den Claude-Ordner
//    Kampagnen\<Kampagne>\ — für „Karte holen" der Erweiterung und den Knopf
//    „An Claude" in der Kartenliste.
//  • useClaudeMapImports: Karten, die Claude für DIESE Kampagne geschickt hat
//    (Feld „ziel"), automatisch übernehmen — als neue Karte (ohne die Ansicht
//    umzuschalten) oder als Ersatz einer vorhandenen (Spielstand bleibt, die
//    alte Fassung landet vorher in Kampagnen\<Kampagne>\frueher\). Bestellte
//    Bilder, auf die die Datei verweist, wartet es vorher ab.
//  • offerBackgroundMaps: dasselbe ohne offenen Spieltisch — NerdShelf lädt
//    die Kampagne kurz im Hintergrund (backgroundTable.js). Nur im Cloud-Modus
//    und nur, solange kein anderer Spieltisch offen ist; sonst wartet die Karte.
// Im LAN-Direkt-Modus lebt der Kartenzustand auf diesem Rechner, nicht in der
// Cloud — dort übernimmt nur der offene Spieltisch.
import { useEffect, useState } from 'react';
import { getState } from '../state/store';
import { useVtt } from '../state/useVtt';
import { exportNsMap, mapLevels } from './nsMapExport';
import { isNsMap, parseZiel } from './nsMap';
import { importNsMap, replaceNsMap } from './nsMapImport';
import { toast } from './toast';
import { getCampaign } from '../../character-builder/lib/campaigns';
import {
  claudeAvailable, claudeSlug, claudeWrite, markClaudeInboxDone, readClaudeInbox, setClaudeAppState, useClaudeInbox,
} from '../../../../shared/claude/claudeBridge';
import { useClaudeImages, waitsForImages } from '../../../../shared/claude/claudeImages';
import { backgroundPossible, withBackgroundTable } from './backgroundTable';
import { storeOwner, subscribeStoreLock } from '../state/storeLock';

export const MIRROR_EVENT = 'nerdshelf:claude-mirror';
const notifyMirror = () => window.dispatchEvent(new Event(MIRROR_EVENT));

/** Ordner einer Kampagne im Claude-Arbeitsordner (wie in der Erweiterung). */
export const campaignFolder = (c) => `Kampagnen/${claudeSlug(c?.name) || `kampagne-${String(c?.id || '').slice(0, 8)}`}`;

const campaignCache = new Map();
async function campaignInfo(id, fallbackName) {
  if (!campaignCache.has(id)) {
    campaignCache.set(id, getCampaign(id).then((c) => ({ id, name: c?.name || fallbackName || 'Kampagne' }), () => ({ id, name: fallbackName || 'Kampagne' })));
  }
  return campaignCache.get(id);
}

const ofMap = (coll, mapId) => Object.values(coll || {}).filter((x) => x.mapId === mapId);

function buildExport(mapId, campaign) {
  const s = getState();
  const map = s.maps[mapId];
  if (!map) throw new Error('Diese Karte gibt es nicht.');
  return exportNsMap({
    map, walls: ofMap(s.walls, mapId), lights: ofMap(s.lights, mapId), transitions: ofMap(s.transitions, mapId),
    markers: ofMap(s.markers, mapId), tokens: ofMap(s.tokens, mapId), ziel: { kampagne: campaign.id, kampagneName: campaign.name },
  });
}

// ── Vorschaubilder ───────────────────────────────────────────────────

const WALL_COLORS = { both: '#ff3b3b', movement: '#3b9bff', shadow: '#a06bff', cover: '#2fbf5f', door: '#ffb020', window: '#40d8e8' };
const PREVIEW_MAX = 1600;

async function renderPreview(geo, layer) {
  const res = await fetch(geo.imageUrl);
  if (!res.ok) throw new Error(`Kartenbild nicht ladbar (${res.status})`);
  const bmp = await createImageBitmap(await res.blob());
  const k = Math.min(1, PREVIEW_MAX / Math.max(geo.width, geo.height));
  const W = Math.max(1, Math.round(geo.width * k));
  const H = Math.max(1, Math.round(geo.height * k));
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');
  ctx.drawImage(bmp, 0, 0, W, H);
  bmp.close?.();
  const X = (c) => (geo.ox + c * geo.sx) * k;
  const Y = (r) => (geo.oy + r * geo.sy) * k;
  const line = (x1, y1, x2, y2) => { ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); };

  // Raster: jede 5. Linie kräftiger.
  ctx.lineWidth = 1;
  for (let c = 0; c <= geo.cols; c++) { ctx.strokeStyle = c % 5 ? 'rgba(255,255,255,0.25)' : 'rgba(255,255,255,0.6)'; line(X(c), Y(0), X(c), Y(geo.rows)); }
  for (let r = 0; r <= geo.rows; r++) { ctx.strokeStyle = r % 5 ? 'rgba(255,255,255,0.25)' : 'rgba(255,255,255,0.6)'; line(X(0), Y(r), X(geo.cols), Y(r)); }

  for (const w of layer.walls) {
    ctx.strokeStyle = WALL_COLORS[w.kind] || WALL_COLORS.both;
    ctx.lineWidth = w.kind === 'door' || w.kind === 'window' ? 5 : 3;
    line(w.a.x * k, w.a.y * k, w.b.x * k, w.b.y * k);
  }
  const dot = (x, y, r, fill) => { ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fillStyle = fill; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = '#000'; ctx.stroke(); };
  for (const l of layer.lights) dot(l.x * k, l.y * k, 6, l.enabled === false ? '#777' : '#ffe14a');
  ctx.lineWidth = 2;
  for (const t of layer.transitions) {
    ctx.strokeStyle = '#c050ff';
    ctx.strokeRect(X(t.col) + 2, Y(t.row) + 2, Math.max(4, X(t.col + 1) - X(t.col) - 4), Math.max(4, Y(t.row + 1) - Y(t.row) - 4));
  }
  for (const m of layer.markers) {
    const x = m.x * k; const y = m.y * k; const s = 7;
    ctx.beginPath(); ctx.moveTo(x, y - s); ctx.lineTo(x + s, y); ctx.lineTo(x, y + s); ctx.lineTo(x - s, y); ctx.closePath();
    ctx.fillStyle = '#ff4fd8'; ctx.fill(); ctx.strokeStyle = '#000'; ctx.lineWidth = 1.5; ctx.stroke();
  }
  // Figuren: Kreis in Token-Größe (Spieler blau, NPCs weiß).
  for (const t of layer.tokens || []) {
    const r = Math.max(5, ((t.sizeCells || 1) * geo.sx * k) / 2 - 2);
    ctx.beginPath(); ctx.arc(t.x * k, t.y * k, r, 0, Math.PI * 2);
    ctx.lineWidth = 3; ctx.strokeStyle = t.kind === 'player' ? '#4aa3ff' : '#ffffff'; ctx.stroke();
  }

  // Beschriftung der Rasterlinien (alle 5 Felder) — gleiche Zahlen wie in der Datei.
  ctx.font = 'bold 12px sans-serif';
  ctx.textBaseline = 'top';
  const label = (txt, x, y) => {
    const w = ctx.measureText(txt).width + 6;
    ctx.fillStyle = 'rgba(0,0,0,0.75)'; ctx.fillRect(x, y, w, 15);
    ctx.fillStyle = '#fff'; ctx.fillText(txt, x + 3, y + 1.5);
  };
  for (let c = 0; c <= geo.cols; c += 5) label(String(c), Math.min(W - 24, Math.max(0, X(c) - 6)), 1);
  for (let r = 5; r <= geo.rows; r += 5) label(String(r), 1, Math.min(H - 16, Math.max(0, Y(r) - 7)));

  return new Promise((resolve, reject) => cv.toBlob((b) => (b ? resolve(b) : reject(new Error('Vorschau nicht erzeugt'))), 'image/jpeg', 0.85));
}

/**
 * Karte für Claude bereitlegen.
 * @returns {Promise<{ karte, pfad, inhalt, bilder: { ebene, pfad?, felder?, fehler? }[] }>}
 */
export async function exportMapForClaude(mapId, campaign) {
  const { data, levels } = buildExport(mapId, campaign);
  const folder = campaignFolder(campaign);
  const mapSlug = claudeSlug(data.name) || mapId;
  const inhalt = JSON.stringify(data);
  const pfad = `${folder}/${mapSlug}.nsmap`;
  await claudeWrite(pfad, inhalt);

  const s = getState();
  const map = s.maps[mapId];
  const baseId = mapLevels(map)[0].id;
  const onLevel = (list, id) => list.filter((x) => (x.level || baseId) === id);
  const bilder = [];
  for (const lv of levels) {
    try {
      const layer = {
        walls: onLevel(ofMap(s.walls, mapId), lv.id), lights: onLevel(ofMap(s.lights, mapId), lv.id),
        transitions: onLevel(ofMap(s.transitions, mapId), lv.id), markers: onLevel(ofMap(s.markers, mapId), lv.id),
        tokens: onLevel(ofMap(s.tokens, mapId), lv.id),
      };
      const blob = await renderPreview(lv.geo, layer);
      const p = `${folder}/vorschau/${mapSlug}-${claudeSlug(lv.name) || claudeSlug(lv.key) || 'ebene'}.jpg`;
      await claudeWrite(p, blob);
      bilder.push({ ebene: lv.name, pfad: p, felder: [lv.geo.cols, lv.geo.rows] });
    } catch (e) {
      bilder.push({ ebene: lv.name, fehler: e?.message || String(e) });
    }
  }
  return { karte: { id: mapId, name: data.name }, pfad, inhalt, bilder };
}

/** Knopf „An Claude": bereitlegen und einen Auftrag zum Einfügen kopieren. */
export async function handMapToClaude(mapId) {
  const s = getState();
  const campaign = await campaignInfo(s.session.campaignId);
  const res = await exportMapForClaude(mapId, campaign);
  const prompt = `Bearbeite in NerdShelf die Karte „${res.karte.name}" der Kampagne „${campaign.name}" `
    + '(hol sie dir mit nerdshelf_karte_holen und schick sie danach mit nerdshelf_senden an dieselbe Karte zurück). Das soll sich ändern: ';
  let copied = false;
  try { await navigator.clipboard.writeText(prompt); copied = true; } catch { /* Zwischenablage gesperrt */ }
  return { ...res, prompt, copied };
}

async function backupMap(mapId, campaign) {
  const { data } = buildExport(mapId, campaign);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const p = `${campaignFolder(campaign)}/frueher/${claudeSlug(data.name) || mapId}-${stamp}.nsmap`;
  await claudeWrite(p, JSON.stringify(data));
  return p;
}

// ── Automatische Übernahme ──────────────────────────────────────────

const handled = new Set(); // name|modified — jede Fassung einer Datei einmal
const queue = [];
let running = false;

function findTarget(ziel) {
  const maps = getState().maps;
  if (ziel.karte && maps[ziel.karte]) return ziel.karte;
  const want = (ziel.karteName || '').trim().toLowerCase();
  if (!want) return null;
  return Object.values(maps).find((m) => (m.name || '').trim().toLowerCase() === want)?.id || null;
}

// say: Meldung für die Spielleitung — im Spieltisch als Toast, im Hintergrund
// über den Hinweis unten rechts (claudeAgent).
async function importOne(f, campaignId, say = toast) {
  if (getState().session.campaignId !== campaignId) { handled.delete(`${f.name}|${f.modified}`); return; }
  const fail = (fehler, probleme) => {
    say(`Karte von Claude nicht übernommen (${f.name}): ${fehler}`, 'error');
    return markClaudeInboxDone(f.name, { fehler: true, ergebnis: { ok: false, fehler, probleme: probleme || null } });
  };
  let data;
  try { data = JSON.parse(await readClaudeInbox(f.name)); } catch (e) { return fail(`Datei nicht lesbar: ${e?.message || e}`); }
  if (!isNsMap(data)) return fail('Keine NerdShelf-Kartendatei.');
  const ziel = parseZiel(data.ziel) || f.ziel || {};
  const campaign = await campaignInfo(campaignId, ziel.kampagneName);
  const target = findTarget(ziel);
  const hinweise = [];
  if ((ziel.karte || ziel.karteName) && !target) hinweise.push(`Die Karte „${ziel.karteName || ziel.karte}" gibt es nicht (mehr) — als neue Karte angelegt.`);
  const name = data.name || f.name.replace(/\.nsmap$/i, '');
  say(`Karte von Claude: „${name}" wird ${target ? 'ersetzt' : 'angelegt'} …`, 'info');
  try {
    let sicherung = null;
    if (target) {
      try { sicherung = await backupMap(target, campaign); } catch (e) { hinweise.push(`Sicherung der alten Fassung fehlgeschlagen: ${e?.message || e}`); }
    }
    const res = target
      ? await replaceNsMap(data, campaignId, target)
      : await importNsMap(data, campaignId, null, { activate: false });
    hinweise.push(...res.warnings);
    await markClaudeInboxDone(f.name, {
      ergebnis: {
        ok: true, art: target ? 'ersetzt' : 'neu', kampagne: campaign,
        karte: { id: res.mapId, name: getState().maps[res.mapId]?.name || name }, zahlen: res.counts, sicherung, hinweise,
      },
    });
    say(`Karte von Claude ${target ? 'ersetzt' : 'angelegt'}: „${name}"${say === toast ? '' : ` in „${campaign.name}"`}${hinweise.length ? ` — ${hinweise.length} Hinweis(e), siehe Konsole` : ''}.`, 'success');
    if (hinweise.length) console.warn('[claude] Karte', name, hinweise);
    notifyMirror();
  } catch (e) {
    await fail(e?.message || String(e), e?.problems);
  }
}

async function runQueue() {
  if (running) return;
  running = true;
  try {
    while (queue.length) {
      const { f, campaignId } = queue.shift();
      await importOne(f, campaignId);
    }
  } finally { running = false; }
}

/**
 * Im Spieltisch der Spielleitung: Karten mit Ziel „diese Kampagne" aus dem
 * Eingang übernehmen, sobald der Stand geladen ist, und der Erweiterung melden,
 * welcher Spieltisch offen ist.
 */
export function useClaudeMapImports(campaignId, enabled) {
  const on = !!enabled && claudeAvailable() && !!campaignId;
  const files = useClaudeInbox('.nsmap');
  // Bestellte Bilder fertig → wartende Karten noch einmal ansehen.
  const images = useClaudeImages();
  const hydratedFor = useVtt((s) => s.ui.hydratedFor);
  // Kommt (LAN-Direkt ohne gespeicherten Stand) nie ein Snapshot, nach 10 s trotzdem.
  const [waitedFor, setWaitedFor] = useState(null);
  useEffect(() => {
    if (!on) return undefined;
    const t = setTimeout(() => setWaitedFor(campaignId), 10000);
    return () => clearTimeout(t);
  }, [on, campaignId]);
  const ready = on && (hydratedFor === campaignId || waitedFor === campaignId);

  useEffect(() => {
    if (!on) return undefined;
    setClaudeAppState({ spieltisch: campaignId, spieltischBereit: ready });
    return () => setClaudeAppState({ spieltisch: null, spieltischBereit: false });
  }, [on, campaignId, ready]);

  useEffect(() => {
    if (!ready) return;
    const mine = files.filter((f) => f.ziel?.kampagne === campaignId && !handled.has(`${f.name}|${f.modified}`) && !waitsForImages(f));
    if (!mine.length) return;
    for (const f of mine) { handled.add(`${f.name}|${f.modified}`); queue.push({ f, campaignId }); }
    runQueue();
  }, [ready, files, campaignId, images]);
}

// ── Ohne offenen Spieltisch (Cloud-Modus) ───────────────────────────

const bgPending = new Map(); // name|modified -> Datei
let bgRunning = false;
let bgCtx = null;
let bgLockWatch = null;

/**
 * Vom Claude-Agenten (läuft app-weit): Karten mit Ziel einer eigenen Kampagne
 * übernehmen, auch wenn deren Spieltisch zu ist.
 * @param files  Eingangsdateien (.nsmap mit ziel.kampagne)
 * @param ctx    { userId, name, campaignOf(id) → Promise<{ id, name, edition } | null>, tell(text, tone) }
 */
export function offerBackgroundMaps(files, ctx) {
  bgCtx = ctx;
  bgLockWatch ||= subscribeStoreLock(() => { if (!storeOwner()) pumpBackground(); });
  // Nicht mehr im Eingang (gelöscht, ersetzt): nicht mehr warten.
  const current = new Set(files.map((f) => `${f.name}|${f.modified}`));
  for (const key of [...bgPending.keys()]) if (!current.has(key)) bgPending.delete(key);
  for (const f of files) {
    const key = `${f.name}|${f.modified}`;
    if (!/\.nsmap$/i.test(f.name) || !f.ziel?.kampagne || handled.has(key) || waitsForImages(f)) continue;
    bgPending.set(key, f);
  }
  pumpBackground();
}

/** Karten, die auf einen Spieltisch warten (LAN-Direkt oder ein anderer Spieltisch ist offen). */
export const backgroundWaiting = () => [...bgPending.values()];

async function pumpBackground() {
  if (bgRunning || !bgCtx) return;
  bgRunning = true;
  try {
    for (const [key, f] of [...bgPending]) {
      if (handled.has(key)) { bgPending.delete(key); continue; }
      // Ein Spieltisch ist offen: ist es der richtige, übernimmt er (useClaudeMapImports);
      // sonst warten, bis er zu ist. LAN-Direkt: nur der offene Spieltisch.
      if (storeOwner() || !backgroundPossible()) continue;
      const ctx = bgCtx;
      const cid = f.ziel.kampagne;
      const camp = await ctx.campaignOf(cid).catch(() => null);
      if (!camp) { bgPending.delete(key); continue; } // keine eigene Kampagne: von Hand importierbar
      if (storeOwner() || handled.has(key)) continue;
      handled.add(key);
      bgPending.delete(key);
      const say = (text, tone) => { if (tone !== 'info') ctx.tell?.(text, tone); };
      try {
        const r = await withBackgroundTable({ campaignId: cid, userId: ctx.userId, edition: camp.edition, name: ctx.name },
          () => importOne(f, cid, say));
        if (r.busy) { handled.delete(key); bgPending.set(key, f); }
      } catch (e) {
        const fehler = `Kampagne „${camp.name}" konnte nicht geladen werden: ${e?.message || e}`;
        say(`Karte von Claude nicht übernommen (${f.name}): ${fehler}`, 'error');
        await markClaudeInboxDone(f.name, { fehler: true, ergebnis: { ok: false, fehler } }).catch(() => {});
      }
    }
  } finally {
    bgRunning = false;
  }
}

/**
 * Aufgabe mit dem Stand einer Kampagne: über den offenen Spieltisch, sonst im
 * Hintergrund. null, wenn das gerade nicht geht (anderer Spieltisch offen,
 * LAN-Direkt ohne offenen Spieltisch).
 */
export async function withCampaignTable(campaign, ctx, task) {
  const s = getState();
  if (storeOwner() === 'vtt') {
    if (s.session.campaignId === campaign.id && s.ui.hydratedFor === campaign.id) return { value: await task() };
    return null;
  }
  if (storeOwner() || !backgroundPossible()) return null;
  const r = await withBackgroundTable({ campaignId: campaign.id, userId: ctx.userId, edition: campaign.edition, name: ctx.name }, task);
  return r.busy ? null : r;
}
