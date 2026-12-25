// Verbindung zu Claude Desktop (nur Desktop-App).
//
// Die Erweiterung „NerdShelf" für Claude Desktop ist ein kleiner Lader; alles
// Inhaltliche liest sie aus dem Arbeitsordner Dokumente\NerdShelf\Claude.
// Diese App hält dort das Kit auf dem Stand ihrer Version (syncClaudeKit, beim
// Start), installiert die Erweiterung (installClaudeExtension) und liest den
// Eingang, in den Claude fertige Dateien legt. Dazu beantwortet sie Anfragen
// der Erweiterung (Kampagnen lesen/anlegen, Karte holen — siehe
// features/dnd/claude/claudeAgent.js; Bilder erzeugen — siehe claudeImages.js)
// und meldet in nerdshelf.json, ob sie läuft. Auf Wunsch holt sie neue
// NerdShelf-Dateien aus dem Download-Ordner in den Eingang. Rust-Seite: src-tauri/src/claude.rs (beobachtet die Ordner und meldet
// Änderungen als Ereignis "claude-changed").
// Kit und Erweiterung baut scripts/build-claude-kit.mjs nach public/claude/.
import { useEffect, useState, useSyncExternalStore } from 'react'

const isTauri = () => typeof window !== 'undefined' && !!window.__TAURI_INTERNALS__
// Kit und Erweiterung liegen als statische Dateien unter <base>/claude/.
export const CLAUDE_ASSETS = `${import.meta.env.BASE_URL || '/'}claude/`

/** Ordnername wie in der Erweiterung: klein, ohne Umlaute, nur a–z, 0–9 und "-". */
export function claudeSlug(name) {
  return String(name || '').toLowerCase().replace(/ß/g, 'ss').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48)
}

/** Nur in der Desktop-App (Windows, macOS, Linux), nicht auf dem Handy. */
export const claudeAvailable = () => isTauri() && !/Android|iPhone|iPad/i.test(navigator.userAgent || '')

async function call(cmd, args) {
  const { invoke } = await import('@tauri-apps/api/core')
  return invoke(cmd, args)
}

const bytes = async (url) => {
  const res = await fetch(url, { cache: 'no-store' })
  if (!res.ok) throw new Error(`${url}: ${res.status}`)
  return Array.from(new Uint8Array(await res.arrayBuffer()))
}

let syncing = null
/**
 * Kit-Ordner auf den Stand dieser Version bringen (einmal pro Start).
 * @returns {Promise<boolean>} true, wenn etwas geschrieben wurde
 */
export function syncClaudeKit() {
  if (!claudeAvailable()) return Promise.resolve(false)
  if (!syncing) {
    syncing = (async () => {
      const res = await fetch(`${CLAUDE_ASSETS}kit/index.json`, { cache: 'no-store' })
      if (!res.ok) return false // Entwicklungsstand ohne gebautes Kit
      const indexText = await res.text()
      const index = JSON.parse(indexText)
      const info = await call('claude_info')
      if (info?.kit?.version === index.version) return false
      const names = [...(index.files || []).map((f) => f.name), ...(index.intern || [])]
      const files = await Promise.all(names.map(async (name) => ({ name, data: await bytes(`${CLAUDE_ASSETS}kit/${encodeURIComponent(name)}`) })))
      return call('claude_sync_kit', { index: indexText, files })
    })().catch((e) => {
      console.warn('[claude] Kit-Abgleich fehlgeschlagen:', e)
      syncing = null
      return false
    })
  }
  return syncing
}

/** Erweiterung speichern und öffnen — Claude Desktop zeigt den Installationsdialog. */
export async function installClaudeExtension() {
  await syncClaudeKit()
  return call('claude_open_extension', { data: await bytes(`${CLAUDE_ASSETS}nerdshelf.mcpb`) })
}

/**
 * Stand der Verbindung.
 * @returns {Promise<{ ordner: string, kitVersion: string|null, connected: boolean,
 *   lastStart: string|null, client: string|null, outdated: boolean }>}
 */
