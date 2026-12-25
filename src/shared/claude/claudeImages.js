// Bilder, die Claude bestellt (Anfrage „bilder" der Erweiterung): Diese App
// erzeugt sie nacheinander über den Bilddienst (shared/images/imageGen.js) und
// legt sie in Claude\Bilder ab. Dateien im Eingang, die mit "bild:<name>"
// darauf verweisen, warten, solange ihr Bild noch in Arbeit ist; danach löst
// die Desktop-App die Verweise beim Lesen auf (claude_inbox_read).
// Die Warteschlange steht in Bilder\.warteschlange.json — nur diese App
// schreibt sie, die Erweiterung liest daraus den Stand für Claude. So überlebt
// sie auch einen Neustart.
import { useSyncExternalStore } from 'react'
import {
  FREE_GAP_MS, IMAGE_KINDS, IMAGE_KIND_IDS, KEY_GAP_MS, generateImage, getImageServiceKey, imageFileName, randomSeed,
} from '../images/imageGen'
import { normalizeImage } from '../images/imageFile'
import { CLAUDE_RESULT_EVENT, claudeAvailable, claudeImageQueue, saveClaudeImage, setClaudeAppState } from './claudeBridge'

const MAX_PER_REQUEST = 60
const MAX_DESC = 600
const MAX_STYLE = 200
const FAILED_KEEP_MS = 30 * 60 * 1000
const BUSY_RETRIES = 2

let queue = [] // { name, art, beschreibung, stil, seed, status: 'wartet'|'laeuft'|'fehler', fehler?, bestellt, versuche }
let loading = null
let running = false
let waitUntil = 0
let blockedKey = '' // abgelehnter Schlüssel: für den Rest der Sitzung ohne
let keyProblem = ''
let made = 0
let failed = []
let batch = 0 // zählt hoch, wenn nach einer Pause neue Bilder bestellt werden
const listeners = new Set()

const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim()
const tellUi = (detail) => window.dispatchEvent(new CustomEvent(CLAUDE_RESULT_EVENT, { detail }))

let snapshot = makeSnapshot()
function makeSnapshot() {
  const open = queue.filter((q) => q.status !== 'fehler')
  return {
    offen: open.length,
    schub: batch,
    laeuft: queue.find((q) => q.status === 'laeuft')?.name || null,
    wartetBis: waitUntil || null,
    fehler: queue.filter((q) => q.status === 'fehler').map((q) => ({ name: q.name, fehler: q.fehler })),
    schluesselProblem: keyProblem || null,
  }
}
function emit() {
  snapshot = makeSnapshot()
  listeners.forEach((fn) => fn(snapshot))
}

export function subscribeClaudeImages(fn) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}
export const getClaudeImages = () => snapshot
/** { offen, laeuft, wartetBis, fehler, schluesselProblem } — für Hinweise in der Oberfläche. */
export const useClaudeImages = () => useSyncExternalStore(subscribeClaudeImages, getClaudeImages)

/** Nach dem Speichern eines anderen Schlüssels: alte Meldung weg, wieder mit Schlüssel versuchen. */
export function imageKeyChanged() {
  if (keyProblem && blockedKey !== getImageServiceKey()) { keyProblem = ''; emit() }
  reportKey()
}
// Für die Erweiterung (nerdshelf.json): mit Schlüssel geht es viel schneller.
const reportKey = () => setClaudeAppState({ bildSchluessel: !!usableKey() })

const usableKey = () => {
  const k = getImageServiceKey()
  return k && k !== blockedKey ? k : ''
}
const secondsPerImage = () => Math.round((usableKey() ? KEY_GAP_MS + 2500 : FREE_GAP_MS + 3000) / 1000)

// Die Datei trägt zweierlei: „bilder" (Stand für Claude, ohne lange Texte) und
// „auftraege" (alles, was die App zum Weitermachen nach einem Neustart braucht).
function persist() {
  const body = {
    stand: new Date().toISOString(),
    schluessel: !!usableKey(),
    sekundenProBild: secondsPerImage(),
    ...(keyProblem ? { schluesselProblem: keyProblem } : {}),
    bilder: queue.map((q) => ({
      name: q.name, art: q.art, status: q.status, bestellt: q.bestellt, ...(q.fehler ? { fehler: q.fehler } : {}),
    })),
    auftraege: queue,
  }
  return claudeImageQueue(JSON.stringify(body, null, 2)).catch((e) => console.warn('[claude] Bilder-Warteschlange:', e))
}

function loadQueue() {
  if (!loading) {
    loading = (async () => {
      let saved
      try { saved = JSON.parse((await claudeImageQueue()) || 'null') } catch { saved = null }
      // Gescheiterte nach 30 min vergessen; was gerade lief, kommt wieder dran.
      const now = Date.now()
      const jobs = Array.isArray(saved?.auftraege) ? saved.auftraege : []
      queue = jobs.filter((q) => q?.name && q?.beschreibung && IMAGE_KIND_IDS.includes(q.art))
        .filter((q) => q.status !== 'fehler' || now - (q.zeit || 0) < FAILED_KEEP_MS)
        .map((q) => ({ ...q, status: q.status === 'laeuft' ? 'wartet' : q.status }))
      emit()
    })()
  }
  return loading
}

/** Beim Start der App: gespeicherte Warteschlange weiter abarbeiten. */
export function startClaudeImages() {
  if (!claudeAvailable()) return
  reportKey()
  loadQueue().then(() => { if (queue.length) { persist(); pump() } })
}

