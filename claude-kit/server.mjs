// NerdShelf-Werkstatt für Claude Desktop: MCP-Server über stdio
// (JSON-RPC 2.0, eine Nachricht pro Zeile).
//
// Der Lader der Erweiterung (erweiterung/server/index.mjs) startet diese Datei
// aus dem Kit-Ordner, den NerdShelf bei jedem Start aktualisiert. Neue
// Werkzeuge, Anleitungen und Prüfregeln kommen so mit dem nächsten
// NerdShelf-Update an, ohne die Erweiterung neu zu installieren.
//
// Ordner (Standard: Dokumente\NerdShelf\Claude):
//   Kit\        Anleitung, Formate, Vorlagen, Prüfregeln (schreibt NerdShelf)
//   Abenteuer\  eine Bibel je Abenteuer: <kurzname>\bibel.md (+ frueher\)
//   Eingang\    Dateien für NerdShelf (.nsbrew, .nsmap); nach dem Import → erledigt\
//               (bzw. fehler\), mit <name>.ergebnis.json, wenn NerdShelf sie selbst übernommen hat
//   Bilder\     eigene Kartenbilder und Bilder, die NerdShelf für Claude erzeugt
//               (nerdshelf_bilder_erzeugen; Stand in .warteschlange.json, schreibt die App)
//               und SVG-Bilder, die Claude selbst zeichnet (nerdshelf_svg_speichern);
//               in Dateien als "bild:<name>" verwendbar
//   Kampagnen\  Stand der eigenen Kampagnen (kampagnen.json) und geholte Karten (schreibt NerdShelf)
//   Anfragen\   Fragen an NerdShelf (<id>.json) und Antworten (<id>.antwort.json)
// nerdshelf.json: Lebenszeichen der App (läuft, angemeldet, offener Spieltisch).
//
// Erscheint ein neueres Kit, lädt start() es im laufenden Betrieb nach und
// meldet Claude die neuen Werkzeuge (kein Neustart von Claude nötig).
import {
  readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, statSync, renameSync, unlinkSync,
} from 'node:fs'
import { join, extname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createInterface } from 'node:readline'

export const SERVER_VERSION = '1.4.0'
const LEGACY_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']
const DEFAULT_VERSION = '2025-06-18'
const REPO_RAW = 'https://raw.githubusercontent.com/AuchGit/NerdShelf'
const MAX_IMAGE_TOOL_BYTES = 3_500_000
const MAX_MAP_BYTES = 30 * 1024 * 1024
const MAX_SVG_BYTES = 400 * 1024
const KEEP_BIBLE_VERSIONS = 20
const APP_FRESH_MS = 45_000 // so alt darf nerdshelf.json sein, solange NerdShelf läuft
const WAIT_BREW_MS = 30_000
const WAIT_MAP_MS = 50_000
const WAIT_IMAGES_MS = 20_000
const MAX_IMAGE_ORDER = 60
const LIST_IMAGES = 40

export const FOLDERS = {
  kit: 'Kit', abenteuer: 'Abenteuer', eingang: 'Eingang', bilder: 'Bilder', kampagnen: 'Kampagnen', anfragen: 'Anfragen',
}
const IMAGE_MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml' }
// "bild:<dateiname>" — nur mit Bild-Endung, damit Texte wie „Bild: ein Gemälde" bleiben, wie sie sind.
const IMAGE_REF = /^bild:\s*([^\\/:*?"<>|\r\n]+\.(?:png|jpe?g|webp|svg))\s*$/i
const isSvgName = (n) => /\.svg$/i.test(String(n || ''))
const QUEUE_FILE = '.warteschlange.json'
const IMAGE_ARTS = { portrait: 'Porträt', item: 'Gegenstand', handout: 'Handout' }
const PLACEHOLDER_IMAGE = `data:image/png;base64,${'A'.repeat(64)}`

const INSTRUCTIONS = 'NerdShelf-Werkstatt: Für alles rund um den NerdShelf-Spieltisch (D&D-Abenteuer planen, '
  + 'Karten (.nsmap) und Homebrew (.nsbrew) bauen, umwandeln, prüfen und an NerdShelf schicken, '
  + 'Bilder für NSCs, Gegenstände und Handouts erzeugen lassen, '
  + 'Kampagnen ansehen und anlegen, Karten einer Kampagne holen und ersetzen) '
  + 'rufe zuerst nerdshelf_start auf. Es liefert die verbindliche, aktuelle Arbeitsanweisung.'

// ── kleine Helfer ──────────────────────────────────────────────────────

const text = (t) => ({ content: [{ type: 'text', text: t }] })
const fail = (t) => ({ content: [{ type: 'text', text: t }], isError: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const low = (v) => String(v ?? '').trim().toLowerCase()

// "1.1.56" → [1, 1, 56]; true, wenn a neuer als b ist.
const versionParts = (v) => String(v || '0').split(/[^0-9]+/).filter(Boolean).map(Number)
export function newerVersion(a, b) {
  const x = versionParts(a); const y = versionParts(b)
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0)
  }
  return false
}

function readJson(path) {
  try { return JSON.parse(readFileSync(path, 'utf8')) } catch { return null }
}

/** Kurzname eines Abenteuers: klein, ohne Umlaute, nur a–z, 0–9 und "-". */
export function slug(name) {
  return String(name || '').toLowerCase().replace(/ß/g, 'ss').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48)
}

/**
 * Dateiname eines bestellten Bilds — wie in NerdShelf (imageFileName): klein, ohne Umlaute, .jpg.
 * Mit ext ".svg" der Name eines selbst gezeichneten SVG-Bilds.
 */
export function imageName(name, ext = '.jpg') {
  const b = String(name || '').replace(/^bild:\s*/i, '').trim().replace(/\.(png|jpe?g|webp|svg)$/i, '').toLowerCase().replace(/ß/g, 'ss')
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60)
  return b ? `${b}${ext}` : null
}

/**
 * Selbst gezeichnetes SVG prüfen und für die Anzeige als Bild herrichten
 * (fehlende Namensräume ergänzen). Liefert { svg, problems, hints, width, height }.
 * Ein SVG wird in NerdShelf wie ein Bild geladen: Skripte, eingebettetes HTML und
 * Verweise nach außen gehen dort nicht, deshalb sind sie hier Fehler.
 */
