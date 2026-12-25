// Claude-Erweiterung ↔ Kampagnen (nur Desktop-App, läuft im Hintergrund):
//  • beantwortet Anfragen der Erweiterung (Claude-Ordner\Anfragen):
//    „kampagnen" (Stand aller eigenen Kampagnen), „kampagne_anlegen",
//    „karte_holen" (über den offenen Spieltisch, siehe vtt/lib/claudeMaps.js)
//  • hält Kampagnen\kampagnen.json aktuell: Kampagnen, die man selbst leitet,
//    mit Spielern, Charakteren (Klasse, Stufe, HP, AC) und Karten
//  • übernimmt Homebrew-Dateien, die Claude für eine eigene Kampagne geschickt
//    hat (Feld „ziel"), ohne Rückfrage ins eigene Homebrew — wenn nötig, erst
//    nachdem die bestellten Bilder fertig sind
//  • „bilder": Bilder für Claude erzeugen (shared/claude/claudeImages.js)
//  • Karten mit Ziel: übernimmt der offene Spieltisch der Kampagne; ist er zu,
//    lädt NerdShelf die Kampagne kurz im Hintergrund (Cloud-Modus, siehe
//    vtt/lib/claudeMaps.js → offerBackgroundMaps). „karte_holen" ebenso.
import { supabase } from '../character-builder/lib/supabase'
import { createCampaign, updateCampaign } from '../character-builder/lib/campaigns'
import { loadBaseItems } from '../character-builder/lib/dataLoader'
import { convertHomebrewInput, applyBaseItems } from '../homebrew/lib/convert'
import { importHomebrewEntries } from '../homebrew/lib/homebrewImport'
import { getState } from '../vtt/state/store'
import { levelGeometry, mapLevels } from '../vtt/lib/nsMapExport'
import { exportMapForClaude, MIRROR_EVENT, offerBackgroundMaps, withCampaignTable } from '../vtt/lib/claudeMaps'
import { backgroundPossible } from '../vtt/lib/backgroundTable'
import {
  CLAUDE_RESULT_EVENT, claudeAvailable, claudeAnswer, claudeRequests, claudeStatus, claudeWrite, getClaudeAppState, markClaudeInboxDone,
  onClaudeChanged, onClaudeDownloads, readClaudeInbox, setClaudeAppState, subscribeClaudeInbox,
} from '../../../shared/claude/claudeBridge'
import { queueClaudeImages, startClaudeImages, subscribeClaudeImages, waitsForImages } from '../../../shared/claude/claudeImages'

let started = false
let userId = null
let campaigns = [] // eigene Kampagnen (Spielleitung), zuletzt geladen

export function startClaudeAgent() {
  if (started || !claudeAvailable()) return
  started = true
  supabase.auth.getSession().then(({ data }) => onAuth(data?.session))
  supabase.auth.onAuthStateChange((_event, session) => onAuth(session))
  onClaudeChanged(() => { processRequests(); if (!linked) scheduleMirror() })
  subscribeClaudeInbox(handleInbox)
  // Bild fertig oder gescheitert: wartende Dateien noch einmal ansehen.
  subscribeClaudeImages(() => handleInbox(lastInbox))
  onClaudeDownloads((names) => names.length && tellUi({ text: `Aus dem Download-Ordner übernommen: ${names.join(', ')}.` }))
  window.addEventListener(MIRROR_EVENT, scheduleMirror)
  startClaudeImages()
  processRequests()
}

function onAuth(session) {
  const id = session?.user?.id || null
  setClaudeAppState({ angemeldet: !!id, laeuft: true, kartenOhneSpieltisch: backgroundPossible() })
  if (id === userId) return
  userId = id
  campaigns = []
  if (id) scheduleMirror()
}

const tellUi = (detail) => window.dispatchEvent(new CustomEvent(CLAUDE_RESULT_EVENT, { detail }))
const errText = (e) => e?.message || String(e)

// ── Kampagnen-Stand ──────────────────────────────────────────────────

async function loadCampaigns() {
  if (!userId) return []
  const { data, error } = await supabase
    .from('dnd_campaigns')
    .select('id, name, description, edition, join_token, session_active, created_at')
    .eq('gm_id', userId)
    .order('created_at', { ascending: false })
  if (error) throw error
  campaigns = data || []
  return campaigns
}

