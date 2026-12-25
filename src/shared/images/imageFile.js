// Erzeugte Bilder einheitlich ablegen: auf die gewünschte Größe zuschneiden
// (füllend, mittig) und als JPEG speichern. Braucht einen Browser (Canvas);
// ohne bleibt das Bild, wie es kam.

/** Bytes → data:-URL. */
export function bytesToDataUrl(bytes, mime = 'image/jpeg') {
  let bin = ''
  const CHUNK = 0x8000
  for (let i = 0; i < bytes.length; i += CHUNK) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK))
  return `data:${mime};base64,${btoa(bin)}`
}

/**
 * Bild auf width × height bringen und als JPEG liefern.
 * @returns {Promise<{ bytes: Uint8Array, mime: string }>}
 */
export async function normalizeImage(bytes, mime, { width, height, quality = 0.88 } = {}) {
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return { bytes, mime }
  let bmp
  try {
    bmp = await createImageBitmap(new Blob([bytes], { type: mime || 'image/jpeg' }))
  } catch {
    throw new Error('Das gelieferte Bild ist nicht lesbar.')
  }
  const w = width || bmp.width
  const h = height || bmp.height
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const s = Math.max(w / bmp.width, h / bmp.height)
  const dw = bmp.width * s
  const dh = bmp.height * s
  canvas.getContext('2d').drawImage(bmp, (w - dw) / 2, (h - dh) / 2, dw, dh)
  bmp.close?.()
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality))
  if (!blob) return { bytes, mime }
  return { bytes: new Uint8Array(await blob.arrayBuffer()), mime: 'image/jpeg' }
}
