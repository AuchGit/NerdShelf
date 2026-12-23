// Verbindung zu Claude Desktop (nur Desktop-App).
//
// Die Erweiterung „NerdShelf" für Claude Desktop ist ein kleiner Lader; alles
// Inhaltliche liest sie aus dem Arbeitsordner Dokumente\NerdShelf\Claude.
// Diese App hält dort das Kit auf dem Stand ihrer Version (syncClaudeKit, beim
// Start), installiert die Erweiterung (installClaudeExtension) und liest den
// Eingang, in den Claude fertige Dateien legt. Rust-Seite: src-tauri/src/claude.rs.
// Kit und Erweiterung baut scripts/build-claude-kit.mjs nach public/claude/.
import { useEffect, useState } from 'react'

const isTauri = () => typeof window !== 'undefined' && !!window.__TAURI_INTERNALS__
// Kit und Erweiterung liegen als statische Dateien unter <base>/claude/.
export const CLAUDE_ASSETS = `${import.meta.env.BASE_URL || '/'}claude/`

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
export const readClaudeInbox = (name) => call('claude_inbox_read', { name })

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

export function subscribeClaudeInbox(fn) {
  if (!claudeAvailable()) return () => {}
  listeners.add(fn)
  fn(inbox)
  if (!timer) {
    poll()
    timer = setInterval(() => { if (document.visibilityState === 'visible') poll() }, 4000)
  }
  return () => {
    listeners.delete(fn)
    if (!listeners.size) { clearInterval(timer); timer = null }
  }
}

/** Nach dem Import: Datei nach Eingang\erledigt verschieben. */
export async function markClaudeInboxDone(name) {
  try { await call('claude_inbox_done', { name }) } catch (e) { console.warn('[claude] erledigt fehlgeschlagen:', e) }
  refreshClaudeInbox()
}

/**
 * Dateien im Eingang, optional nur eine Endung (".nsbrew" / ".nsmap").
 * @returns {{ name: string, size: number, modified: number }[]}
 */
export function useClaudeInbox(ext) {
  const [list, setList] = useState(inbox)
  useEffect(() => subscribeClaudeInbox(setList), [])
  return ext ? list.filter((f) => f.name.toLowerCase().endsWith(ext)) : list
}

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
