// Bilder erzeugen über den Bilddienst Pollinations (pollinations.ai).
//
// Ohne Schlüssel: kostenlos, ohne Konto. Der Dienst erlaubt dann ein Bild auf
// einmal und mindestens 45 s Abstand je Internetanschluss; die Bilder tragen
// ein kleines Logo in der Ecke.
// Mit eigenem Schlüssel (sk_…, kostenloses Konto auf enter.pollinations.ai):
// besseres Modell, kein Logo, bis zu 20 Bilder pro Minute; verbraucht dafür
// Guthaben des Kontos.
//
// Läuft im Browser, in der Desktop-App und unter Node (fetch ist überall da).
// Der Schlüssel geht nur an den Dienst, nirgendwo sonst hin.

export const FREE_ENDPOINT = 'https://image.pollinations.ai/prompt/'
export const KEY_ENDPOINT = 'https://gen.pollinations.ai/image/'
export const KEY_MODEL = 'black-forest-labs/flux.1-schnell'
export const FREE_GAP_MS = 46_000 // Dienst: mindestens 45 s zwischen zwei Bildern ohne Schlüssel
export const KEY_GAP_MS = 3_200 // 20 pro Minute
const MAX_WAIT_MS = 120_000
const MAX_PROMPT = 900

export const DEFAULT_STYLE = 'detailed digital fantasy painting, soft dramatic light, rich colors'

// Arten: Größe (Fläche höchstens 768 × 768, so viel erlaubt der Dienst ohne
// Schlüssel) und Bildaufbau. Englisch, weil die Modelle das am besten verstehen.
export const IMAGE_KINDS = {
  portrait: {
    label: 'Porträt',
    width: 768, height: 768,
    frame: (d, s) => `Fantasy tabletop RPG character portrait, head and shoulders, facing the viewer: ${d}. ${s}. Centered, plain softly lit background, no text, no frame, no border.`,
  },
  item: {
    label: 'Gegenstand',
    width: 768, height: 768,
    frame: (d, s) => `A single fantasy RPG item: ${d}. ${s}. The whole object centered on a plain dark background, no hands, no text, no frame.`,
  },
  handout: {
    label: 'Handout',
    width: 896, height: 640,
    frame: (d, s) => `Fantasy RPG handout illustration: ${d}. ${s}. No readable text, no frame.`,
  },
}
export const IMAGE_KIND_IDS = Object.keys(IMAGE_KINDS)

const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim()

/** Bildbeschreibung → vollständiger Auftrag an den Dienst. */
export function buildPrompt(kind, description, style) {
  const k = IMAGE_KINDS[kind] || IMAGE_KINDS.portrait
  const d = clean(description).replace(/[.\s]+$/, '') || 'a mysterious figure'
  const s = clean(style).replace(/[.\s]+$/, '') || DEFAULT_STYLE
  const p = k.frame(d, s)
  return p.length > MAX_PROMPT ? `${p.slice(0, MAX_PROMPT - 1)}…` : p
}

/** Dateiname für ein erzeugtes Bild: klein, ohne Umlaute, immer .jpg. */
export function imageFileName(name) {
  const base = String(name || '').replace(/\.(png|jpe?g|webp)$/i, '').toLowerCase().replace(/ß/g, 'ss')
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60)
  return base ? `${base}.jpg` : null
}

export const randomSeed = () => 1 + Math.floor(Math.random() * 999_999_999)

/** Adresse und Kopfzeilen für einen Auftrag. */
export function buildImageRequest({ kind = 'portrait', description, style, seed, key } = {}) {
  const k = IMAGE_KINDS[kind] || IMAGE_KINDS.portrait
  const prompt = buildPrompt(kind, description, style)
  const q = new URLSearchParams({ width: String(k.width), height: String(k.height), seed: String(seed ?? randomSeed()), safe: 'true' })
  const sk = clean(key)
  if (sk) {
    q.set('model', KEY_MODEL)
    return { url: `${KEY_ENDPOINT}${encodeURIComponent(prompt)}?${q}`, headers: { Authorization: `Bearer ${sk}` }, keyed: true, prompt }
  }
  return { url: `${FREE_ENDPOINT}${encodeURIComponent(prompt)}?${q}`, headers: {}, keyed: false, prompt }
}

export class ImageGenError extends Error {
  constructor(message, code) { super(message); this.code = code }
}

// Letzter Auftrag je Art (ohne/mit Schlüssel), damit wir den Abstand einhalten.
const last = { free: 0, keyed: 0 }
const gapOf = (keyed) => (keyed ? KEY_GAP_MS : FREE_GAP_MS)