async function rows(query, what) {
  const { data, error } = await query
  if (error) { console.warn(`[claude] ${what}:`, error.message); return [] }
  return data || []
}

const className = (id) => String(id || '').split('__')[0]
function characterStats(data, computeCharacter) {
  try {
    const c = computeCharacter(data)
    const max = c?.hp?.max ?? data?.status?.maxHp ?? null
    return { hp: max, hpAktuell: data?.status?.currentHp ?? max, ac: c?.ac?.total ?? null }
  } catch { return {} }
}

function mapEntryFromRow(r, activeId) {
  const map = { width: r.width, height: r.height, grid: r.grid || {}, levels: r.levels || [] }
  const levels = mapLevels(map)
  const g = r.width && r.height ? levelGeometry(map, levels[0]) : null
  return {
    id: r.id, name: r.name || 'Karte', felder: g ? `${g.cols} × ${g.rows}` : null,
    ebenen: levels.map((l) => ({ id: l.id, name: l.name, stockwerk: l.floor ?? 0 })),
    aktiv: r.id === activeId, fuerSpielerSichtbar: !!r.player_visible,
  }
}

// Spieltisch dieser Kampagne offen und geladen → Karten mit Zahlen aus dem Store.
function mapsFromTable(campaignId) {
  const app = getClaudeAppState()
  const s = getState()
  if (app.spieltisch !== campaignId || !app.spieltischBereit || s.session.campaignId !== campaignId) return null
  const count = (coll, id) => Object.values(coll || {}).filter((x) => x.mapId === id).length
  return Object.values(s.maps).map((m) => {
    const levels = mapLevels(m)
    const g = levelGeometry(m, levels[0])
    return {
      id: m.id, name: m.name || 'Karte', felder: `${g.cols} × ${g.rows}`,
      ebenen: levels.map((l) => ({ id: l.id, name: l.name, stockwerk: l.floor ?? 0 })),
      aktiv: m.id === s.activeMapId, fuerSpielerSichtbar: !!m.playerVisible,
      waende: count(s.walls, m.id), lichter: count(s.lights, m.id), marker: count(s.markers, m.id), tokens: count(s.tokens, m.id),
    }
  })
}

async function buildMirror() {
  const list = await loadCampaigns()
  const ids = list.map((c) => c.id)
  const [members, maps, states] = ids.length ? await Promise.all([
    rows(supabase.from('dnd_campaign_members').select('campaign_id, character_id, player_name, card').in('campaign_id', ids), 'Spieler'),
    rows(supabase.from('vtt_maps').select('id, campaign_id, name, levels, width, height, grid, player_visible').in('campaign_id', ids), 'Karten'),
    rows(supabase.from('vtt_campaign_state').select('campaign_id, active_map_id').in('campaign_id', ids), 'Spieltisch'),
  ]) : [[], [], []]
  const charIds = [...new Set(members.map((m) => m.character_id).filter(Boolean))]
  const chars = charIds.length ? await rows(supabase.from('dnd_characters').select('id, data').in('id', charIds), 'Charaktere') : []
  const { computeCharacter } = await import('../character-builder/lib/rulesEngine')
  const stats = new Map(chars.map((c) => [c.id, characterStats(c.data, computeCharacter)]))

  const kampagnen = list.map((c) => {
    const active = states.find((s) => s.campaign_id === c.id)?.active_map_id || null
    const table = mapsFromTable(c.id)
    return {
      id: c.id, name: c.name, edition: c.edition || '5e', beschreibung: c.description || '',
      beitrittscode: c.join_token || null, sitzungLaeuft: !!c.session_active, spieltischOffen: !!table,
      spieler: members.filter((m) => m.campaign_id === c.id).map((m) => {
        const card = m.card || {}
        return {
          spieler: m.player_name || null, charakter: card.name || null, volk: card.race || null,
          klassen: (card.classes || []).map((k) => `${className(k.classId)} ${k.level || 1}`).join(' / ') || null,
          stufe: card.totalLevel || null, hintergrund: card.background || null,
          ...(stats.get(m.character_id) || {}),
        }
      }),
      karten: table || maps.filter((m) => m.campaign_id === c.id).map((m) => mapEntryFromRow(m, active)),
      kartenQuelle: table ? 'spieltisch' : 'cloud',
    }
  })
  const mirror = { stand: new Date().toISOString(), kampagnen }
  await claudeWrite('Kampagnen/kampagnen.json', JSON.stringify(mirror, null, 2))
  return mirror
}