/** Wird das Bild (Dateiname wie im Verweis "bild:<name>") gerade noch erzeugt? */
export function isImagePending(ref) {
  const name = imageFileName(ref)
  return !!name && queue.some((q) => q.name === name && q.status !== 'fehler')
}

/** Eingangsdatei wartet auf Bilder, die die App gerade erzeugt. */
export const waitsForImages = (file) => (file?.bilder || []).some(isImagePending)

/**
 * Anfrage „bilder" der Erweiterung: { bilder: [{ name, art, beschreibung }], stil? }.
 * Antwortet sofort; erzeugt wird im Hintergrund.
 */
export async function queueClaudeImages(req) {
  await loadQueue()
  const list = Array.isArray(req?.bilder) ? req.bilder : []
  if (!list.length) return { ok: false, fehler: 'bilder fehlt: eine Liste mit { name, art, beschreibung }.' }
  const angenommen = []
  const fehler = []
  const now = Date.now()
  for (const b of list.slice(0, MAX_PER_REQUEST)) {
    const name = imageFileName(b?.name)
    if (!name) { fehler.push(`Bild ohne gültigen Namen (${JSON.stringify(b?.name ?? '')}).`); continue }
    const art = IMAGE_KIND_IDS.includes(b?.art) ? b.art : null
    if (!art) { fehler.push(`${name}: art muss ${IMAGE_KIND_IDS.join(', ')} sein.`); continue }
    const beschreibung = clean(b?.beschreibung).slice(0, MAX_DESC)
    if (!beschreibung) { fehler.push(`${name}: beschreibung fehlt.`); continue }
    const stil = clean(b?.stil || req.stil).slice(0, MAX_STYLE)
    const job = { name, art, beschreibung, stil, seed: Number.isInteger(b?.seed) ? b.seed : randomSeed(), status: 'wartet', bestellt: now, versuche: 0 }
    // Schon bestellt und noch nicht dran (oder gescheitert): durch die neue Bestellung ersetzen.
    const i = queue.findIndex((q) => q.name === name && q.status !== 'laeuft')
    if (i >= 0) queue[i] = job
    else queue.push(job)
    angenommen.push(name)
  }
  if (angenommen.length && !queue.some((q) => q.status === 'laeuft') && !running) batch++
  if (list.length > MAX_PER_REQUEST) fehler.push(`Höchstens ${MAX_PER_REQUEST} Bilder pro Bestellung — der Rest wurde nicht angenommen.`)
  emit()
  await persist()
  pump()
  const offen = queue.filter((q) => q.status !== 'fehler').length
  return {
    ok: angenommen.length > 0,
    angenommen, fehler,
    warteschlange: offen,
    schluessel: !!usableKey(),
    sekundenProBild: secondsPerImage(),
    geschaetztSekunden: offen * secondsPerImage(),
    ...(keyProblem ? { schluesselProblem: keyProblem } : {}),
  }
}

async function runJob(job) {
  const onWait = (ms) => { waitUntil = Date.now() + ms; emit() }
  const opts = { kind: job.art, description: job.beschreibung, style: job.stil, seed: job.seed }
  const key = usableKey()
  let out
  try {
    out = await generateImage({ ...opts, key }, { onWait })
  } catch (e) {
    if (!key || (e.code !== 'KEY' && e.code !== 'CREDIT')) throw e
    // Schlüssel abgelehnt oder Guthaben leer: ohne Schlüssel weiter.
    blockedKey = key
    keyProblem = `${e.message} Bilder kommen bis dahin vom kostenlosen Dienst.`
    emit()
    reportKey()
    out = await generateImage(opts, { onWait })
  }
  waitUntil = 0
  const size = IMAGE_KINDS[job.art]
  const img = await normalizeImage(out.bytes, out.mime, { width: size.width, height: size.height })
  await saveClaudeImage(job.name, img.bytes)
}

async function pump() {
  if (running) return
  running = true
  try {
    for (;;) {
      const job = queue.find((q) => q.status === 'wartet')
      if (!job) break
      job.status = 'laeuft'
      emit()
      await persist()
      try {
        await runJob(job)
        queue = queue.filter((q) => q !== job)
        made++
      } catch (e) {
        waitUntil = 0
        job.versuche = (job.versuche || 0) + 1
        if ((e.code === 'BUSY' || e.code === 'NETWORK') && job.versuche <= BUSY_RETRIES) {
          // Dienst ausgelastet oder Netz weg: später noch einmal, hinten anstellen.
          job.status = 'wartet'
          queue = [...queue.filter((q) => q !== job), job]
          waitUntil = Date.now() + 60_000
          emit()
          await new Promise((r) => setTimeout(r, 60_000))
          waitUntil = 0
        } else {
          job.status = 'fehler'
          job.fehler = e?.message || String(e)
          job.zeit = Date.now()
          failed.push(job.name)
        }
      }
      emit()
      await persist()
    }
  } finally {
    running = false
    waitUntil = 0
    emit()
  }
  if (made) tellUi({ text: made === 1 ? 'Ein Bild für Claude erzeugt.' : `${made} Bilder für Claude erzeugt.` })
  if (failed.length) tellUi({ text: `Nicht erzeugt: ${failed.join(', ')} — Claude kann es noch einmal versuchen.`, error: true })
  made = 0
  failed = []
}
