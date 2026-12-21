// homebrewImport.js
//
// Homebrew-Datei (homebrewFile.js) in die eigene Homebrew-Sammlung übernehmen
// und die Sammlung als Datei speichern. Gleicher Name + gleiche Quelle wie ein
// vorhandener Eintrag → der Eintrag wird aktualisiert statt verdoppelt.
// Token-Bilder als data:-URL werden hochgeladen (öffentlicher Link, Name aus
// dem Inhalts-Hash — dasselbe Bild liegt nur einmal im Speicher).
import { supabase } from '../../character-builder/lib/supabase'
import { listHomebrew, saveHomebrew } from './homebrewStore'
import { FILE_KINDS, buildHomebrewFile, parseHomebrewFile, describeCounts } from './homebrewFile'

const BUCKET = 'vtt-maps'
const sameEntry = (a, b) => String(a?.name || '').toLowerCase() === String(b?.name || '').toLowerCase()
  && String(a?.source || '').toLowerCase() === String(b?.source || '').toLowerCase()

/**
 * @param parsed     Ergebnis von parseHomebrewFile
 * @param onProgress optional (text) => void
 * @returns {{ created, updated, failed: string[], warnings: string[], saved: [{kind, entry}] }}
 */
export async function importHomebrewEntries(parsed, { onProgress } = {}) {
  const existing = {}
  const failed = []
  const warnings = []
  const saved = []
  let created = 0
  let updated = 0
  const n = parsed?.entries?.length || 0
  for (const [i, { kind, entry }] of (parsed?.entries || []).entries()) {
    onProgress?.(`${i + 1}/${n}: ${entry.name}`)
    try {
      existing[kind] ||= await listHomebrew(kind)
      const prev = existing[kind].find((e) => sameEntry(e, entry))
      const e = { ...entry }
      if (kind === 'creatures' && e.token) {
        try { e.tokenUrl = await uploadTokenImage(e.token) }
        catch (err) { warnings.push(`${entry.name}: Token-Bild nicht hochgeladen (${err?.message || err}).`) }
        delete e.token
      }
      if (prev?._localMeta) e._localMeta = { ...prev._localMeta }
      const res = await saveHomebrew(kind, e)
      saved.push({ kind, entry: res || e })
      if (prev) updated++
      else created++
    } catch (err) {
      failed.push(`${entry.name}: ${err?.message || err}`)
    }
  }
  return { created, updated, failed, warnings, saved }
}

/** data:image/…-URL hochladen → öffentlicher Link; https-Links bleiben. */
export async function uploadTokenImage(src) {
  if (/^https?:\/\//i.test(src)) return src
  const blob = dataUrlToBlob(src)
  const buf = await blob.arrayBuffer()
  const digest = await crypto.subtle.digest('SHA-1', buf)
  const hash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
  const ext = (blob.type.split('/')[1] || 'png').replace('jpeg', 'jpg').replace('svg+xml', 'svg')
  const path = `homebrew/tokens/${hash}.${ext}`
  const { error } = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: blob.type || 'image/png', upsert: true })
  if (error && !/exists/i.test(error.message)) throw error
  return supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl
}

function dataUrlToBlob(s) {
  const m = /^data:([^;,]+)?(;base64)?,/.exec(s)
  if (!m) throw new Error('kein data:-Bild')
  const type = m[1] || 'image/png'
  const body = s.slice(m[0].length)
  if (!m[2]) return new Blob([decodeURIComponent(body)], { type })
  const bin = atob(body.replace(/\s+/g, ''))
  const arr = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i)
  return new Blob([arr], { type })
}

/** Die ganze eigene Sammlung (nur Arten, die das Dateiformat kennt) als Datei-Objekt. */
export async function buildOwnHomebrewFile(name = 'Mein Homebrew') {
  const byKind = {}
  for (const kind of Object.values(FILE_KINDS)) byKind[kind] = await listHomebrew(kind)
  return buildHomebrewFile(byKind, { name })
}

/** JSON speichern: in der Desktop-App per Speichern-Dialog, im Browser als Download. */
export async function saveJsonFile(obj, filename, title = 'Datei speichern') {
  const json = JSON.stringify(obj, null, 2)
  if (window.__TAURI_INTERNALS__) {
    const { save } = await import('@tauri-apps/plugin-dialog')
    const { writeTextFile } = await import('@tauri-apps/plugin-fs')
    const { downloadDir } = await import('@tauri-apps/api/path')
    let baseDir = localStorage.getItem('dndbuilder_export_path')
    if (!baseDir) { try { baseDir = await downloadDir() } catch { baseDir = null } }
    const target = await save({
      title,
      defaultPath: baseDir ? `${baseDir.replace(/[\\/]+$/, '')}/${filename}` : filename,
      filters: [{ name: 'JSON', extensions: ['json'] }],
    })
    if (!target) return null
    await writeTextFile(target, json)
    try {
      const dir = target.replace(/[\\/][^\\/]*$/, '')
      if (dir && dir !== target) localStorage.setItem('dndbuilder_export_path', dir)
    } catch { /* ignore */ }
    return target
  }
  const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
  return filename
}

/** Datei wählen und als JSON lesen (null = abgebrochen). */
export function pickJsonFile(accept = '.json,application/json') {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = accept
    input.onchange = async () => {
      const f = input.files?.[0]
      if (!f) { resolve(null); return }
      try { resolve({ name: f.name, data: JSON.parse(await f.text()) }) }
      catch (e) { reject(new Error(`„${f.name}" ist kein gültiges JSON (${e?.message || e}).`)) }
    }
    input.click()
  })
}

/**
 * Kompletter Ablauf für einen Knopf „Homebrew-Datei importieren": Datei
 * wählen → prüfen → nachfragen (mit Hinweisen) → übernehmen.
 * @returns {null | { text, created, updated, failed, warnings, saved }} null = abgebrochen
 * @throws bei unlesbarer/ungültiger Datei (Meldung für den Nutzer im Fehlertext)
 */
export async function promptHomebrewImport({ onProgress } = {}) {
  const picked = await pickJsonFile()
  if (!picked) return null
  const parsed = parseHomebrewFile(picked.data)
  const hints = parsed.warnings.length
    ? `\n\nHinweise:\n• ${parsed.warnings.slice(0, 8).join('\n• ')}${parsed.warnings.length > 8 ? `\n• … und ${parsed.warnings.length - 8} weitere` : ''}`
    : ''
  if (!window.confirm(`„${parsed.name}" importieren?\n\n${describeCounts(parsed.counts)}\nGleichnamige Einträge (gleiche Quelle) werden aktualisiert.${hints}`)) return null
  const res = await importHomebrewEntries(parsed, { onProgress })
  const parts = [`${res.created} neu`, `${res.updated} aktualisiert`]
  if (res.failed.length) parts.push(`${res.failed.length} fehlgeschlagen`)
  const extra = [...res.failed, ...res.warnings]
  return { ...res, text: `Homebrew importiert: ${parts.join(', ')}.${extra.length ? `\n\n• ${extra.slice(0, 8).join('\n• ')}` : ''}` }
}