export function checkSvg(raw, art = '') {
  let svg = String(raw ?? '').replace(/^\uFEFF/, '').trim()
  const problems = []
  const hints = []
  if (!svg) return { svg, problems: ['svg ist leer.'], hints }
  if (Buffer.byteLength(svg) > MAX_SVG_BYTES) problems.push(`Zu groß (${fmtSize(Buffer.byteLength(svg))}, höchstens ${fmtSize(MAX_SVG_BYTES)}): Pfade vereinfachen, Wiederholungen mit <use> oder <pattern>.`)
  const open = /<svg\b[^>]*>/i.exec(svg)
  if (!open || /\S/.test(svg.slice(0, open.index).replace(/<\?xml[\s\S]*?\?>/g, '').replace(/<!--[\s\S]*?-->/g, ''))) {
    problems.push('Muss mit <svg …> beginnen (davor höchstens <?xml …?> und Kommentare).')
    return { svg, problems, hints }
  }
  if (!/<\/svg>\s*$/i.test(svg)) problems.push('Muss mit </svg> enden.')
  if (/<!DOCTYPE|<!ENTITY/i.test(svg)) problems.push('Ohne <!DOCTYPE> und <!ENTITY>.')
  if (/<script\b/i.test(svg)) problems.push('Ohne <script>.')
  if (/<foreignObject\b/i.test(svg)) problems.push('Ohne <foreignObject> (kein HTML im Bild).')
  if (/\son[a-z]+\s*=/i.test(svg)) problems.push('Ohne Ereignis-Attribute (onload, onclick …).')
  if (/javascript:/i.test(svg)) problems.push('Ohne javascript:-Verweise.')
  if (/\bhref\s*=\s*["'](?!\s*(?:#|data:image\/))/i.test(svg) || /url\((?!\s*["']?\s*(?:#|data:image\/))/i.test(svg) || /@import\b/i.test(svg)) {
    problems.push('Nur Verweise innerhalb der Datei (#id) oder eingebettete data:image-Bilder: Verweise nach außen (Links, Schriften, Bilder aus dem Netz) lädt NerdShelf nicht.')
  }
  let tag = open[0]
  const attr = (n) => new RegExp(`\\s${n}\\s*=\\s*["']([^"']*)["']`, 'i').exec(tag)?.[1]
  const vb = String(attr('viewBox') || '').trim().split(/[\s,]+/).map(Number)
  const px = (v) => { const m = /^\s*([0-9.]+)\s*(px)?\s*$/i.exec(String(v ?? '')); return m && Number(m[1]) > 0 ? Number(m[1]) : null }
  const width = vb.length === 4 && vb[2] > 0 ? vb[2] : px(attr('width'))
  const height = vb.length === 4 && vb[3] > 0 ? vb[3] : px(attr('height'))
  if (!width || !height) problems.push('viewBox fehlt (z. B. viewBox="0 0 512 512").')
  if (!/\sxmlns\s*=/.test(tag)) tag = tag.replace(/^<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"')
  if (/\bxlink:/.test(svg) && !/\sxmlns:xlink\s*=/.test(tag)) tag = tag.replace(/^<svg\b/i, '<svg xmlns:xlink="http://www.w3.org/1999/xlink"')
  svg = svg.slice(0, open.index) + tag + svg.slice(open.index + open[0].length)
  if (problems.length) return { svg, problems, hints }
  // Hinweise: detailliert statt Symbol.
  const shapes = (svg.match(/<(?:path|circle|ellipse|rect|polygon|polyline|line)\b/gi) || []).length
  if (shapes < 25) hints.push(`Nur ${shapes} Formen: wirkt eher wie ein Symbol. Detaillierter zeichnen (Hintergrund, Grundformen, Schatten, Lichter, Kleinteile, Kontur).`)
  if (!/<(?:linear|radial)Gradient\b/i.test(svg)) hints.push('Keine Verläufe: mit linearGradient/radialGradient für Licht und Schatten wirkt es plastischer.')
  if ((art === 'portrait' || art === 'item') && width && height && Math.abs(width - height) / Math.max(width, height) > 0.02) {
    hints.push(`${art === 'portrait' ? 'Porträts' : 'Gegenstände'} quadratisch anlegen (viewBox="0 0 512 512"): Tokens werden rund ausgeschnitten.`)
  }
  return { svg, problems, hints, width, height }
}

/** Nur ein Dateiname, kein Pfad. */
function safeName(name) {
  const n = String(name || '').trim()
  if (!n || n.length > 120 || /[\\/:*?"<>|]/.test(n) || n.startsWith('.') || n.includes('..')) return null
  return n
}

const fmtDate = (ms) => {
  const d = new Date(ms)
  const p = (v) => String(v).padStart(2, '0')
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`
}
const fmtSize = (n) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)

/** Breite × Höhe aus dem Dateikopf (PNG, JPEG, WebP), sonst null. */
export function imageSize(buf) {
  if (!buf || buf.length < 30) return null
  if (buf.readUInt32BE(0) === 0x89504e47) return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) { i++; continue }
      const m = buf[i + 1]
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue }
      const len = buf.readUInt16BE(i + 2)
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
        return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) }
      }
      i += 2 + len
    }
    return null
  }
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    const kind = buf.toString('ascii', 12, 16)
    if (kind === 'VP8 ') return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff }
    if (kind === 'VP8L') {
      const b = buf.readUInt32LE(21)
      return { width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1 }
    }
    if (kind === 'VP8X') return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) }
  }
  return null
}

function listDir(dir, filter = () => true) {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isFile() && filter(d.name))
      .map((d) => {
        const st = statSync(join(dir, d.name))
        return { name: d.name, size: st.size, mtime: st.mtimeMs }
      })
  } catch { return [] }
}

// ── Server ─────────────────────────────────────────────────────────────

/**
 * @param {object} o
 * @param {string} o.base     Arbeitsordner (Dokumente\NerdShelf\Claude)
 * @param {string} o.kitDir   Ordner mit Anleitung, Formaten und Prüfregeln
 * @param {string} [o.loaderVersion]
 * @param {object} [o.client] Client aus initialize (beim Nachladen eines neuen Kits)
 * @param {number} [o.waitScale] Wartezeiten skalieren (Tests)
 * @param {(msg: string) => void} [o.log]
 */
export function createServer({ base, kitDir, loaderVersion = null, client: initialClient = null, waitScale = 1, log = () => {} }) {
  const dir = (k) => join(base, FOLDERS[k])
  for (const k of ['abenteuer', 'eingang', 'bilder']) {
    try { mkdirSync(dir(k), { recursive: true }) } catch { /* nur lesen geht auch */ }
  }

  const kitIndex = () => readJson(join(kitDir, 'index.json')) || { version: '?', files: [] }
  const kitFiles = () => (kitIndex().files || []).filter((f) => existsSync(join(kitDir, f.name)))

  let validator = null
  async function v() {
    // Mit Kit-Version in der Adresse: nach dem Nachladen eines neuen Kits nicht die alten Prüfregeln.
    if (!validator) validator = await import(`${pathToFileURL(join(kitDir, 'validate.mjs')).href}?kit=${encodeURIComponent(kitIndex().version || '')}`)
    return validator
  }

  // ── Verbindung zur laufenden App ──
  /** Lebenszeichen von NerdShelf, wenn die App gerade läuft, sonst null. */
  function appState() {
    const s = readJson(join(base, 'nerdshelf.json'))
    return s && Date.now() - Number(s.zeit || 0) < APP_FRESH_MS ? s : null
  }
  /** Frage an NerdShelf stellen und auf die Antwort warten. */
  async function ask(art, data = {}, timeout = 20_000) {
    if (!appState()) return { offline: true }
    mkdirSync(dir('anfragen'), { recursive: true })
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
    const p = join(dir('anfragen'), `${id}.json`)
    const answer = join(dir('anfragen'), `${id}.antwort.json`)
    writeFileSync(`${p}.tmp-ns`, JSON.stringify({ ...data, art, gestellt: new Date().toISOString() }))
    renameSync(`${p}.tmp-ns`, p)
    const until = Date.now() + timeout * waitScale
    while (Date.now() < until) {
      await sleep(200)
      if (existsSync(answer)) {
        const r = readJson(answer)
        try { unlinkSync(answer) } catch { /* egal */ }
        if (r) return r
      }
    }
    try { unlinkSync(p) } catch { /* schon abgeholt */ }
    return { timeout: true }
  }
  const OFFLINE = 'NerdShelf läuft gerade nicht (oder ist älter als dieses Kit). Bitte NerdShelf öffnen, anmelden und es dann noch einmal versuchen.'
  const NO_ANSWER = 'NerdShelf hat nicht rechtzeitig geantwortet. Ist die App offen und angemeldet? Bitte gleich noch einmal versuchen.'
  const askFailed = (r) => (r.offline ? OFFLINE : r.timeout ? NO_ANSWER : r.fehler || 'Unbekannter Fehler in NerdShelf.')

  const readMirror = () => readJson(join(dir('kampagnen'), 'kampagnen.json'))
  /** Kampagnen: frisch aus NerdShelf, sonst der zuletzt gespeicherte Stand. */
  async function campaignsData(fresh = true) {
    if (fresh) {
      const r = await ask('kampagnen', {}, 15_000)
      if (r.ok && Array.isArray(r.kampagnen)) return { data: r, frisch: true }
      return { data: readMirror(), frisch: false, warum: askFailed(r) }
    }
    return { data: readMirror(), frisch: false }
  }
  function findCampaign(data, ref) {
    const list = data?.kampagnen || []
    const want = low(ref)
    if (!want) return null
    const partial = list.filter((c) => low(c.name).includes(want))
    return list.find((c) => c.id === ref) || list.find((c) => low(c.name) === want) || (partial.length === 1 ? partial[0] : null)
  }
  const campaignList = (data) => (data?.kampagnen || []).map((c) => `„${c.name}"`).join(', ') || 'keine'

  function heartbeat(client) {
    const idx = kitIndex()
    const info = {
      server: SERVER_VERSION, loader: loaderVersion, kit: idx.version, app: idx.app || null,
      client: client || null, gestartet: new Date().toISOString(),
    }
    try { writeFileSync(join(base, 'verbindung.json'), JSON.stringify(info, null, 2)) } catch { /* egal */ }
  }

  // ── Bilder ("bild:<name>") ──
  function imagePath(name) {
    const n = safeName(name)
    if (!n || !IMAGE_MIME[extname(n).toLowerCase()]) return null
    const p = join(dir('bilder'), n)
    return existsSync(p) ? p : null
  }
  /** Jeden "bild:"-Verweis durch fn(name, pfad) ersetzen (null = so lassen). */
  function mapImageRefs(node, fn, path = []) {
    if (typeof node === 'string') {
      const m = IMAGE_REF.exec(node)
      if (!m) return node
      const r = fn(m[1].trim(), path)
      return r == null ? node : r
    }
    if (Array.isArray(node)) return node.map((x, i) => mapImageRefs(x, fn, [...path, i]))
    if (node && typeof node === 'object') {
      const out = {}
      for (const [k, x] of Object.entries(node)) out[k] = mapImageRefs(x, fn, [...path, k])
      return out
    }
    return node
  }
  // Das Bild einer Kartenebene (levels[i].image) — dafür taugt kein SVG.
  const isLevelImage = (path) => path.length === 3 && path[0] === 'levels' && path[2] === 'image'
  const dataUrl = (p) => `data:${IMAGE_MIME[extname(p).toLowerCase()]};base64,${readFileSync(p).toString('base64')}`

  /** Stand der Bilder, die NerdShelf gerade für Claude erzeugt (schreibt die App). */
  function imageQueue() {
    const q = readJson(join(dir('bilder'), QUEUE_FILE))
    return q && Array.isArray(q.bilder) ? q : { bilder: [] }
  }
  const openImages = (q = imageQueue()) => q.bilder.filter((b) => b.status !== 'fehler')
  const isImageFile = (n) => !n.startsWith('.') && !!IMAGE_MIME[extname(n).toLowerCase()]
  function imageEta(q = imageQueue()) {
    const n = openImages(q).length
    const secs = n * (Number(q.sekundenProBild) || 50)
    return n ? (secs < 90 ? `etwa ${Math.max(10, Math.round(secs / 10) * 10)} s` : `etwa ${Math.round(secs / 60)} min`) : null
  }

  /**
   * Datei prüfen wie NerdShelf beim Import. Bilder: vorhandene setzt real: true
   * gleich ein; bestellte, noch nicht fertige bleiben als "bild:<name>" stehen —
   * die setzt NerdShelf ein, sobald sie fertig sind (Liste in `waiting`).
   */
  async function check(raw, { real = false } = {}) {
    let data
    if (raw && typeof raw === 'object') data = raw
    else {
      try { data = JSON.parse(String(raw ?? '')) } catch (e) {
        return { ok: false, problems: [`Kein gültiges JSON: ${e.message}`] }
      }
    }
    const pending = new Set(openImages().map((b) => b.name))
    const waiting = new Set()
    const missing = new Set()
    const svgOnMap = new Set()
    // Schreibweise an den Dateinamen anpassen ("bild:Hexe Mara.jpg" → "bild:hexe-mara.jpg").
    // Fehlt ein Bild und ist keins bestellt, springt ein gleichnamiges SVG ein.
    data = mapImageRefs(data, (ref, path) => {
      const svg = isSvgName(ref)
      if (svg && isLevelImage(path)) { svgOnMap.add(ref); return null }
      if (imagePath(ref)) return null
      const canon = imageName(ref, svg ? '.svg' : '.jpg')
      if (canon && imagePath(canon)) return `bild:${canon}`
      if (!svg && canon && pending.has(canon)) { waiting.add(canon); return `bild:${canon}` }
      const alt = !svg && !isLevelImage(path) && imageName(ref, '.svg')
      if (alt && imagePath(alt)) return `bild:${alt}`
      missing.add(ref)
      return null
    })
    if (missing.size || svgOnMap.size) {
      return {
        ok: false,
        problems: [
          ...[...svgOnMap].map((n) => `„${n}": SVG geht nur für Porträts, Gegenstände und Handouts, nicht als Bild einer Kartenebene.`),
          ...[...missing].map((n) => `Bild „${n}" gibt es nicht: weder im Bilder-Ordner (${dir('bilder')}) noch bei NerdShelf bestellt. `
            + 'Mit nerdshelf_bilder_erzeugen bestellen (Name wie im Verweis), als SVG zeichnen (nerdshelf_svg_speichern) oder den Verweis weglassen.'),
        ],
      }
    }
    if (real) data = mapImageRefs(data, (ref) => { const p = imagePath(ref); return p ? dataUrl(p) : null })
    // Geprüft wird mit Platzhaltern statt der Bilder.
    const resolved = mapImageRefs(data, () => PLACEHOLDER_IMAGE)
    const wait = [...waiting]
    const val = await v()
    try {
      if (val.isNsMap(resolved)) {
        const r = val.parseNsMap(resolved)
        const counts = r.levels.map((l) => `${l.name}: ${l.walls.length} Wände, ${l.lights.length} Lichter`
          + `${l.markers.length ? `, ${l.markers.length} Marker` : ''}${l.tokens?.length ? `, ${l.tokens.length} Figuren` : ''}`)
        return {
          ok: true, kind: 'nsmap', data, warnings: r.warnings, waiting: wait,
          summary: `Karte „${r.name}", ${r.cols} × ${r.rows} Felder, ${r.levels.length} Ebene(n), ${r.transitions.length} Übergänge.\n${counts.join('\n')}`,
        }
      }
      if (val.isHomebrewFile(resolved)) {
        const r = val.parseHomebrewFile(resolved)
        return {
          ok: true, kind: 'nsbrew', data, warnings: [...r.warnings, ...missingImageHints(resolved)], waiting: wait,
          summary: `Homebrew „${r.name || resolved.name || 'ohne Namen'}" (Quelle ${r.source}): ${val.describeCounts(r.counts) || 'keine Einträge'}.`,
        }
      }
    } catch (e) {
      return { ok: false, problems: e.problems || [e.message || String(e)] }
    }
    return { ok: false, problems: ['Weder Karte ("format": "nerdshelf-map") noch Homebrew ("format": "nerdshelf-homebrew").'] }
  }

  /** Eigene NSCs, Monster und Items ohne Bild (Kopien offizieller Kreaturen haben ihres schon). */
  function missingImageHints(file) {
    const without = (list, key) => (Array.isArray(list) ? list : [])
      .filter((e) => e && typeof e === 'object' && !e._copy && !e[key] && !e[`${key}Url`])
      .map((e) => String(e.name || '?'))
    const few = (names) => `${names.slice(0, 8).join(', ')}${names.length > 8 ? ` und ${names.length - 8} weitere` : ''}`
    const npcs = without(file.monster, 'token')
    const items = without(file.item, 'image')
    if (!npcs.length && !items.length) return []
    const what = [npcs.length ? `NSCs/Monster: ${few(npcs)}` : '', items.length ? `Items: ${few(items)}` : ''].filter(Boolean).join('; ')
    return [`Ohne Bild (${what}). Bilder gehören dazu: mit nerdshelf_bilder_erzeugen bestellen und als "bild:<name>.jpg" eintragen `
      + '(token bzw. image), geht das nicht, SVG-Ersatz. Nur weglassen, wenn der Nutzer ausdrücklich keine Bilder will.']
  }

  const report = (r) => (r.ok
    ? `OK. ${r.summary}${r.warnings.length ? `\n\nHinweise (${r.warnings.length}):\n- ${r.warnings.join('\n- ')}` : '\nKeine Hinweise.'}`
      + `${r.waiting?.length ? `\n\nBilder in Arbeit (${r.waiting.length}): ${r.waiting.join(', ')} — NerdShelf setzt sie ein, sobald sie fertig sind.` : ''}`
    : `Nicht in Ordnung (${r.problems.length}):\n- ${r.problems.join('\n- ')}`)

  // ── Werkzeuge ──
  const TOOLS = [
    {
      name: 'nerdshelf_start',
      title: 'NerdShelf: Anleitung und Überblick',
      description: 'IMMER zuerst aufrufen, bevor du etwas für NerdShelf planst, baust, umwandelst oder prüfst '
        + '(D&D-Abenteuer, Karten für den Spieltisch, Homebrew wie NPCs, Items, Zauber, Klassen). '
        + 'Liefert die verbindliche, aktuelle Arbeitsanweisung, die Liste der Kit-Dateien, die gespeicherten Abenteuer, '
        + 'die Bilder im Bilder-Ordner und den Stand von NerdShelf. Einmal pro Chat reicht.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      run: () => startText(),
    },
    {
      name: 'nerdshelf_datei',
      title: 'NerdShelf: Kit-Datei lesen',
      description: 'Liest eine Datei aus dem NerdShelf-Kit: Formatbeschreibungen (kartenformat.md, homebrew-format.md), '
        + 'Vorlagen (vorlage.nsbrew, vorlage.nsmap), Python-Werkzeuge für die Code-Umgebung (nsmap.py, beispiel_taverne.py), '
        + 'die Bibel-Vorlage und Stil-Vorschaubilder. Die Liste steht in nerdshelf_start.',
      inputSchema: {
        type: 'object',
        properties: { name: { type: 'string', description: 'Dateiname aus der Kit-Liste, z. B. homebrew-format.md' } },
        required: ['name'], additionalProperties: false,
      },
      run: ({ name }) => kitFile(name),
    },
    {
      name: 'nerdshelf_pruefen',
      title: 'NerdShelf: Datei prüfen',
      description: 'Prüft eine Karte (.nsmap) oder Homebrew-Datei (.nsbrew) mit denselben Regeln wie NerdShelf beim Import '
        + 'und meldet Fehler und Hinweise (bei Karten auch Lücken in Wänden, Lichter in Wänden und Räume ohne Zugang). '
        + 'Bilder aus dem Bilder-Ordner, mit nerdshelf_bilder_erzeugen bestellte und mit nerdshelf_svg_speichern gespeicherte dürfen als "bild:<dateiname>" stehen.',
      inputSchema: {
        type: 'object',
        properties: {
          inhalt: { type: 'string', description: 'Kompletter Dateiinhalt als JSON-Text' },
          dateiname: { type: 'string', description: 'Optional, nur für die Meldung' },
        },
        required: ['inhalt'], additionalProperties: false,
      },
      run: async ({ inhalt, dateiname }) => {
        const r = await check(inhalt)
        return r.ok ? text(`${dateiname ? `${dateiname}: ` : ''}${report(r)}`) : fail(`${dateiname ? `${dateiname}: ` : ''}${report(r)}`)
      },
    },
    {
      name: 'nerdshelf_senden',
      title: 'NerdShelf: Datei an NerdShelf schicken',
      description: 'Prüft eine fertige .nsbrew- oder .nsmap-Datei und legt sie in den Eingang von NerdShelf. '
        + 'Gehört die Datei zu einem Abenteuer, IMMER mit "abenteuer" (Kurzname) schicken: dann ordnet NerdShelf alle NSCs, Items, '
        + 'Handouts usw. diesem Abenteuer zu und nimmt die Kampagne, die zum Abenteuer gespeichert ist. '
        + 'Mit Kampagne übernimmt NerdShelf die Datei selbst: Homebrew sofort, Karten ebenfalls (auch bei geschlossenem Spieltisch, '
        + 'außer im LAN-Direkt-Modus); das Ergebnis kommt zurück. Karten und Dateien eines Abenteuers ohne Kampagne werden abgelehnt: '
        + 'dann den Nutzer einmal nach der Kampagne fragen. Einzelnes Homebrew ohne Abenteuer und ohne Kampagne meldet NerdShelf zum Importieren. '
        + 'Mit zusätzlich "karte" (Name oder Id) ERSETZT eine Karte die vorhandene: Ebenen, Wände, Lichter und Marker kommen neu, '
        + 'Tokens, aufgedeckter Nebel und Journal bleiben, die alte Fassung wird gesichert. '
        + 'Eine Datei mit gleichem Namen wird ersetzt. "bild:<dateiname>" wird durch das Bild aus dem Bilder-Ordner ersetzt; '
        + 'ist ein bestelltes Bild noch nicht fertig, wartet NerdShelf damit und übernimmt die Datei danach von selbst. '
        + 'Für Karten mit in der Code-Umgebung gezeichneten Bildern ist die Datei zu groß: die gibst du als Download '
        + '(mit "ziel" vorne in der Datei holt NerdShelf sie aus dem Download-Ordner, wenn der Nutzer das eingeschaltet hat).',
      inputSchema: {
        type: 'object',
        properties: {
          dateiname: { type: 'string', description: 'z. B. folterkeller-homebrew.nsbrew oder folterkeller-keller.nsmap' },
          inhalt: { type: 'string', description: 'Kompletter Dateiinhalt als JSON-Text' },
          abenteuer: { type: 'string', description: 'Kurzname des Abenteuers, zu dem die Datei gehört (ordnet die Einträge zu, bestimmt die Kampagne)' },
          kampagne: { type: 'string', description: 'Optional: Kampagne (Name oder Id), in die NerdShelf die Datei selbst übernimmt; sonst die des Abenteuers' },
          karte: { type: 'string', description: 'Optional, nur Karten: vorhandene Karte der Kampagne (Name oder Id), die ersetzt wird' },
          ohne_kampagne: { type: 'boolean', description: 'Nur wenn der Nutzer es ausdrücklich will: Karte bzw. Abenteuer-Datei ohne Kampagne in den Eingang legen' },
        },
        required: ['dateiname', 'inhalt'], additionalProperties: false,
      },
      run: ({ dateiname, inhalt, kampagne, karte, abenteuer, ohne_kampagne: ohne }) => send(dateiname, inhalt, kampagne, karte, abenteuer, ohne),
    },
    {
      name: 'nerdshelf_kampagnen',
      title: 'NerdShelf: Kampagnen ansehen',
      description: 'Zeigt die Kampagnen, die der Nutzer in NerdShelf leitet: Beschreibung, Beitrittscode, Spieler mit Charakteren '
        + '(Volk, Klassen, Stufe, HP, AC) und Karten mit Ebenen und Feldzahl. Aufrufen, bevor du für eine Kampagne baust '
        + '(z. B. Begegnungen auf die Gruppe abstimmen) oder eine Karte holst bzw. ersetzt.',
      inputSchema: {
        type: 'object',
        properties: { kampagne: { type: 'string', description: 'Optional: nur diese Kampagne (Name oder Id)' } },
        additionalProperties: false,
      },
      run: ({ kampagne }) => showCampaigns(kampagne),
    },
    {
      name: 'nerdshelf_kampagne_anlegen',
      title: 'NerdShelf: Kampagne anlegen',
      description: 'Legt in NerdShelf eine neue Kampagne an, die der Nutzer leitet; gibt es schon eine gleichnamige, wird nur ihre '
        + 'Beschreibung aktualisiert. Danach treten Spieler mit dem Beitrittscode bei. NerdShelf muss laufen und angemeldet sein. '
        + 'Vorher kurz mit dem Nutzer abstimmen (Name, Edition).',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Name der Kampagne' },
          beschreibung: { type: 'string', description: 'Optional: kurze Beschreibung (Klappentext für die Spieler)' },
          edition: { type: 'string', enum: ['5e', '5.5e'], description: 'Regel-Edition: 5e (2014) oder 5.5e (2024), Standard 5e' },
        },
        required: ['name'], additionalProperties: false,
      },
      run: (a) => createCampaign(a),
    },
    {
      name: 'nerdshelf_karte_holen',
      title: 'NerdShelf: Karte einer Kampagne holen',
      description: 'Holt eine vorhandene Karte aus einer Kampagne als .nsmap-Text, dazu Vorschaubilder je Ebene mit Raster und '
        + 'Rasterzahlen (alle 5 Felder): Wände rot, Türen orange, Fenster türkis, Zäune blau, Lichter gelb, Übergänge lila, Marker pink, '
        + 'Figuren als Kreise (NSCs weiß, Spieler blau). '
        + 'Zum Bearbeiten den Text ändern und mit nerdshelf_senden (kampagne und karte) zurückschicken. '
        + 'Bilder stehen als "nerdshelf:karte/…" in der Datei: so lassen, dann bleibt das Bild. '
        + 'NerdShelf muss laufen; der Spieltisch muss nicht offen sein (außer im LAN-Direkt-Modus).',
      inputSchema: {
        type: 'object',
        properties: {
          kampagne: { type: 'string', description: 'Kampagne (Name oder Id)' },
          karte: { type: 'string', description: 'Karte (Name oder Id); bei nur einer Karte optional' },
        },
        required: ['kampagne'], additionalProperties: false,
      },
      run: ({ kampagne, karte }) => fetchMap(kampagne, karte),
    },
    {
      name: 'abenteuer_bibel_lesen',
      title: 'NerdShelf: Abenteuer-Bibel lesen',
      description: 'Liest die gespeicherte Abenteuer-Bibel (das Gedächtnis eines Abenteuers). '
        + 'Zu Beginn jeder Arbeit an einem bestehenden Abenteuer aufrufen. Die vorhandenen Kurznamen stehen in nerdshelf_start.',
      inputSchema: {
        type: 'object',
        properties: { kurzname: { type: 'string', description: 'Kurzname des Abenteuers, z. B. folterkeller' } },
        required: ['kurzname'], additionalProperties: false,
      },
      run: ({ kurzname }) => readBible(kurzname),
    },
    {
      name: 'abenteuer_bibel_speichern',
      title: 'NerdShelf: Abenteuer-Bibel speichern',
      description: 'Speichert die vollständige, aktualisierte Abenteuer-Bibel (ganzer Text, nicht nur die Änderung). '
        + 'Nach jedem Schritt aufrufen, der etwas hinzufügt, ändert oder baut. Die vorige Fassung bleibt als Sicherung erhalten. '
        + '"name" (Titel des Abenteuers) und "kampagne" (NerdShelf-Kampagne, in die alles gehört) merkt sich NerdShelf zum Abenteuer; '
        + 'einmal angeben reicht, nerdshelf_senden mit "abenteuer" nimmt sie danach von selbst.',
      inputSchema: {
        type: 'object',
        properties: {
          kurzname: { type: 'string', description: 'Kurzname des Abenteuers (klein, ohne Leerzeichen), z. B. folterkeller' },
          inhalt: { type: 'string', description: 'Vollständige Bibel als Markdown' },
          name: { type: 'string', description: 'Optional: Titel des Abenteuers, z. B. "Der dreizehnte Schlag" (so heißt es in NerdShelf beim Homebrew)' },
          kampagne: { type: 'string', description: 'Optional: Kampagne (Name oder Id), in die das Abenteuer gehört — einmal erfragen, dann hier angeben' },
        },
        required: ['kurzname', 'inhalt'], additionalProperties: false,
      },
      run: ({ kurzname, inhalt, name, kampagne }) => saveBible(kurzname, inhalt, name, kampagne),
    },
    {
      name: 'nerdshelf_bild',
      title: 'NerdShelf: Kartenbild ansehen',
      description: 'Zeigt ein Bild aus dem Bilder-Ordner (z. B. eine eigene Karte, für die du Wände und Lichter einrichten sollst, '
        + 'oder ein erzeugtes Porträt, das du prüfen willst). Sehr große Bilder bitte stattdessen in den Chat ziehen lassen.',
      inputSchema: {
        type: 'object',
        properties: { name: { type: 'string', description: 'Dateiname im Bilder-Ordner' } },
        required: ['name'], additionalProperties: false,
      },
      run: ({ name }) => showImage(name),
    },
    {
      name: 'nerdshelf_bilder_erzeugen',
      title: 'NerdShelf: Bilder erzeugen',
      description: 'Bestellt Bilder bei NerdShelf: Porträts für NSCs und Monster (art "portrait"), Gegenstände ("item") und '
        + 'Handouts ("handout"). NerdShelf erzeugt sie nacheinander über einen Bilddienst und legt sie in den Bilder-Ordner; '
        + 'in Dateien verweist du mit "bild:<name>.jpg" darauf (Kreaturen: "token", Gegenstände und Handouts: "image"). '
        + 'Beschreibungen auf Englisch, konkret und sichtbar (Aussehen, Kleidung, Material, Stimmung), ohne Namen und ohne Schrift im Bild; '
        + 'den gemeinsamen Bildstil des Abenteuers als "stil". Nicht warten: Dateien mit Verweisen auf noch nicht fertige Bilder '
        + 'kannst du gleich prüfen und schicken, NerdShelf übernimmt sie, sobald die Bilder da sind. Vorhandene Bilder werden nur mit '
        + '"neu": true ersetzt. NerdShelf muss dafür laufen (Anmeldung nicht nötig). Stand: nerdshelf_bilder_stand.',
      inputSchema: {
        type: 'object',
        properties: {
          bilder: {
            type: 'array', minItems: 1, maxItems: MAX_IMAGE_ORDER,
            items: {
              type: 'object',
              properties: {
                name: { type: 'string', description: 'Dateiname ohne Pfad, z. B. mara-die-hexe (wird zu mara-die-hexe.jpg)' },
                art: { type: 'string', enum: Object.keys(IMAGE_ARTS), description: 'portrait (NSC, Monster), item (Gegenstand) oder handout' },
                beschreibung: { type: 'string', description: 'Was zu sehen ist, auf Englisch, 1–3 Sätze' },
              },
              required: ['name', 'art', 'beschreibung'], additionalProperties: false,
            },
          },
          stil: { type: 'string', description: 'Gemeinsamer Bildstil auf Englisch (aus der Bibel), z. B. "ink and watercolor, muted earthy colors"' },
          neu: { type: 'boolean', description: 'Vorhandene Bilder gleichen Namens neu erzeugen (Standard: nein)' },
        },
        required: ['bilder'], additionalProperties: false,
      },
      run: (a) => orderImages(a),
    },
    {
      name: 'nerdshelf_bilder_stand',
      title: 'NerdShelf: Stand der Bilder',
      description: 'Zeigt, welche bestellten Bilder fertig, noch in Arbeit oder gescheitert sind, und die zuletzt erzeugten. '
        + 'Mit "warten" (Sekunden, höchstens 50) wartet es, bis alle fertig sind.',
      inputSchema: {
        type: 'object',
        properties: { warten: { type: 'number', description: 'Optional: so lange auf fertige Bilder warten (Sekunden, höchstens 50)' } },
        additionalProperties: false,
      },
      run: (a) => imageStatus(a),
    },
    {
      name: 'nerdshelf_svg_speichern',
      title: 'NerdShelf: SVG-Bild speichern',
      description: 'Ersatz, wenn nerdshelf_bilder_erzeugen nicht geht (NerdShelf zu und der Nutzer will es nicht öffnen, Bestellung '
        + 'gescheitert) oder der Nutzer SVG will: ein selbst gezeichnetes, detailliertes SVG als Porträt, Gegenstand oder Handout '
        + 'in den Bilder-Ordner legen. Verweis in Dateien: "bild:<name>.svg"; Verweise auf ein fehlendes, nicht bestelltes '
        + '"bild:<name>.jpg" nehmen ein gleichnamiges SVG von selbst. NerdShelf wandelt es beim Übernehmen in ein normales Bild um. '
        + 'Eigenständig: viewBox, keine Skripte, kein HTML, keine Verweise nach außen. Nicht für Kartenbilder. Braucht NerdShelf nicht.',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Dateiname ohne Pfad, z. B. mara-die-hexe (wird zu mara-die-hexe.svg)' },
          svg: { type: 'string', description: 'Das vollständige SVG, <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">…</svg>' },
          art: { type: 'string', enum: Object.keys(IMAGE_ARTS), description: 'portrait (NSC, Monster), item (Gegenstand) oder handout' },
        },
        required: ['name', 'svg'], additionalProperties: false,
      },
      run: (a) => saveSvg(a),
    },
  ]

  function startText() {
    const idx = kitIndex()
    let guide = ''
    try { guide = readFileSync(join(kitDir, 'anleitung.md'), 'utf8') } catch { guide = '(anleitung.md fehlt im Kit)' }
    const files = kitFiles()
      .map((f) => `- ${f.name}${f.beschreibung ? ` — ${f.beschreibung}` : ''} (${fmtSize(f.groesse || 0)})`)
    const adventures = listBibles().map((a) => {
      const m = adventureMeta(a.kurzname)
      return `- ${a.kurzname} — „${m.name}", Kampagne: ${m.kampagne ? `„${m.kampagne.name}"` : 'noch keine (vor dem ersten Senden einmal fragen)'}`
        + ` — zuletzt geändert ${fmtDate(a.mtime)}`
    })
    const allImages = listDir(dir('bilder'), isImageFile).sort((a, b) => b.mtime - a.mtime)
    const images = allImages.slice(0, LIST_IMAGES).map((f) => {
      let size = null
      try { size = imageSize(readFileSync(join(dir('bilder'), f.name))) } catch { /* egal */ }
      return `- bild:${f.name} — ${size ? `${size.width} × ${size.height} px, ` : ''}${fmtSize(f.size)}`
    })
    if (allImages.length > LIST_IMAGES) images.push(`- … und ${allImages.length - LIST_IMAGES} ältere`)
    const queue = imageQueue()
    const open = openImages(queue)
    const failedImages = queue.bilder.filter((b) => b.status === 'fehler')
    const inbox = listDir(dir('eingang'), (n) => /\.(nsbrew|nsmap)$/i.test(n))
    const app = appState()
    const mirror = readMirror()
    const camps = (mirror?.kampagnen || []).map((c) => `- ${c.name} (${c.edition || '5e'}): ${(c.spieler || []).length} Spieler, ${(c.karten || []).length} Karte(n)`)
    const appLine = !app ? 'läuft gerade nicht' : `läuft${app.angemeldet ? ', angemeldet' : ', NICHT angemeldet'}${app.spieltisch ? ', ein Spieltisch ist offen' : ''}`
    const imageService = !app ? 'unbekannt (NerdShelf läuft nicht)'
      : app.bildSchluessel ? 'mit eigenem Schlüssel — schnell, etwa ein Bild alle 5 s'
        : 'kostenlos ohne Schlüssel — etwa ein Bild pro Minute, kleines Logo in der Ecke'
    const tag = idx.app ? `v${idx.app}` : 'main'
    const sources = Object.entries(idx.quellen || {}).map(([name, path]) => `- ${name}: ${REPO_RAW}/${tag}/${path}`)
    return text([
      `# NerdShelf-Werkstatt (Kit ${idx.version || '?'})`,
      '',
      guide.trim(),
      '',
      '---',
      '## Stand auf diesem Rechner',
      `Arbeitsordner: ${base}`,
      '',
      '### Kit-Dateien (nerdshelf_datei)',
      ...(files.length ? files : ['- (keine)']),
      '',
      '### Abenteuer (abenteuer_bibel_lesen)',
      ...(adventures.length ? adventures : ['- noch keine']),
      '',
      `### Bilder im Bilder-Ordner (${dir('bilder')}), neueste zuerst`,
      ...(images.length ? images : ['- keine']),
      '',
      `### Bilder von NerdShelf (nerdshelf_bilder_erzeugen): Bilddienst ${imageService}`,
      open.length ? `In Arbeit: ${open.length} (${open.map((b) => b.name).join(', ')}), fertig in ${imageEta(queue)}.` : 'Nichts in Arbeit.',
      ...(failedImages.length ? [`Gescheitert: ${failedImages.map((b) => `${b.name} (${b.fehler || '?'})`).join('; ')}`] : []),
      '',
      `### Eingang: ${inbox.length ? `${inbox.length} Datei(en) warten auf den Import in NerdShelf (${inbox.map((f) => f.name).join(', ')})` : 'leer'}`,
      '',
      `### NerdShelf: ${appLine}`,
      `Kampagnen, die der Nutzer leitet (Details: nerdshelf_kampagnen)${mirror?.stand ? `, Stand ${fmtDate(Date.parse(mirror.stand))}` : ''}:`,
      ...(camps.length ? camps : [mirror ? '- noch keine' : '- noch unbekannt (NerdShelf einmal öffnen)']),
      ...(sources.length ? ['', '### Downloads für die Code-Umgebung', ...sources] : []),
    ].join('\n'))
  }

  function kitFile(name) {
    const entry = kitFiles().find((f) => f.name.toLowerCase() === String(name || '').trim().toLowerCase())
    if (!entry) return fail(`Keine Kit-Datei „${name}". Vorhanden: ${kitFiles().map((f) => f.name).join(', ')}`)
    const p = join(kitDir, entry.name)
    const mime = IMAGE_MIME[extname(entry.name).toLowerCase()]
    if (mime) {
      return { content: [{ type: 'image', data: readFileSync(p).toString('base64'), mimeType: mime }, { type: 'text', text: entry.beschreibung || entry.name }] }
    }
    return text(readFileSync(p, 'utf8'))
  }

  /** Ziel einer Datei bestimmen (Kampagne, ggf. zu ersetzende Karte). */
  async function resolveTarget(kind, data, kampagne, karte) {
    const own = data.ziel && typeof data.ziel === 'object' ? data.ziel : null
    const ref = kampagne || own?.kampagne || own?.kampagneName
    if (!ref) return karte ? { error: 'Für "karte" bitte auch "kampagne" angeben.' } : { ziel: null }
    let { data: list } = await campaignsData(false)
    let camp = findCampaign(list, ref)
    if (!camp) { list = (await campaignsData(true)).data || list; camp = findCampaign(list, ref) }
    if (!camp) return { error: `Keine Kampagne „${ref}", die der Nutzer leitet. Vorhanden: ${campaignList(list)}. (Neue Kampagne: nerdshelf_kampagne_anlegen.)` }
    if (kind !== 'nsmap') return { ziel: { kampagne: camp.id, kampagneName: camp.name } }
    // Karte aus der Datei nur, wenn sie zur selben Kampagne gehört.
    const sameCamp = !own?.kampagne || own.kampagne === camp.id
    const kref = karte || (sameCamp ? own?.karte || own?.karteName : null)
    if (!kref) return { ziel: { kampagne: camp.id, kampagneName: camp.name } }
    const m = (camp.karten || []).find((k) => k.id === kref || low(k.name) === low(kref))
    const fromFile = sameCamp && own?.karte && (own.karte === kref || low(own.karteName) === low(kref)) ? own.karte : null
    return { ziel: { kampagne: camp.id, kampagneName: camp.name, karte: m?.id || fromFile || null, karteName: m?.name || own?.karteName || kref } }
  }

  async function waitForResult(name, ms) {
    const until = Date.now() + ms * waitScale
    while (Date.now() < until) {
      await sleep(300)
      for (const sub of ['erledigt', 'fehler']) {
        const r = readJson(join(dir('eingang'), sub, `${name}.ergebnis.json`))
        if (r) return r
      }
    }
    return null
  }

  function resultText(r) {
    const notes = (r.hinweise || []).length ? `\nHinweise von NerdShelf:\n- ${r.hinweise.slice(0, 12).join('\n- ')}` : ''
    if (!r.ok) {
      const list = r.probleme || r.fehlgeschlagen || []
      return `NerdShelf konnte die Datei nicht übernehmen: ${r.fehler || 'siehe unten'}${list.length ? `\n- ${list.slice(0, 12).join('\n- ')}` : ''}${notes}`
    }
    if (r.art === 'homebrew') {
      const failed = r.fehlgeschlagen || []
      return `Von NerdShelf übernommen (Kampagne „${r.kampagne?.name}"): ${r.neu} neu, ${r.aktualisiert} aktualisiert`
        + `${failed.length ? `, ${failed.length} fehlgeschlagen:\n- ${failed.join('\n- ')}` : '.'}${notes}`
    }
    const z = r.zahlen || {}
    return `Von NerdShelf übernommen: Karte „${r.karte?.name}" in „${r.kampagne?.name}" `
      + `${r.art === 'ersetzt' ? 'ersetzt (Tokens, aufgedeckter Nebel und Journal sind geblieben)' : 'neu angelegt'}. `
      + `${z.levels ?? '?'} Ebene(n), ${z.walls ?? 0} Wandstücke, ${z.lights ?? 0} Lichter, ${z.transitions ?? 0} Übergangsfelder, ${z.markers ?? 0} Marker${z.tokens ? `, ${z.tokens} Figuren aufgestellt` : ''}.`
      + `${r.sicherung ? `\nDie vorige Fassung liegt als Sicherung im Claude-Ordner unter ${r.sicherung}.` : ''}${notes}`
  }

  async function send(dateiname, inhalt, kampagne, karte, abenteuer, ohneKampagne) {
    const name0 = safeName(dateiname)
    if (!name0) return fail('Ungültiger Dateiname (nur ein Name, kein Pfad).')
    let adv = null
    if (abenteuer) {
      const k = slug(abenteuer)
      if (!k || !existsSync(join(dir('abenteuer'), k, 'bibel.md'))) {
        const all = listBibles().map((b) => b.kurzname)
        return fail(`Nicht geschickt: Kein Abenteuer „${abenteuer}". ${all.length ? `Vorhanden: ${all.join(', ')}` : 'Es gibt noch keine Abenteuer-Bibel.'}`)
      }
      adv = adventureMeta(k)
    }
    const r = await check(inhalt, { real: true })
    if (!r.ok) return fail(`Nicht geschickt.\n${report(r)}`)
    const ext = `.${r.kind}`
    const name = name0.toLowerCase().endsWith(ext) ? name0 : `${name0.replace(/\.(nsmap|nsbrew|json)$/i, '')}${ext}`
    const fileTarget = r.data.ziel && typeof r.data.ziel === 'object' && (r.data.ziel.kampagne || r.data.ziel.kampagneName)
    const campRef = kampagne || adv?.kampagne?.id || null
    if (!campRef && !fileTarget && !ohneKampagne && (r.kind === 'nsmap' || adv)) {
      return fail(`Nicht geschickt: ${adv ? `Für das Abenteuer „${adv.name}" steht noch keine Kampagne fest.` : 'Karten brauchen eine Kampagne, sonst muss der Nutzer sie von Hand importieren.'} `
        + 'Frag den Nutzer jetzt einmal, in welche Kampagne es gehört: Zeig die Kampagnen aus nerdshelf_kampagnen und biete an, '
        + 'eine neue mit dem Namen des Abenteuers anzulegen (nerdshelf_kampagne_anlegen). '
        + `${adv ? `Speichere die Antwort mit abenteuer_bibel_speichern (kurzname „${adv.kurzname}", kampagne) und schick die Datei dann noch einmal mit abenteuer.` : 'Schick die Datei dann mit kampagne (und abenteuer, wenn sie zu einem gehört).'} `
        + 'Nur wenn der Nutzer es ausdrücklich ohne Kampagne will: ohne_kampagne: true.')
    }
    if (adv) {
      const val = await v()
      r.data = r.kind === 'nsbrew' ? val.addAdventure(r.data, adv.name)
        : (r.data.homebrew ? { ...r.data, homebrew: val.addAdventure(r.data.homebrew, adv.name) } : r.data)
    }
    const t = await resolveTarget(r.kind, r.data, campRef, karte)
    if (t.error) return fail(`Nicht geschickt: ${t.error}`)
    // „ziel" als erstes Feld: NerdShelf liest nur den Anfang der Datei.
    const { ziel: _old, ...rest } = r.data
    void _old
    const body = JSON.stringify(t.ziel ? { ziel: t.ziel, ...rest } : rest)
    if (Buffer.byteLength(body) > MAX_MAP_BYTES) return fail(`Nicht geschickt: ${fmtSize(Buffer.byteLength(body))} ist zu groß (höchstens 30 MB). Bilder als JPEG verkleinern.`)
    mkdirSync(dir('eingang'), { recursive: true })
    for (const sub of ['erledigt', 'fehler']) { try { unlinkSync(join(dir('eingang'), sub, `${name}.ergebnis.json`)) } catch { /* keins da */ } }
    const target = join(dir('eingang'), name)
    const replaced = existsSync(target)
    writeFileSync(`${target}.tmp`, body)
    if (replaced) unlinkSync(target)
    renameSync(`${target}.tmp`, target)
    const head = `Geschickt: ${name} (${fmtSize(Buffer.byteLength(body))})${replaced ? ', ältere Fassung ersetzt' : ''}`
      + `${adv ? `, Einträge dem Abenteuer „${adv.name}" zugeordnet` : ''}.\n${report(r)}`
    const app0 = appState()
    const lanOnly = app0 && !app0.kartenOhneSpieltisch

    if (r.waiting.length) {
      const eta = imageEta()
      const then = !t.ziel
        ? (r.kind === 'nsbrew' ? 'danach in NerdShelf: Homebrew → Importieren.' : 'danach in NerdShelf als Spielleitung: Spieltisch → Karten → Von Claude.')
        : `danach übernimmt NerdShelf die Datei für „${t.ziel.kampagneName}" von selbst${r.kind === 'nsmap' && lanOnly ? ' (sobald der Spieltisch der Kampagne offen ist)' : ''}.`
      return text(`${head}\n\nNerdShelf erzeugt noch ${r.waiting.length} Bild(er) dafür${eta ? ` (${eta})` : ''}; ${then} `
        + 'Sag dem Nutzer, dass NerdShelf dafür offen bleiben muss. Stand: nerdshelf_bilder_stand.')
    }

    if (!t.ziel) {
      const where = r.kind === 'nsbrew'
        ? 'In NerdShelf: Homebrew → Importieren (oder die Meldung „Von Claude" anklicken).'
        : 'In NerdShelf als Spielleitung: Spieltisch → Karten → Von Claude.'
      return text(`${head}\n\n${where}`)
    }
    const z = t.ziel
    const what = r.kind === 'nsmap' ? (z.karteName ? `ersetzt die Karte „${z.karteName}"` : 'wird als neue Karte angelegt') : 'kommt ins Homebrew'
    const app = appState()
    if (!app) {
      return text(`${head}\n\nZiel: Kampagne „${z.kampagneName}", ${what}. NerdShelf läuft gerade nicht — die Datei wird übernommen, sobald NerdShelf läuft.`)
    }
    if (!app.angemeldet) return text(`${head}\n\nZiel: Kampagne „${z.kampagneName}". In NerdShelf ist niemand angemeldet — nach dem Anmelden wird die Datei übernommen.`)
    if (r.kind === 'nsmap' && app.spieltisch !== z.kampagne && !(app.kartenOhneSpieltisch && !app.spieltisch)) {
      return text(`${head}\n\nZiel: Kampagne „${z.kampagneName}", ${what}. `
        + (app.kartenOhneSpieltisch
          ? 'In NerdShelf ist gerade der Spieltisch einer anderen Kampagne offen: die Karte kommt automatisch rein, sobald er geschlossen wird (oder der Spieltisch dieser Kampagne geöffnet wird).'
          : `${app.kartenOhneSpieltisch === false ? 'In NerdShelf läuft eine Session im LAN-Direkt-Modus: d' : 'D'}ie Karte kommt automatisch rein, sobald der Nutzer den Spieltisch dieser Kampagne öffnet (NerdShelf zeigt dafür einen Hinweis mit „Spieltisch öffnen").`))
    }
    const res = await waitForResult(name, r.kind === 'nsmap' ? WAIT_MAP_MS : WAIT_BREW_MS)
    if (!res) return text(`${head}\n\nZiel: Kampagne „${z.kampagneName}", ${what}. NerdShelf ist noch dabei (große Bilder brauchen einen Moment) — das Ergebnis erscheint dort als Meldung.`)
    return res.ok ? text(`${head}\n\n${resultText(res)}`) : fail(`${head}\n\n${resultText(res)}`)
  }

  // ── Bilder bestellen ──
  async function orderImages({ bilder, stil, neu } = {}) {
    const list = Array.isArray(bilder) ? bilder : []
    if (!list.length) return fail('bilder fehlt: eine Liste mit { name, art, beschreibung }.')
    if (list.length > MAX_IMAGE_ORDER) return fail(`Höchstens ${MAX_IMAGE_ORDER} Bilder auf einmal.`)
    const order = []
    const have = []
    const bad = []
    const seen = new Set()
    for (const b of list) {
      const name = imageName(b?.name)
      if (!name) { bad.push(`Ungültiger Name ${JSON.stringify(b?.name ?? '')}.`); continue }
      if (seen.has(name)) { bad.push(`${name}: doppelt in der Liste.`); continue }
      seen.add(name)
      if (!IMAGE_ARTS[b?.art]) { bad.push(`${name}: art muss ${Object.keys(IMAGE_ARTS).join(', ')} sein.`); continue }
      const beschreibung = String(b?.beschreibung ?? '').trim()
      if (!beschreibung) { bad.push(`${name}: beschreibung fehlt.`); continue }
      if (!neu && imagePath(name)) { have.push(name); continue }
      order.push({ name, art: b.art, beschreibung })
    }
    const extra = [
      ...(have.length ? [`Gibt es schon (nicht neu erzeugt, dafür "neu": true): ${have.map((n) => `bild:${n}`).join(', ')}`] : []),
      ...(bad.length ? [`Nicht angenommen:\n- ${bad.join('\n- ')}`] : []),
    ]
    if (!order.length) return (bad.length ? fail : text)(extra.join('\n\n') || 'Nichts zu tun.')
    const started = Date.now()
    const existed = new Set(order.map((b) => b.name).filter((n) => imagePath(n)))
    const r = await ask('bilder', { bilder: order, stil: String(stil || '').trim() }, 15_000)
    if (!r.ok) {
      const why = r.offline ? 'NerdShelf läuft gerade nicht — die Bilder erzeugt die App. Bitte den Nutzer, NerdShelf zu öffnen, und versuche es dann noch einmal. '
        + 'Will er das gerade nicht: detaillierte SVG-Bilder zeichnen und mit nerdshelf_svg_speichern ablegen (gleiche Namen).'
        : r.timeout ? NO_ANSWER
          : Array.isArray(r.fehler) && r.fehler.length ? `\n- ${r.fehler.join('\n- ')}` : (r.fehler || 'Unbekannter Fehler in NerdShelf.')
      return fail(`Keine Bilder bestellt: ${why}${extra.length ? `\n\n${extra.join('\n\n')}` : ''}`)
    }
    const accepted = (r.angenommen || []).filter(Boolean)
    // Fertig: neu da — oder, beim Neuerzeugen, seit der Bestellung neu geschrieben.
    const finished = (n) => { const p = imagePath(n); return !!p && (!existed.has(n) || statSync(p).mtimeMs >= started - 2000) }
    const failedNow = () => new Map(imageQueue().bilder.filter((b) => b.status === 'fehler').map((b) => [b.name, b.fehler]))
    // Ein Weilchen warten: das erste Bild ist meist schnell da.
    const until = Date.now() + WAIT_IMAGES_MS * waitScale
    let done = []
    let failed = new Map()
    for (;;) {
      done = accepted.filter(finished)
      failed = failedNow()
      if (done.length + accepted.filter((n) => failed.has(n)).length >= accepted.length || Date.now() >= until) break
      await sleep(500)
    }
    const failedHere = accepted.filter((n) => failed.has(n) && !done.includes(n))
    const open = accepted.filter((n) => !done.includes(n) && !failed.has(n))
    const eta = imageEta()
    const lines = [
      `Bei NerdShelf bestellt: ${accepted.length} Bild(er), ${r.schluessel ? 'mit eigenem Bilddienst-Schlüssel' : 'über den kostenlosen Bilddienst (etwa ein Bild pro Minute)'}.`,
      ...(done.length ? [`Fertig: ${done.map((n) => `bild:${n}`).join(', ')}`] : []),
      ...(open.length ? [`In Arbeit: ${open.map((n) => `bild:${n}`).join(', ')}${eta ? ` — fertig in ${eta}` : ''}.`] : []),
      ...(failedHere.length ? [`Gescheitert: ${failedHere.map((n) => `${n} (${failed.get(n) || '?'})`).join('; ')} — Beschreibung ändern und neu bestellen `
        + 'oder als detailliertes SVG zeichnen (nerdshelf_svg_speichern, gleicher Name: die Verweise bleiben).'] : []),
      ...(r.schluesselProblem ? [`Hinweis von NerdShelf: ${r.schluesselProblem}`] : []),
      ...(Array.isArray(r.fehler) && r.fehler.length ? [`Von NerdShelf nicht angenommen:\n- ${r.fehler.join('\n- ')}`] : []),
      ...extra,
      '',
      'In Dateien: Kreatur "token": "bild:<name>.jpg", Gegenstand oder Handout "image": "bild:<name>.jpg". '
        + 'Dateien mit Verweisen auf Bilder in Arbeit kannst du schon prüfen und schicken. '
        + 'Ansehen: nerdshelf_bild. Stand: nerdshelf_bilder_stand.'
        + (open.length > 2 ? ' Sag dem Nutzer, wie lange es ungefähr dauert und dass NerdShelf so lange offen bleiben muss.' : ''),
    ]
    return text(lines.join('\n'))
  }

  // ── SVG-Bild speichern ──
  function saveSvg({ name, svg, art } = {}) {
    const n = imageName(name, '.svg')
    if (!n) return fail(`Ungültiger Name ${JSON.stringify(name ?? '')}.`)
    const r = checkSvg(svg, art)
    if (r.problems.length) return fail(`Nicht gespeichert (${r.problems.length}):\n- ${r.problems.join('\n- ')}`)
    mkdirSync(dir('bilder'), { recursive: true })
    const target = join(dir('bilder'), n)
    const replaced = existsSync(target)
    writeFileSync(`${target}.tmp`, r.svg)
    if (replaced) unlinkSync(target)
    renameSync(`${target}.tmp`, target)
    const jpg = n.replace(/\.svg$/, '.jpg')
    const ordered = openImages().some((b) => b.name === jpg)
    return text([
      `Gespeichert: bild:${n} (${fmtSize(Buffer.byteLength(r.svg))}, ${r.width} × ${r.height})${replaced ? ', vorige Fassung ersetzt' : ''}.`,
      imagePath(jpg) ? `bild:${jpg} gibt es schon und Verweise darauf nehmen das JPG; für das SVG ausdrücklich "bild:${n}" verwenden.`
        : ordered ? `bild:${jpg} ist noch bestellt und Verweise darauf warten auf das JPG; für das SVG ausdrücklich "bild:${n}" verwenden.`
          : `In Dateien wie bestellte Bilder: Kreatur "token", Gegenstand oder Handout "image": "bild:${jpg}". Der Verweis nimmt dieses SVG, `
            + `solange es kein JPG gibt; ein später erzeugtes echtes Bild ersetzt es dann von selbst (Datei noch einmal schicken). "bild:${n}" geht auch.`,
      'War die Datei schon geschickt, schick sie noch einmal, damit das Bild ankommt.',
      ...(r.hints.length ? ['', 'Hinweise:', ...r.hints.map((h) => `- ${h}`)] : []),
    ].join('\n'))
  }

  async function imageStatus({ warten } = {}) {
    const until = Date.now() + Math.min(50, Math.max(0, Number(warten) || 0)) * 1000 * waitScale
    let q = imageQueue()
    while (openImages(q).length && Date.now() < until) {
      await sleep(1000)
      q = imageQueue()
    }
    const open = openImages(q)
    const failed = q.bilder.filter((b) => b.status === 'fehler')
    const recent = listDir(dir('bilder'), isImageFile).sort((a, b) => b.mtime - a.mtime).slice(0, 12)
    const app = appState()
    return text([
      open.length ? `In Arbeit: ${open.length} — ${open.map((b) => `${b.name}${b.status === 'laeuft' ? ' (gerade dran)' : ''}`).join(', ')}; fertig in ${imageEta(q)}.`
        : 'Keine Bilder in Arbeit.',
      ...(open.length && !app ? ['NerdShelf läuft gerade nicht: die Bilder entstehen weiter, sobald NerdShelf wieder offen ist.'] : []),
      ...(failed.length ? [`Gescheitert: ${failed.map((b) => `${b.name} (${b.fehler || '?'})`).join('; ')} — neu bestellen oder als SVG zeichnen (nerdshelf_svg_speichern).`] : []),
      ...(q.schluesselProblem ? [`Hinweis von NerdShelf: ${q.schluesselProblem}`] : []),
      '',
      'Zuletzt im Bilder-Ordner:',
      ...(recent.length ? recent.map((f) => `- bild:${f.name} (${fmtDate(f.mtime)})`) : ['- noch keine']),
    ].join('\n'))
  }

  // ── Kampagnen ──
  function campaignText(c) {
    const lines = [`## ${c.name} (${c.edition || '5e'}) — Id ${c.id}`]
    if (c.beschreibung) lines.push(c.beschreibung.trim())
    lines.push(`Beitrittscode: ${c.beitrittscode || '—'} · Sitzung läuft: ${c.sitzungLaeuft ? 'ja' : 'nein'} · Spieltisch in NerdShelf offen: ${c.spieltischOffen ? 'ja' : 'nein'}`)
    const sp = c.spieler || []
    lines.push('', `### Spieler (${sp.length})`)
    if (!sp.length) lines.push('- noch niemand beigetreten')
    for (const p of sp) {
      const bits = [p.klassen, p.stufe ? `Stufe ${p.stufe}` : null, p.hp != null ? `HP ${p.hpAktuell ?? p.hp}/${p.hp}` : null, p.ac != null ? `AC ${p.ac}` : null].filter(Boolean)
      lines.push(`- ${p.spieler ? `${p.spieler} spielt ` : ''}${p.charakter || 'Charakter'}${p.volk ? ` (${p.volk})` : ''}${bits.length ? `: ${bits.join(', ')}` : ''}${p.hintergrund ? `, Hintergrund ${p.hintergrund}` : ''}`)
    }
    const ks = c.karten || []
    lines.push('', `### Karten (${ks.length})${c.kartenQuelle === 'spieltisch' ? ' — aus dem offenen Spieltisch' : ''}`)
    if (!ks.length) lines.push('- noch keine')
    for (const k of ks) {
      const ebenen = (k.ebenen || []).map((e) => `${e.name} (${e.stockwerk})`).join(', ')
      const counts = k.waende != null ? `, ${k.waende} Wandstücke, ${k.lichter} Lichter, ${k.marker} Marker, ${k.tokens} Tokens` : ''
      lines.push(`- ${k.name} (Id ${k.id})${k.felder ? `, ${k.felder} Felder` : ''}${ebenen ? `, Ebenen: ${ebenen}` : ''}${k.aktiv ? ', gerade aktiv' : ''}${k.fuerSpielerSichtbar ? ', für Spieler sichtbar' : ''}${counts}`)
    }
    return lines.join('\n')
  }

  async function showCampaigns(kampagne) {
    const { data, frisch, warum } = await campaignsData(true)
    if (!data) return fail(`${warum || OFFLINE}\n(Ein gespeicherter Stand liegt noch nicht vor.)`)
    let list = data.kampagnen || []
    if (kampagne) {
      const c = findCampaign(data, kampagne)
      if (!c) return fail(`Keine Kampagne „${kampagne}". Vorhanden: ${campaignList(data)}.`)
      list = [c]
    }
    const stand = data.stand ? fmtDate(Date.parse(data.stand)) : '?'
    const head = `# Kampagnen, die der Nutzer leitet (Stand ${stand}${frisch ? ', frisch aus NerdShelf' : ` — gespeicherter Stand, weil: ${warum}`})`
    if (!list.length) return text(`${head}\n\nNoch keine Kampagne. Anlegen mit nerdshelf_kampagne_anlegen.`)
    return text([head, ...list.map(campaignText)].join('\n\n'))
  }

  async function createCampaign({ name, beschreibung, edition }) {
    if (!String(name || '').trim()) return fail('Name fehlt.')
    const r = await ask('kampagne_anlegen', { name, beschreibung: beschreibung || '', edition: edition === '5.5e' ? '5.5e' : '5e' }, 20_000)
    if (!r.ok) return fail(`Nicht angelegt: ${askFailed(r)}`)
    const k = r.kampagne || {}
    return text(r.neu
      ? `Kampagne „${k.name}" (${k.edition}) in NerdShelf angelegt. Beitrittscode für die Spieler: ${k.beitrittscode}. Id: ${k.id}`
      : `Die Kampagne „${k.name}" gab es schon; ${beschreibung ? 'Beschreibung aktualisiert' : 'nichts geändert'}. Id: ${k.id}`)
  }

  /** Datei unter Kampagnen\… (nur dort) lesen. */
  function campaignFile(rel) {
    const parts = String(rel || '').split('/')
    if (parts[0] !== FOLDERS.kampagnen || parts.length < 2 || parts.slice(1).some((p) => !safeName(p))) return null
    const p = join(base, ...parts)
    return existsSync(p) ? p : null
  }

  async function fetchMap(kampagne, karte) {
    const r = await ask('karte_holen', { kampagne, karte: karte || '' }, 45_000)
    if (!r.ok) return fail(askFailed(r))
    const content = [{
      type: 'text',
      text: `Karte „${r.karte?.name}" aus „${r.kampagne?.name}" (Id ${r.karte?.id}), gespeichert im Claude-Ordner unter ${r.pfad}.\n`
        + 'Zum Ändern: Datei bearbeiten (Koordinaten in Feldern, wie im Kartenformat) und mit nerdshelf_senden zurückschicken, '
        + `mit kampagne „${r.kampagne?.name}" und karte „${r.karte?.name}". Die "nerdshelf:karte/…"-Bilder so lassen.\n\n${r.inhalt}`,
    }]
    let shown = 0
    for (const b of r.bilder || []) {
      if (b.fehler) { content.push({ type: 'text', text: `Vorschau „${b.ebene}": nicht verfügbar (${b.fehler}).` }); continue }
      const p = campaignFile(b.pfad)
      if (!p || shown >= 4) continue
      const buf = readFileSync(p)
      if (buf.length > MAX_IMAGE_TOOL_BYTES) continue
      content.push({ type: 'text', text: `Vorschau Ebene „${b.ebene}" (${b.felder?.[0]} × ${b.felder?.[1]} Felder):` })
      content.push({ type: 'image', data: buf.toString('base64'), mimeType: 'image/jpeg' })
      shown++
    }
    return { content }
  }

  function listBibles() {
    try {
      return readdirSync(dir('abenteuer'), { withFileTypes: true })
        .filter((d) => d.isDirectory() && existsSync(join(dir('abenteuer'), d.name, 'bibel.md')))
        .map((d) => ({ kurzname: d.name, mtime: statSync(join(dir('abenteuer'), d.name, 'bibel.md')).mtimeMs }))
        .sort((a, b) => b.mtime - a.mtime)
    } catch { return [] }
  }

  function readBible(kurzname) {
    const k = slug(kurzname)
    const p = join(dir('abenteuer'), k, 'bibel.md')
    if (!k || !existsSync(p)) {
      const all = listBibles().map((b) => b.kurzname)
      return fail(`Keine Bibel „${kurzname}". ${all.length ? `Vorhanden: ${all.join(', ')}` : 'Es gibt noch keine Abenteuer.'}`)
    }
    return text(readFileSync(p, 'utf8'))
  }

  // ── Abenteuer ↔ Kampagne (Abenteuer\<kurzname>\abenteuer.json) ──
  const metaPath = (k) => join(dir('abenteuer'), k, 'abenteuer.json')
  function adventureMeta(k) {
    const m = readJson(metaPath(k)) || {}
    let name = typeof m.name === 'string' ? m.name.trim() : ''
    if (!name) {
      try {
        const first = readFileSync(join(dir('abenteuer'), k, 'bibel.md'), 'utf8').split(/\r?\n/).find((l) => /^#\s/.test(l)) || ''
        name = first.replace(/^#\s*/, '').replace(/^Abenteuer-Bibel\s*:\s*/i, '').trim()
      } catch { /* keine Bibel */ }
    }
    const kampagne = m.kampagne && typeof m.kampagne === 'object' && m.kampagne.id ? { id: String(m.kampagne.id), name: String(m.kampagne.name || '') } : null
    return { kurzname: k, name: name || k, kampagne }
  }
  function writeAdventureMeta(k, patch) {
    const p = metaPath(k)
    const cur = readJson(p) || {}
    writeFileSync(`${p}.tmp`, JSON.stringify({ ...cur, ...patch, kurzname: k }, null, 2))
    renameSync(`${p}.tmp`, p)
  }

  async function saveBible(kurzname, inhalt, name, kampagne) {
    const k = slug(kurzname)
    if (!k) return fail('Ungültiger Kurzname.')
    const body = String(inhalt ?? '')
    if (body.trim().length < 20) return fail('Die Bibel ist leer oder zu kurz. Speichere immer den vollständigen Text.')
    const folder = join(dir('abenteuer'), k)
    const p = join(folder, 'bibel.md')
    mkdirSync(folder, { recursive: true })
    const existed = existsSync(p)
    if (existed) {
      const old = join(folder, 'frueher')
      mkdirSync(old, { recursive: true })
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
      renameSync(p, join(old, `bibel-${stamp}.md`))
      const backups = listDir(old, (n) => n.endsWith('.md')).sort((a, b) => b.mtime - a.mtime)
      for (const b of backups.slice(KEEP_BIBLE_VERSIONS)) { try { unlinkSync(join(old, b.name)) } catch { /* egal */ } }
    }
    writeFileSync(p, body)
    const notes = []
    if (typeof name === 'string' && name.trim()) writeAdventureMeta(k, { name: name.trim().slice(0, 80) })
    if (typeof kampagne === 'string' && kampagne.trim()) {
      let { data: list } = await campaignsData(false)
      let camp = findCampaign(list, kampagne)
      if (!camp) { list = (await campaignsData(true)).data || list; camp = findCampaign(list, kampagne) }
      if (camp) writeAdventureMeta(k, { kampagne: { id: camp.id, name: camp.name } })
      else notes.push(`Kampagne „${kampagne}" nicht gefunden (vorhanden: ${campaignList(list)}) — nicht zugeordnet. Neue Kampagne: nerdshelf_kampagne_anlegen.`)
    }
    const m = adventureMeta(k)
    notes.unshift(m.kampagne
      ? `Abenteuer „${m.name}" gehört zur Kampagne „${m.kampagne.name}": nerdshelf_senden mit abenteuer „${k}" schickt alles dorthin.`
      : `Für „${m.name}" steht noch keine Kampagne fest. Frag den Nutzer einmal, in welche Kampagne es gehört (nerdshelf_kampagnen; oder eine neue anlegen), `
        + 'und speichere sie hier mit kampagne — bevor du Dateien schickst.')
    return text(`Bibel „${k}" ${existed ? 'aktualisiert (vorige Fassung gesichert)' : 'angelegt'}: ${p}\n${notes.join('\n')}`)
  }

  function showImage(name) {
    const p = imagePath(name)
    if (!p) return fail(`Kein Bild „${name}" im Bilder-Ordner (${dir('bilder')}).`)
    if (isSvgName(p)) {
      const r = checkSvg(readFileSync(p, 'utf8'))
      return text(`${name}: SVG, ${r.width || '?'} × ${r.height || '?'}, ${fmtSize(statSync(p).size)}. `
        + 'SVG kann hier nicht als Bild gezeigt werden; zum Ansehen den Inhalt als SVG-Artefakt zeigen.'
        + `${r.problems.length ? `\nProbleme:\n- ${r.problems.join('\n- ')}` : ''}`)
    }
    const buf = readFileSync(p)
    const size = imageSize(buf)
    const info = `${name}${size ? `: ${size.width} × ${size.height} px` : ''}, ${fmtSize(buf.length)}`
    if (buf.length > MAX_IMAGE_TOOL_BYTES) return text(`${info}. Zu groß zum Anzeigen; bitte das Bild in den Chat ziehen lassen.`)
    return { content: [{ type: 'image', data: buf.toString('base64'), mimeType: IMAGE_MIME[extname(p).toLowerCase()] }, { type: 'text', text: info }] }
  }

  // ── Vorlagen für das +-Menü ──
  const PROMPTS = [
    {
      name: 'abenteuer_planen', title: 'Abenteuer planen',
      description: 'Ein neues Abenteuer beschreiben: Lore, Story, Orte, NSCs, Items.',
      arguments: [{ name: 'idee', description: 'Worum soll es gehen? (optional)', required: false }],
      text: (a) => `Ich möchte mit dir ein neues Abenteuer für NerdShelf planen. Ruf zuerst nerdshelf_start auf.${a.idee ? `\n\nMeine Idee: ${a.idee}` : ''}`,
    },
    {
      name: 'abenteuer_fortsetzen', title: 'Abenteuer fortsetzen',
      description: 'An einem gespeicherten Abenteuer weiterarbeiten.',
      arguments: [{ name: 'kurzname', description: 'Kurzname des Abenteuers (optional)', required: false }],
      text: (a) => `Ich möchte an einem NerdShelf-Abenteuer weiterarbeiten. Ruf zuerst nerdshelf_start auf und lies dann die Bibel${a.kurzname ? ` „${a.kurzname}"` : ' (frag mich, welches Abenteuer, wenn es mehrere gibt)'}.`,
    },
    {
      name: 'karte_bauen', title: 'Karte bauen',
      description: 'Eine Karte für den Spieltisch bauen (.nsmap).',
      arguments: [{ name: 'beschreibung', description: 'Was für eine Karte?', required: false }],
      text: (a) => `Bau mir eine Karte für den NerdShelf-Spieltisch. Ruf zuerst nerdshelf_start auf.${a.beschreibung ? `\n\n${a.beschreibung}` : ''}`,
    },
    {
      name: 'homebrew_erstellen', title: 'Homebrew erstellen',
      description: 'Eigene NPCs, Items, Zauber, Klassen usw. (.nsbrew).',
      arguments: [{ name: 'wunsch', description: 'Was soll es sein?', required: false }],
      text: (a) => `Erstelle Homebrew für NerdShelf und schick es mir direkt in NerdShelf. Ruf zuerst nerdshelf_start auf.${a.wunsch ? `\n\n${a.wunsch}` : ''}`,
    },
    {
      name: 'umwandeln', title: 'Umwandeln',
      description: 'Statblöcke, Items oder Karten aus anderen Programmen übernehmen.',
      arguments: [{ name: 'was', description: 'Was soll umgewandelt werden?', required: false }],
      text: (a) => `Wandle etwas für NerdShelf um. Ruf zuerst nerdshelf_start auf.${a.was ? `\n\n${a.was}` : ''}`,
    },
    {
      name: 'kampagne', title: 'In Kampagne arbeiten',
      description: 'Eine Kampagne lesen oder anlegen und Karten und Homebrew direkt dafür bauen.',
      arguments: [{ name: 'kampagne', description: 'Name der Kampagne (optional)', required: false }],
      text: (a) => `Ich möchte in einer NerdShelf-Kampagne arbeiten. Ruf zuerst nerdshelf_start auf, dann nerdshelf_kampagnen${a.kampagne ? ` für „${a.kampagne}"` : ''}.`,
    },
    {
      name: 'karte_aendern', title: 'Karte ändern',
      description: 'Eine vorhandene Karte einer Kampagne holen, ändern und zurückschicken.',
      arguments: [
        { name: 'kampagne', description: 'Name der Kampagne', required: false },
        { name: 'karte', description: 'Name der Karte', required: false },
        { name: 'aenderung', description: 'Was soll sich ändern?', required: false },
      ],
      text: (a) => `Ich möchte eine Karte aus NerdShelf ändern. Ruf zuerst nerdshelf_start auf, dann nerdshelf_karte_holen${a.kampagne ? ` (Kampagne „${a.kampagne}"${a.karte ? `, Karte „${a.karte}"` : ''})` : ''}.${a.aenderung ? `\n\n${a.aenderung}` : ''}`,
    },
  ]

  // ── JSON-RPC ──
  let client = initialClient
  const ok = (id, result) => ({ jsonrpc: '2.0', id, result })
  const err = (id, code, message, data) => ({ jsonrpc: '2.0', id, error: { code, message, ...(data ? { data } : {}) } })

  async function handle(msg) {
    if (Array.isArray(msg)) {
      const out = (await Promise.all(msg.map(handle))).filter(Boolean)
      return out.length ? out : null
    }
    if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0') return err(null, -32600, 'Invalid Request')
    const { id, method, params = {} } = msg
    const isNotification = id === undefined || id === null
    if (isNotification) return null // initialized, cancelled usw.
    try {
      switch (method) {
        case 'initialize': {
          client = params.clientInfo || null
          heartbeat(client)
          const asked = params.protocolVersion
          return ok(id, {
            protocolVersion: LEGACY_VERSIONS.includes(asked) ? asked : DEFAULT_VERSION,
            capabilities: { tools: { listChanged: true }, prompts: { listChanged: true } },
            serverInfo: { name: 'nerdshelf', title: 'NerdShelf', version: SERVER_VERSION },
            instructions: INSTRUCTIONS,
          })
        }
        case 'ping':
          return ok(id, {})
        case 'tools/list':
          return ok(id, { tools: TOOLS.map(({ run, ...t }) => t) })
        case 'tools/call': {
          const tool = TOOLS.find((t) => t.name === params.name)
          if (!tool) return err(id, -32602, `Unbekanntes Werkzeug: ${params.name}`)
          try {
            return ok(id, await tool.run(params.arguments || {}))
          } catch (e) {
            log(`[${params.name}] ${e?.stack || e}`)
            return ok(id, fail(`Fehler: ${e?.message || e}`))
          }
        }
        case 'prompts/list':
          return ok(id, { prompts: PROMPTS.map(({ text: _t, ...p }) => p) })
        case 'prompts/get': {
          const p = PROMPTS.find((x) => x.name === params.name)
          if (!p) return err(id, -32602, `Unbekannte Vorlage: ${params.name}`)
          return ok(id, { description: p.description, messages: [{ role: 'user', content: { type: 'text', text: p.text(params.arguments || {}) } }] })
        }
        case 'resources/list':
          return ok(id, { resources: [] })
        case 'resources/templates/list':
          return ok(id, { resourceTemplates: [] })
        default:
          // Auch server/discover: Clients, die beide Protokoll-Generationen
          // können, fallen damit auf initialize zurück.
          return err(id, -32601, `Method not found: ${method}`)
      }
    } catch (e) {
      log(`[${method}] ${e?.stack || e}`)
      return err(id, -32603, e?.message || 'Internal error')
    }
  }

  heartbeat(client)
  return { handle, check, tools: TOOLS, prompts: PROMPTS, client: () => client }
}

/**
 * Neueres Kit im Arbeitsordner (NerdShelf wurde aktualisiert)? Dann dessen
 * server.mjs laden. Liefert den neuen Server oder null.
 * @param current { version, app } des laufenden Kits — wird fortgeschrieben
 */
export async function reloadIfNewer({ base, current, opts, log = () => {} }) {
  const sharedDir = join(base, FOLDERS.kit)
  const idx = readJson(join(sharedDir, 'index.json'))
  if (!idx?.version || idx.version === current.version || !existsSync(join(sharedDir, 'server.mjs'))) return null
  if (newerVersion(current.app, idx.app)) return null // das laufende Kit ist neuer
  current.version = idx.version // ein kaputtes Kit nicht endlos versuchen
  current.app = idx.app
  try {
    const mod = await import(`${pathToFileURL(join(sharedDir, 'server.mjs')).href}?kit=${encodeURIComponent(idx.version)}`)
    return mod.createServer({ ...opts, base, kitDir: sharedDir, log })
  } catch (e) {
    log(`Neues Kit ${idx.version} ließ sich nicht laden: ${e?.stack || e}`)
    return null
  }
}

/** Über stdin/stdout laufen lassen (vom Lader aufgerufen). */
export function start(opts) {
  const log = (m) => process.stderr.write(`[nerdshelf] ${m}\n`)
  let server = createServer({ ...opts, log })
  const write = (obj) => process.stdout.write(`${JSON.stringify(obj)}\n`)
  // Kit-Wechsel im laufenden Betrieb: NerdShelf schreibt bei jedem Start sein
  // Kit; ist es neuer, übernimmt der neue Server, und Claude lädt die Liste
  // der Werkzeuge und Vorlagen neu.
  const idx = readJson(join(opts.kitDir, 'index.json')) || {}
  const current = { version: idx.version || null, app: idx.app || null }
  const watch = setInterval(async () => {
    const next = await reloadIfNewer({ base: opts.base, current, opts: { ...opts, client: server.client?.() || null }, log })
    if (!next) return
    server = next
    write({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' })
    write({ jsonrpc: '2.0', method: 'notifications/prompts/list_changed' })
    log(`Kit ${current.version} geladen.`)
  }, 5000)
  watch.unref?.()
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity })
  let pending = Promise.resolve()
  rl.on('line', (line) => {
    if (!line.trim()) return
    let msg
    try { msg = JSON.parse(line) } catch {
      write({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })
      return
    }
    // Antworten in Eingangsreihenfolge, eine nach der anderen.
    pending = pending.then(() => server.handle(msg)).then((res) => { if (res) write(res) }, (e) => log(String(e?.stack || e)))
  })
  rl.on('close', () => { pending.finally(() => process.exit(0)) })
  log(`Server ${SERVER_VERSION} gestartet, Kit: ${opts.kitDir}, Ordner: ${opts.base}`)
  return server
}
