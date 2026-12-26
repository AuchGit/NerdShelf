// homebrewImport.js
//
// Erkannte Homebrew-Einträge (convert/, Import-Fenster) in die eigene Sammlung übernehmen
// und die Sammlung als Datei speichern. Gleicher Name + gleiche Quelle wie ein
// vorhandener Eintrag → der Eintrag wird aktualisiert statt verdoppelt.
// Token- und Handout-Bilder als data:-URL werden hochgeladen (öffentlicher
// Link, Name aus dem Inhalts-Hash — dasselbe Bild liegt nur einmal im Speicher).
// SVG-Bilder werden vorher in ein normales Bild umgewandelt (Spieltisch).
// Ein Bild aus der Datei ersetzt nur ein Bild, das selbst aus einer Datei kam
// (_fileImage merkt es sich): ein im Editor eingesetztes eigenes Bild bleibt.
import { supabase } from '../../character-builder/lib/supabase'
import { dataUrlToBlob, rasterIfSvg } from '../../../../shared/images/svgImage'
import { saveHomebrew, listOwnHomebrew } from './homebrewStore'
import { FILE_KINDS, buildHomebrewFile } from './homebrewFile'
import { adventuresOf, categoryOf, withTags } from './homebrewTags'

const BUCKET = 'vtt-maps'
const low = (v) => String(v ?? '').toLowerCase()
// Gleicher Eintrag = gleicher Name + gleiche Quelle; Subklassen und Features
// zusätzlich an derselben Klasse (Features auch auf derselben Stufe).
export const sameEntry = (kind, a, b) => low(a?.name) === low(b?.name) && low(a?.source) === low(b?.source)
  && (kind !== 'subclasses' && kind !== 'features' ? true : low(a?.className) === low(b?.className))
  && (kind !== 'features' ? true : Number(a?.level || 1) === Number(b?.level || 1))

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
      existing[kind] ||= await listOwnHomebrew(kind)
      const prev = existing[kind].find((e) => sameEntry(kind, e, entry))
      const e = { ...entry }
      delete e._base
      delete e._fileImage
      if (kind === 'creatures' && e.token) {
        try { e.tokenUrl = await uploadTokenImage(e.token) }
        catch (err) { warnings.push(`${entry.name}: Token-Bild nicht hochgeladen (${err?.message || err}).`) }
        delete e.token
      }
      if ((kind === 'handouts' || kind === 'items') && e.image) {
        try { e.imageUrl = await uploadTokenImage(e.image, kind) }
        catch (err) { warnings.push(`${entry.name}: Bild nicht hochgeladen (${err?.message || err}).`) }
        delete e.image
      }
      keepImage(kind, e, prev)
      if (prev?._localMeta) e._localMeta = { ...prev._localMeta }
      // Aktualisieren: Abenteuer kommen dazu statt zu ersetzen, eine Kategorie bleibt,
      // wenn die neue Fassung keine mitbringt.
      const tagged = prev
        ? withTags(kind, e, { abenteuer: [...adventuresOf(prev), ...adventuresOf(e)], kategorie: categoryOf(kind, e) || categoryOf(kind, prev) })
        : e
      const res = await saveHomebrew(kind, tagged)
      saved.push({ kind, entry: res || tagged })
      if (prev) updated++
      else created++
    } catch (err) {
      failed.push(`${entry.name}: ${err?.message || err}`)
    }
  }
  return { created, updated, failed, warnings, saved }
}

const IMAGE_FIELD = { creatures: 'tokenUrl', items: 'imageUrl', handouts: 'imageUrl' }

/**
 * Bild beim Aktualisieren eines vorhandenen Eintrags: Ein vorhandenes Bild bleibt,
 * wenn die neue Fassung keins mitbringt (etwa dieselben NSCs noch einmal im
 * homebrew-Block einer Karte) oder wenn es ein eigenes ist — also nicht das, das
 * zuletzt aus einer Datei kam (_fileImage). Ändert e.
 */
export function keepImage(kind, e, prev) {
  const field = IMAGE_FIELD[kind]
  if (!field) return e
  const fromFile = e[field] || null
  const had = prev?.[field] || null
  const own = !!had && had !== prev?._fileImage
  if (had && (!fromFile || own)) e[field] = had
  if (fromFile) e._fileImage = fromFile
  else if (had && prev?._fileImage) e._fileImage = prev._fileImage
  return e
}

// Längste Seite beim Umwandeln von SVG — wie beim Hochladen eigener Bilder im Editor.
const SVG_SIDE = { tokens: 512, items: 1024, handouts: 2048 }

/** data:image/…-URL hochladen → öffentlicher Link; https-Links bleiben. */
export async function uploadTokenImage(src, folder = 'tokens') {
  if (/^https?:\/\//i.test(src)) return src
  const blob = await rasterIfSvg(dataUrlToBlob(src), SVG_SIDE[folder] || 1024)
  const buf = await blob.arrayBuffer()
  const digest = await crypto.subtle.digest('SHA-1', buf)
  const hash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
  const ext = (blob.type.split('/')[1] || 'png').replace('jpeg', 'jpg').replace('svg+xml', 'svg')
  const path = `homebrew/${folder}/${hash}.${ext}`
  const { error } = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: blob.type || 'image/png', upsert: true })
  if (error && !/exists/i.test(error.message)) throw error
  return supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl
}

/** Die ganze eigene Sammlung als Datei-Objekt (.nsbrew). */
export async function buildOwnHomebrewFile(name = 'Mein Homebrew') {
  const byKind = {}
  for (const kind of new Set(Object.values(FILE_KINDS))) byKind[kind] = await listOwnHomebrew(kind).catch(() => [])
  return buildHomebrewFile(byKind, { name })
}

/**
 * JSON speichern: in der Desktop-App per Speichern-Dialog, im Browser als Download.
 * @param filter optional { name, extensions } für den Speichern-Dialog
 */
export async function saveJsonFile(obj, filename, title = 'Datei speichern', filter = { name: 'JSON', extensions: ['json'] }) {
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
      filters: [filter],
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
