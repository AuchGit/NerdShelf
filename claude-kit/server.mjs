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
//   Bilder\     eigene Kartenbilder, in Dateien als "bild:<name>" verwendbar
import {
  readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, statSync, renameSync, unlinkSync,
} from 'node:fs'
import { join, extname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createInterface } from 'node:readline'

export const SERVER_VERSION = '1.0.0'
const LEGACY_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']
const DEFAULT_VERSION = '2025-06-18'
const REPO_RAW = 'https://raw.githubusercontent.com/AuchGit/NerdShelf'
const MAX_IMAGE_TOOL_BYTES = 3_500_000
const MAX_MAP_BYTES = 30 * 1024 * 1024
const KEEP_BIBLE_VERSIONS = 20

export const FOLDERS = { kit: 'Kit', abenteuer: 'Abenteuer', eingang: 'Eingang', bilder: 'Bilder' }
const IMAGE_MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' }
// "bild:<dateiname>" — nur mit Bild-Endung, damit Texte wie „Bild: ein Gemälde" bleiben, wie sie sind.
const IMAGE_REF = /^bild:\s*([^\\/:*?"<>|\r\n]+\.(?:png|jpe?g|webp))\s*$/i

const INSTRUCTIONS = 'NerdShelf-Werkstatt: Für alles rund um den NerdShelf-Spieltisch (D&D-Abenteuer planen, '
  + 'Karten (.nsmap) und Homebrew (.nsbrew) bauen, umwandeln, prüfen und an NerdShelf schicken) '
  + 'rufe zuerst nerdshelf_start auf. Es liefert die verbindliche, aktuelle Arbeitsanweisung.'

// ── kleine Helfer ──────────────────────────────────────────────────────

const text = (t) => ({ content: [{ type: 'text', text: t }] })
const fail = (t) => ({ content: [{ type: 'text', text: t }], isError: true })

function readJson(path) {
  try { return JSON.parse(readFileSync(path, 'utf8')) } catch { return null }
}

/** Kurzname eines Abenteuers: klein, ohne Umlaute, nur a–z, 0–9 und "-". */
export function slug(name) {
  return String(name || '').toLowerCase().replace(/ß/g, 'ss').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48)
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
 * @param {(msg: string) => void} [o.log]
 */
export function createServer({ base, kitDir, loaderVersion = null, log = () => {} }) {
  const dir = (k) => join(base, FOLDERS[k])
  for (const k of ['abenteuer', 'eingang', 'bilder']) {
    try { mkdirSync(dir(k), { recursive: true }) } catch { /* nur lesen geht auch */ }
  }

  const kitIndex = () => readJson(join(kitDir, 'index.json')) || { version: '?', files: [] }
  const kitFiles = () => (kitIndex().files || []).filter((f) => existsSync(join(kitDir, f.name)))

  let validator = null
  async function v() {
    if (!validator) validator = await import(pathToFileURL(join(kitDir, 'validate.mjs')).href)
    return validator
  }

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
  /** Alle "bild:"-Verweise in einem JSON-Objekt sammeln (Pfad → Name). */
  function findImageRefs(node, out = []) {
    if (typeof node === 'string') { const m = IMAGE_REF.exec(node); if (m) out.push(m[1].trim()) }
    else if (Array.isArray(node)) node.forEach((x) => findImageRefs(x, out))
    else if (node && typeof node === 'object') Object.values(node).forEach((x) => findImageRefs(x, out))
    return out
  }
  /** Verweise ersetzen: durch echte Data-URLs (senden) oder Platzhalter (prüfen). */
  function replaceImageRefs(node, real) {
    if (typeof node === 'string') {
      const m = IMAGE_REF.exec(node)
      if (!m) return node
      const p = imagePath(m[1].trim())
      if (!p) return node
      if (!real) return `data:image/png;base64,${'A'.repeat(64)}`
      return `data:${IMAGE_MIME[extname(p).toLowerCase()]};base64,${readFileSync(p).toString('base64')}`
    }
    if (Array.isArray(node)) return node.map((x) => replaceImageRefs(x, real))
    if (node && typeof node === 'object') {
      const out = {}
      for (const [k, x] of Object.entries(node)) out[k] = replaceImageRefs(x, real)
      return out
    }
    return node
  }

  /** Datei prüfen wie NerdShelf beim Import. */
  async function check(raw, { real = false } = {}) {
    let data
    if (raw && typeof raw === 'object') data = raw
    else {
      try { data = JSON.parse(String(raw ?? '')) } catch (e) {
        return { ok: false, problems: [`Kein gültiges JSON: ${e.message}`] }
      }
    }
    const missing = [...new Set(findImageRefs(data))].filter((n) => !imagePath(n))
    if (missing.length) {
      return {
        ok: false,
        problems: missing.map((n) => `Bild „${n}" liegt nicht im Bilder-Ordner (${dir('bilder')}). Erlaubt: .png, .jpg, .webp.`),
      }
    }
    const resolved = replaceImageRefs(data, real)
    const val = await v()
    try {
      if (val.isNsMap(resolved)) {
        const r = val.parseNsMap(resolved)
        const counts = r.levels.map((l) => `${l.name}: ${l.walls.length} Wände, ${l.lights.length} Lichter${l.markers.length ? `, ${l.markers.length} Marker` : ''}`)
        return {
          ok: true, kind: 'nsmap', data: resolved, warnings: r.warnings,
          summary: `Karte „${r.name}", ${r.cols} × ${r.rows} Felder, ${r.levels.length} Ebene(n), ${r.transitions.length} Übergänge.\n${counts.join('\n')}`,
        }
      }
      if (val.isHomebrewFile(resolved)) {
        const r = val.parseHomebrewFile(resolved)
        return {
          ok: true, kind: 'nsbrew', data: resolved, warnings: r.warnings,
          summary: `Homebrew „${r.name || resolved.name || 'ohne Namen'}" (Quelle ${r.source}): ${val.describeCounts(r.counts) || 'keine Einträge'}.`,
        }
      }
    } catch (e) {
      return { ok: false, problems: e.problems || [e.message || String(e)] }
    }
    return { ok: false, problems: ['Weder Karte ("format": "nerdshelf-map") noch Homebrew ("format": "nerdshelf-homebrew").'] }
  }

  const report = (r) => (r.ok
    ? `OK. ${r.summary}${r.warnings.length ? `\n\nHinweise (${r.warnings.length}):\n- ${r.warnings.join('\n- ')}` : '\nKeine Hinweise.'}`
    : `Nicht in Ordnung (${r.problems.length}):\n- ${r.problems.join('\n- ')}`)

  // ── Werkzeuge ──
  const TOOLS = [
    {
      name: 'nerdshelf_start',
      title: 'NerdShelf: Anleitung und Überblick',
      description: 'IMMER zuerst aufrufen, bevor du etwas für NerdShelf planst, baust, umwandelst oder prüfst '
        + '(D&D-Abenteuer, Karten für den Spieltisch, Homebrew wie NPCs, Items, Zauber, Klassen). '
        + 'Liefert die verbindliche, aktuelle Arbeitsanweisung, die Liste der Kit-Dateien, die gespeicherten Abenteuer '
        + 'und die Kartenbilder im Bilder-Ordner. Einmal pro Chat reicht.',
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
        + 'und meldet Fehler und Hinweise. Bilder aus dem Bilder-Ordner dürfen als "bild:<dateiname>" stehen.',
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
        + 'NerdShelf meldet sie dann zum Importieren (Homebrew: Homebrew → Importieren; Karte: Spieltisch → Karten → Von Claude). '
        + 'Eine Datei mit gleichem Namen wird ersetzt. "bild:<dateiname>" wird durch das Bild aus dem Bilder-Ordner ersetzt. '
        + 'Für Karten mit in der Code-Umgebung gezeichneten Bildern ist die Datei zu groß: die gibst du als Download.',
      inputSchema: {
        type: 'object',
        properties: {
          dateiname: { type: 'string', description: 'z. B. folterkeller-homebrew.nsbrew oder folterkeller-keller.nsmap' },
          inhalt: { type: 'string', description: 'Kompletter Dateiinhalt als JSON-Text' },
        },
        required: ['dateiname', 'inhalt'], additionalProperties: false,
      },
      run: ({ dateiname, inhalt }) => send(dateiname, inhalt),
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
        + 'Nach jedem Schritt aufrufen, der etwas hinzufügt, ändert oder baut. Die vorige Fassung bleibt als Sicherung erhalten.',
      inputSchema: {
        type: 'object',
        properties: {
          kurzname: { type: 'string', description: 'Kurzname des Abenteuers (klein, ohne Leerzeichen), z. B. folterkeller' },
          inhalt: { type: 'string', description: 'Vollständige Bibel als Markdown' },
        },
        required: ['kurzname', 'inhalt'], additionalProperties: false,
      },
      run: ({ kurzname, inhalt }) => saveBible(kurzname, inhalt),
    },
    {
      name: 'nerdshelf_bild',
      title: 'NerdShelf: Kartenbild ansehen',
      description: 'Zeigt ein Bild aus dem Bilder-Ordner (z. B. eine eigene Karte, für die du Wände und Lichter einrichten sollst). '
        + 'Sehr große Bilder bitte stattdessen in den Chat ziehen lassen.',
      inputSchema: {
        type: 'object',
        properties: { name: { type: 'string', description: 'Dateiname im Bilder-Ordner' } },
        required: ['name'], additionalProperties: false,
      },
      run: ({ name }) => showImage(name),
    },
  ]

  function startText() {
    const idx = kitIndex()
    let guide = ''
    try { guide = readFileSync(join(kitDir, 'anleitung.md'), 'utf8') } catch { guide = '(anleitung.md fehlt im Kit)' }
    const files = kitFiles()
      .map((f) => `- ${f.name}${f.beschreibung ? ` — ${f.beschreibung}` : ''} (${fmtSize(f.groesse || 0)})`)
    const adventures = listBibles()
      .map((a) => `- ${a.kurzname} — zuletzt geändert ${fmtDate(a.mtime)}`)
    const images = listDir(dir('bilder'), (n) => !!IMAGE_MIME[extname(n).toLowerCase()]).map((f) => {
      let size = null
      try { size = imageSize(readFileSync(join(dir('bilder'), f.name))) } catch { /* egal */ }
      return `- bild:${f.name} — ${size ? `${size.width} × ${size.height} px, ` : ''}${fmtSize(f.size)}`
    })
    const inbox = listDir(dir('eingang'), (n) => /\.(nsbrew|nsmap)$/i.test(n))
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
      `### Kartenbilder im Bilder-Ordner (${dir('bilder')})`,
      ...(images.length ? images : ['- keine']),
      '',
      `### Eingang: ${inbox.length ? `${inbox.length} Datei(en) warten auf den Import in NerdShelf (${inbox.map((f) => f.name).join(', ')})` : 'leer'}`,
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

  async function send(dateiname, inhalt) {
    const name0 = safeName(dateiname)
    if (!name0) return fail('Ungültiger Dateiname (nur ein Name, kein Pfad).')
    const r = await check(inhalt, { real: true })
    if (!r.ok) return fail(`Nicht geschickt.\n${report(r)}`)
    const ext = `.${r.kind}`
    const name = name0.toLowerCase().endsWith(ext) ? name0 : `${name0.replace(/\.(nsmap|nsbrew|json)$/i, '')}${ext}`
    const body = JSON.stringify(r.data)
    if (Buffer.byteLength(body) > MAX_MAP_BYTES) return fail(`Nicht geschickt: ${fmtSize(Buffer.byteLength(body))} ist zu groß (höchstens 30 MB). Bilder als JPEG verkleinern.`)
    mkdirSync(dir('eingang'), { recursive: true })
    const target = join(dir('eingang'), name)
    const replaced = existsSync(target)
    writeFileSync(`${target}.tmp`, body)
    if (replaced) unlinkSync(target)
    renameSync(`${target}.tmp`, target)
    const where = r.kind === 'nsbrew'
      ? 'In NerdShelf: Homebrew → Importieren (oder die Meldung „Von Claude" anklicken).'
      : 'In NerdShelf als Spielleitung: Spieltisch → Karten → Von Claude.'
    return text(`Geschickt: ${name} (${fmtSize(Buffer.byteLength(body))})${replaced ? ', ältere Fassung ersetzt' : ''}.\n${report(r)}\n\n${where}`)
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

  function saveBible(kurzname, inhalt) {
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
    return text(`Bibel „${k}" ${existed ? 'aktualisiert (vorige Fassung gesichert)' : 'angelegt'}: ${p}`)
  }

  function showImage(name) {
    const p = imagePath(name)
    if (!p) return fail(`Kein Bild „${name}" im Bilder-Ordner (${dir('bilder')}).`)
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
  ]

  // ── JSON-RPC ──
  let client = null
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
            capabilities: { tools: {}, prompts: {} },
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

  heartbeat(null)
  return { handle, check, tools: TOOLS, prompts: PROMPTS }
}

/** Über stdin/stdout laufen lassen (vom Lader aufgerufen). */
export function start(opts) {
  const log = (m) => process.stderr.write(`[nerdshelf] ${m}\n`)
  const server = createServer({ ...opts, log })
  const write = (obj) => process.stdout.write(`${JSON.stringify(obj)}\n`)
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