let mirrorTimer = null
// Den Spiegel gibt es erst, wenn die Erweiterung sich einmal gemeldet hat
// (verbindung.json): ohne Claude lädt die App dafür nichts.
let linked = false
async function claudeLinked() {
  if (!linked) linked = await claudeStatus().then((st) => st.connected, () => false)
  return linked
}

function scheduleMirror() {
  clearTimeout(mirrorTimer)
  mirrorTimer = setTimeout(async () => {
    if (!userId || !(await claudeLinked())) return
    buildMirror().catch((e) => console.warn('[claude] Kampagnen-Stand:', errText(e)))
  }, 1500)
}

async function findCampaign(ref) {
  const want = String(ref || '').trim().toLowerCase()
  if (!want) return null
  const pick = (list) => list.find((c) => c.id === ref) || list.find((c) => (c.name || '').trim().toLowerCase() === want)
  return pick(campaigns) || pick(await loadCampaigns())
}
const campaignNames = () => campaigns.map((c) => c.name).join(', ') || 'keine'

// ── Anfragen ────────────────────────────────────────────────────────

async function createOrUpdateCampaign(req) {
  const name = String(req.name || '').trim().slice(0, 80)
  if (!name) return { ok: false, fehler: 'Name fehlt.' }
  const beschreibung = typeof req.beschreibung === 'string' ? req.beschreibung.trim() : ''
  const existing = await findCampaign(name)
  if (existing) {
    if (beschreibung && beschreibung !== existing.description) await updateCampaign(existing.id, { description: beschreibung })
    scheduleMirror()
    return { ok: true, neu: false, kampagne: { id: existing.id, name: existing.name, edition: existing.edition, beitrittscode: existing.join_token } }
  }
  const c = await createCampaign({ gmId: userId, name, description: beschreibung, edition: req.edition === '5.5e' ? '5.5e' : '5e' })
  campaigns = [c, ...campaigns]
  scheduleMirror()
  tellUi({ text: `Neue Kampagne von Claude: „${c.name}".` })
  return { ok: true, neu: true, kampagne: { id: c.id, name: c.name, edition: c.edition, beitrittscode: c.join_token } }
}

const tableCtx = () => ({ userId, name: 'Spielleitung' })

async function mapForClaude(req) {
  const camp = await findCampaign(req.kampagne)
  if (!camp) return { ok: false, fehler: `Keine eigene Kampagne „${req.kampagne}". Vorhanden: ${campaignNames()}.` }
  // Über den offenen Spieltisch der Kampagne, sonst kurz im Hintergrund geladen.
  const run = await withCampaignTable({ id: camp.id, name: camp.name, edition: camp.edition }, tableCtx(), async () => {
    const s = getState()
    const all = Object.values(s.maps)
    const want = String(req.karte || '').trim().toLowerCase()
    const map = s.maps[req.karte] || all.find((m) => (m.name || '').trim().toLowerCase() === want) || (!want && all.length === 1 ? all[0] : null)
    if (!map) return { ok: false, fehler: `Keine Karte „${req.karte || ''}" in „${camp.name}". Vorhanden: ${all.map((m) => m.name).join(', ') || 'keine'}.` }
    const res = await exportMapForClaude(map.id, { id: camp.id, name: camp.name })
    return { ok: true, kampagne: { id: camp.id, name: camp.name }, ...res }
  })
  if (run) return run.value
  const app = getClaudeAppState()
  return {
    ok: false, grund: 'spieltisch',
    fehler: backgroundPossible() && app.spieltisch
      ? `In NerdShelf ist gerade der Spieltisch einer anderen Kampagne offen. Bitte ihn schließen (oder den von „${camp.name}" öffnen) und es dann noch einmal versuchen.`
      : `In NerdShelf läuft eine Session im LAN-Direkt-Modus: dann geht das nur bei offenem Spieltisch. Bitte in NerdShelf den Spieltisch von „${camp.name}" öffnen und es dann noch einmal versuchen.`,
  }
}

let busy = false
let again = false
async function processRequests() {
  if (busy) { again = true; return }
  busy = true
  try {
    const list = await claudeRequests().catch(() => [])
    for (const r of list) await handleRequest(r)
  } finally {
    busy = false
    if (again) { again = false; processRequests() }
  }
}