export async function claudeStatus() {
  const [info, ext] = await Promise.all([
    call('claude_info'),
    fetch(`${CLAUDE_ASSETS}erweiterung.json`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
  ])
  const v = info?.verbindung || null
  return {
    ordner: info?.ordner || '',
    kitVersion: info?.kit?.version || null,
    connected: !!v,
    lastStart: v?.gestartet || null,
    client: v?.client?.name ? [v.client.title || v.client.name, v.client.version].filter(Boolean).join(' ') : null,
    // Neuere Lader-Version mitgeliefert → einmal neu installieren.
    outdated: !!(v && ext?.loader && String(v.loader ?? '') !== String(ext.loader)),
  }
}

export const openClaudeFolder = (sub) => call('claude_open_folder', { sub: sub || null })
/** Datei aus dem Eingang; Verweise "bild:<name>" sind durch die Bilder aus Claude\Bilder ersetzt. */
export const readClaudeInbox = (name) => call('claude_inbox_read', { name })

/** Erzeugtes Bild unter Claude\Bilder\<name> ablegen. */
export const saveClaudeImage = (name, bytes) => call('claude_image_save', { name, data: Array.from(bytes) })
/** Warteschlange der bestellten Bilder lesen (ohne text) oder ersetzen. */
export const claudeImageQueue = (text) => call('claude_image_queue', { text: typeof text === 'string' ? text : null })
/**
 * Abholen aus dem Download-Ordner: Stand lesen oder (mit an) umschalten.
 * @returns {Promise<{ an: boolean, ordner: string|null }>}
 */
export const claudeDownloads = (an) => call('claude_downloads', { an: typeof an === 'boolean' ? an : null })

// ── Ereignis vom Ordner-Wächter (Rust) ─────────────────────────────────

const changeListeners = new Set()
let listening = null
function ensureListening() {
  if (listening || !claudeAvailable()) return
  listening = import('@tauri-apps/api/event')
    .then(({ listen }) => listen('claude-changed', () => changeListeners.forEach((fn) => fn())))
    .catch((e) => { console.warn('[claude] Ereignis nicht verfügbar:', e); listening = null })
}
/** fn läuft, sobald sich Eingang, Anfragen oder Bilder ändern (auch bei verdecktem Fenster). */
export function onClaudeChanged(fn) {
  if (!claudeAvailable()) return () => {}
  changeListeners.add(fn)
  ensureListening()
  return () => changeListeners.delete(fn)
}

/** fn(namen) läuft, wenn der Wächter Dateien aus dem Download-Ordner in den Eingang geholt hat. */
export function onClaudeDownloads(fn) {
  if (!claudeAvailable()) return () => {}
  let off = null
  let gone = false
  import('@tauri-apps/api/event')
    .then(({ listen }) => listen('claude-downloads', (e) => fn(Array.isArray(e.payload) ? e.payload : [])))
    .then((u) => { if (gone) u(); else off = u })
    .catch(() => {})
  return () => { gone = true; off?.() }
}

// ── Anfragen der Erweiterung und Dateien für Claude ───────────────────

/** @returns {Promise<{ id: string, body: string }[]>} */
export const claudeRequests = () => call('claude_requests')
export const claudeAnswer = (id, answer) => call('claude_answer', { id, body: JSON.stringify(answer) })
/**
 * Datei unter Kampagnen\… schreiben. `content` ist Text oder ein Uint8Array/Blob.
 * @returns {Promise<string>} voller Pfad
 */
export async function claudeWrite(path, content) {
  if (typeof content === 'string') return call('claude_write', { path, text: content })
  const buf = content instanceof Blob ? new Uint8Array(await content.arrayBuffer()) : content
  return call('claude_write', { path, data: Array.from(buf) })
}

// Lebenszeichen für die Erweiterung (nerdshelf.json): angemeldet? welcher
// Spieltisch ist offen? Rust hält die Datei frisch, solange die App läuft.
let appState = {}
const appStateListeners = new Set()
export const getClaudeAppState = () => appState
export function setClaudeAppState(patch) {
  if (!claudeAvailable()) return
  const next = { ...appState, ...patch }
  if (JSON.stringify(next) === JSON.stringify(appState)) return
  appState = next
  appStateListeners.forEach((fn) => fn(appState))
  call('claude_set_state', { data: appState }).catch((e) => console.warn('[claude] Stand nicht gemeldet:', e))
}
const subscribeAppState = (fn) => { appStateListeners.add(fn); return () => appStateListeners.delete(fn) }
export const useClaudeAppState = () => useSyncExternalStore(subscribeAppState, getClaudeAppState)

// ── Eingang: ein gemeinsamer Abfrager für alle, die zuhören ────────────

let inbox = []
let inboxKey = ''
let timer = null
const listeners = new Set()

function poll() {
  call('claude_inbox').then((list) => {
    const key = JSON.stringify(list)
    if (key === inboxKey) return
    inboxKey = key
    inbox = list
    listeners.forEach((fn) => fn(list))
  }, () => { /* Ordner fehlt noch: leer lassen */ })
}

/** Eingang sofort neu lesen (z. B. nach einem Import). */
export const refreshClaudeInbox = () => { if (claudeAvailable()) poll() }

let offChange = null
export function subscribeClaudeInbox(fn) {
  if (!claudeAvailable()) return () => {}
  listeners.add(fn)
  fn(inbox)
  if (!timer) {
    poll()
    // Der Wächter meldet Änderungen sofort; das Intervall fängt nur Ausfälle ab.
    offChange = onClaudeChanged(poll)
    timer = setInterval(() => { if (document.visibilityState === 'visible') poll() }, 4000)
  }
  return () => {
    listeners.delete(fn)
    if (!listeners.size) { clearInterval(timer); timer = null; offChange?.(); offChange = null }
  }
}

/**
 * Nach dem Import: Datei nach Eingang\erledigt verschieben (bei fehler: true
 * nach Eingang\fehler). `ergebnis` (Objekt) liest die Erweiterung und meldet
 * es Claude.
 */
export async function markClaudeInboxDone(name, { ergebnis, fehler } = {}) {
  try {
    await call('claude_inbox_done', { name, ergebnis: ergebnis ? JSON.stringify(ergebnis) : null, fehler: !!fehler })
  } catch (e) { console.warn('[claude] erledigt fehlgeschlagen:', e) }
  refreshClaudeInbox()
}

/**
 * Dateien im Eingang, optional nur eine Endung (".nsbrew" / ".nsmap").
 * `ziel` ({ kampagne, kampagneName, karte, karteName }) steht da, wenn Claude
 * die Datei für eine Kampagne geschickt hat — die übernimmt NerdShelf selbst.
 * `bilder`: Verweise "bild:<name>", deren Bild in Claude\Bilder (noch) fehlt.
 * @returns {{ name: string, size: number, modified: number, ziel: object|null, bilder: string[] }[]}
 */
export function useClaudeInbox(ext) {
  const [list, setList] = useState(inbox)
  useEffect(() => subscribeClaudeInbox(setList), [])
  return ext ? list.filter((f) => f.name.toLowerCase().endsWith(ext)) : list
}

/** Meldungen des Hintergrund-Diensts (z. B. „Homebrew von Claude übernommen") für den Hinweis. */
export const CLAUDE_RESULT_EVENT = 'nerdshelf:claude-result'

// ── „Im Homebrew importieren" aus dem Hinweis heraus ──────────────────

const HOMEBREW_IMPORT_EVENT = 'nerdshelf:claude-homebrew-import'
let pendingHomebrewImport = false

/** Homebrew-Seite öffnen und dort den Import mit den Dateien von Claude starten. */
export function requestClaudeHomebrewImport(navigate) {
  pendingHomebrewImport = true
  window.dispatchEvent(new Event(HOMEBREW_IMPORT_EVENT))
  if (window.location.pathname.startsWith('/dnd')) window.location.hash = '/homebrew'
  else if (navigate) navigate({ pathname: '/dnd/', hash: '#/homebrew' })
  else window.location.assign('/dnd/#/homebrew')
}

/** Homebrew-Seite: ruft onOpen, wenn der Import von Claude angefordert wurde. */
export function useClaudeHomebrewImportRequest(onOpen) {
  useEffect(() => {
    const take = () => {
      if (!pendingHomebrewImport) return
      pendingHomebrewImport = false
      onOpen()
    }
    take()
    window.addEventListener(HOMEBREW_IMPORT_EVENT, take)
    return () => window.removeEventListener(HOMEBREW_IMPORT_EVENT, take)
  }, [onOpen])
}
