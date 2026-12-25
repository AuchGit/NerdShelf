// data:-URLs lesen und SVG-Bilder in normale Bilder umwandeln.
//
// Der Spieltisch zeichnet Bilder mit WebGL; SVG-Quellen kommen dort oft schwarz
// an, und Bilder aus dem Netz lädt er ohne Dateityp. Token-, Item- und
// Handout-Bilder als SVG werden deshalb vor dem Hochladen gerastert (WebP, wo
// der Browser es schreiben kann, sonst PNG — beide mit Transparenz).

const SVG_NS = 'http://www.w3.org/2000/svg'
const XLINK_NS = 'http://www.w3.org/1999/xlink'

/**
 * data:-URL → Blob. Versteht Base64 und Klartext ("data:image/svg+xml;utf8,<svg …>"),
 * auch mit Parametern wie ";charset=utf-8". Klartext darf URL-kodiert sein oder nicht.
 */
export function dataUrlToBlob(s) {
  const m = /^data:([^;,]*)((?:;(?!base64[;,])[^;,]*)*)(;base64)?,/i.exec(String(s ?? ''))
  if (!m) throw new Error('kein data:-Bild')
  const type = m[1] || 'image/png'
  const body = s.slice(m[0].length)
  if (!m[3]) {
    let txt = body
    try { txt = decodeURIComponent(body) } catch { /* nicht kodiert: so nehmen */ }
    return new Blob([txt], { type })
  }
  const bin = atob(body.replace(/\s+/g, ''))
  const arr = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i)
  return new Blob([arr], { type })
}

export const isSvgBlob = (blob) => /^image\/svg\+xml/i.test(blob?.type || '')

const num = (v) => {
  const m = /^\s*([0-9.]+)\s*(px)?\s*$/i.exec(String(v ?? ''))
  const n = m ? Number(m[1]) : NaN
  return n > 0 ? n : null
}

/**
 * SVG-Text für das Rastern vorbereiten: fehlende Namensräume ergänzen und die
 * Zielgröße (längste Seite = maxSide, Seitenverhältnis aus viewBox oder
 * width/height) als width/height ans Wurzelelement schreiben, damit der
 * Browser in voller Auflösung zeichnet. Ohne viewBox kommt eine passende dazu.
 */
export function prepareSvg(text, maxSide = 1024) {
  const src = String(text ?? '').replace(/^\uFEFF/, '')
  const open = /<svg\b[^>]*>/i.exec(src)
  if (!open) throw new Error('kein <svg>-Element')
  let tag = open[0]
  const attr = (n) => new RegExp(`\\s${n}\\s*=\\s*(["'])(.*?)\\1`, 'i').exec(tag)?.[2]
  const drop = (n) => { tag = tag.replace(new RegExp(`\\s${n}\\s*=\\s*(["']).*?\\1`, 'i'), '') }
  const vb = String(attr('viewBox') || '').trim().split(/[\s,]+/).map(Number)
  const hasViewBox = vb.length === 4 && vb[2] > 0 && vb[3] > 0
  let w = hasViewBox ? vb[2] : num(attr('width'))
  let h = hasViewBox ? vb[3] : num(attr('height'))
  // Ohne Angaben ist ein SVG 300 × 150 groß.
  if (!w || !h) { w = w || 300; h = h || 150 }
  drop('width')
  drop('height')
  const scale = maxSide / Math.max(w, h)
  const width = Math.max(1, Math.round(w * scale))
  const height = Math.max(1, Math.round(h * scale))
  const add = []
  if (!/\sxmlns\s*=/.test(tag)) add.push(`xmlns="${SVG_NS}"`)
  if (/\bxlink:/.test(src) && !/\sxmlns:xlink\s*=/.test(tag)) add.push(`xmlns:xlink="${XLINK_NS}"`)
  if (!hasViewBox) add.push(`viewBox="0 0 ${w} ${h}"`)
  add.push(`width="${width}"`, `height="${height}"`)
  tag = tag.replace(/^<svg\b/i, `<svg ${add.join(' ')}`)
  return { svg: src.slice(0, open.index) + tag + src.slice(open.index + open[0].length), width, height }
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('SVG ließ sich nicht zeichnen'))
    img.src = url
  })
}

const toBlob = (canvas, type, quality) => new Promise((resolve) => canvas.toBlob(resolve, type, quality))

/** SVG-Blob → WebP- oder PNG-Blob, längste Seite maxSide. */
export async function rasterizeSvgBlob(blob, maxSide = 1024) {
  const { svg, width, height } = prepareSvg(await blob.text(), maxSide)
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
  try {
    const img = await loadImage(url)
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(img, 0, 0, width, height)
    let out = await toBlob(canvas, 'image/webp', 0.92)
    if (!out || out.type !== 'image/webp') out = await toBlob(canvas, 'image/png')
    if (!out) throw new Error('SVG ließ sich nicht umwandeln')
    return out
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** Ist es ein SVG, kommt ein gerastertes Bild zurück, sonst der Blob selbst. */
export async function rasterIfSvg(blob, maxSide = 1024) {
  return isSvgBlob(blob) ? rasterizeSvgBlob(blob, maxSide) : blob
}