/** Wie lange (ms), bis der nächste Auftrag losgehen darf. */
export function waitBeforeNext(keyed = false, now = Date.now()) {
  return Math.max(0, last[keyed ? 'keyed' : 'free'] + gapOf(keyed) - now)
}
/** Für Tests und nach einem Neustart: Stand des Abstands setzen. */
export function noteImageRequest(keyed, at = Date.now()) { last[keyed ? 'keyed' : 'free'] = at }

const sleepDefault = (ms, signal) => new Promise((resolve, reject) => {
  const t = setTimeout(resolve, ms)
  signal?.addEventListener?.('abort', () => { clearTimeout(t); reject(new ImageGenError('Abgebrochen.', 'ABORT')) }, { once: true })
})

/**
 * Ein Bild erzeugen. Hält den Abstand des Dienstes ein und wartet bei
 * „zu viele Anfragen" so lange, wie der Dienst verlangt (höchstens 2 min).
 * @returns {Promise<{ bytes: Uint8Array, mime: string, keyed: boolean, prompt: string, seed: number }>}
 */
export async function generateImage(opts = {}, { fetchImpl = globalThis.fetch, signal, sleep = sleepDefault, onWait } = {}) {
  const seed = opts.seed ?? randomSeed()
  const req = buildImageRequest({ ...opts, seed })
  for (let attempt = 0; attempt < 4; attempt++) {
    const wait = waitBeforeNext(req.keyed)
    if (wait > 0) { onWait?.(wait); await sleep(wait, signal) }
    noteImageRequest(req.keyed)
    let res
    try {
      res = await fetchImpl(req.url, { headers: req.headers, signal })
    } catch (e) {
      if (signal?.aborted) throw new ImageGenError('Abgebrochen.', 'ABORT')
      if (attempt < 2) { await sleep(5_000, signal); continue }
      throw new ImageGenError(`Bilddienst nicht erreichbar (${e?.message || e}).`, 'NETWORK')
    }
    if (res.status === 401 || res.status === 403) {
      throw new ImageGenError(req.keyed ? 'Der Bilddienst-Schlüssel wurde abgelehnt. Bitte in den Einstellungen prüfen.' : 'Der Bilddienst verlangt gerade einen Schlüssel.', 'KEY')
    }
    if (res.status === 402 || res.status === 429 || res.status >= 500) {
      const ra = Number(res.headers?.get?.('retry-after'))
      const ms = Math.min(MAX_WAIT_MS, Number.isFinite(ra) && ra > 0 ? ra * 1000 : gapOf(req.keyed))
      if (attempt < 3) {
        if (res.status === 402 && req.keyed && !(ra > 0)) {
          throw new ImageGenError('Das Guthaben des Bilddienst-Kontos ist aufgebraucht.', 'CREDIT')
        }
        onWait?.(ms)
        await sleep(ms, signal)
        noteImageRequest(req.keyed, Date.now() - gapOf(req.keyed)) // gewartet ist gewartet
        continue
      }
      throw new ImageGenError(`Bilddienst ausgelastet (${res.status}). Später noch einmal versuchen.`, 'BUSY')
    }
    if (!res.ok) throw new ImageGenError(`Bilddienst meldet Fehler ${res.status}.`, 'HTTP')
    const mime = String(res.headers?.get?.('content-type') || '').split(';')[0].trim().toLowerCase()
    if (!/^image\/(jpeg|png|webp)$/.test(mime)) throw new ImageGenError(`Bilddienst lieferte kein Bild (${mime || 'unbekannt'}).`, 'FORMAT')
    const bytes = new Uint8Array(await res.arrayBuffer())
    if (bytes.length < 200) throw new ImageGenError('Bilddienst lieferte ein leeres Bild.', 'FORMAT')
    return { bytes, mime, keyed: req.keyed, prompt: req.prompt, seed }
  }
  throw new ImageGenError('Bilddienst ausgelastet. Später noch einmal versuchen.', 'BUSY')
}

// ── Schlüssel (pro Gerät) ──
const KEY_LS = 'nerdshelf:imageServiceKey'
export function getImageServiceKey() {
  try { return localStorage.getItem(KEY_LS) || '' } catch { return '' }
}
export function setImageServiceKey(v) {
  try {
    const k = clean(v)
    if (k) localStorage.setItem(KEY_LS, k)
    else localStorage.removeItem(KEY_LS)
  } catch { /* privater Modus */ }
}