async function handleRequest({ id, body }) {
  let req
  try { req = JSON.parse(body) } catch { return claudeAnswer(id, { ok: false, fehler: 'Anfrage nicht lesbar.' }).catch(() => {}) }
  let res
  try {
    // Bilder brauchen kein Konto.
    if (req.art === 'bilder') res = await queueClaudeImages(req)
    else if (!userId) res = { ok: false, fehler: 'In NerdShelf ist niemand angemeldet. Bitte in NerdShelf anmelden und es dann noch einmal versuchen.' }
    else if (req.art === 'kampagnen') res = { ok: true, ...(await buildMirror()) }
    else if (req.art === 'kampagne_anlegen') res = await createOrUpdateCampaign(req)
    else if (req.art === 'karte_holen') res = await mapForClaude(req)
    else res = { ok: false, fehler: `Unbekannte Anfrage „${req.art}" — ist NerdShelf aktuell?` }
  } catch (e) {
    console.warn('[claude] Anfrage', req.art, e)
    res = { ok: false, fehler: errText(e) }
  }
  await claudeAnswer(id, res).catch((e) => console.warn('[claude] Antwort nicht geschrieben:', errText(e)))
}

// ── Homebrew mit Kampagnen-Ziel ─────────────────────────────────────

const handledBrews = new Set()
let lastInbox = []
async function handleInbox(list) {
  lastInbox = list
  if (!userId) return
  setClaudeAppState({ kartenOhneSpieltisch: backgroundPossible() })
  const fresh = list.filter((f) => /\.nsbrew$/i.test(f.name) && f.ziel?.kampagne && !handledBrews.has(`${f.name}|${f.modified}`) && !waitsForImages(f))
  // Erst alle vormerken: ein zweiter Aufruf währenddessen nimmt sie nicht noch einmal.
  for (const f of fresh) handledBrews.add(`${f.name}|${f.modified}`)
  for (const f of fresh) await importBrew(f)
  // Karten erst nach dem Homebrew derselben Lieferung: Marker verweisen darauf.
  // Auch ohne Karten aufrufen: Gelöschtes fällt so aus der Warteliste.
  const maps = list.filter((f) => /\.nsmap$/i.test(f.name) && f.ziel?.kampagne)
  offerBackgroundMaps(maps, {
    ...tableCtx(),
    campaignOf: async (id) => { const c = await findCampaign(id); return c ? { id: c.id, name: c.name, edition: c.edition } : null },
    tell: (text, tone) => { tellUi({ text, error: tone === 'error' }); scheduleMirror() },
  })
}

async function importBrew(f) {
  const camp = await findCampaign(f.ziel.kampagne).catch(() => null)
  const done = (ergebnis, fehler) => markClaudeInboxDone(f.name, { ergebnis, fehler })
  if (!camp) {
    // Kampagne gehört nicht (mehr) zu diesem Konto: liegen lassen, von Hand importierbar.
    handledBrews.add(`${f.name}|${f.modified}`)
    return
  }
  try {
    const parsed = convertHomebrewInput(await readClaudeInbox(f.name))
    const entries = parsed.entries.map(({ kind, entry }) => ({ kind, entry: { ...entry, source: entry.source || parsed.source || 'HB' } }))
    let hints = []
    if (entries.some((e) => e.entry._base)) hints = applyBaseItems(entries, await loadBaseItems(camp.edition || '5e').catch(() => []))
    const res = await importHomebrewEntries({ entries })
    const ok = res.created + res.updated > 0 || !res.failed.length
    await done({
      ok, art: 'homebrew', kampagne: { id: camp.id, name: camp.name }, neu: res.created, aktualisiert: res.updated,
      fehlgeschlagen: res.failed, hinweise: [...(parsed.warnings || []), ...hints, ...(res.warnings || [])],
    }, !ok)
    tellUi({ text: `Homebrew von Claude für „${camp.name}": ${res.created} neu, ${res.updated} aktualisiert${res.failed.length ? `, ${res.failed.length} fehlgeschlagen` : ''}.` })
  } catch (e) {
    await done({ ok: false, art: 'homebrew', fehler: errText(e), probleme: e?.problems || null }, true)
    tellUi({ text: `Homebrew von Claude (${f.name}) nicht übernommen: ${errText(e)}`, error: true })
  }
}
