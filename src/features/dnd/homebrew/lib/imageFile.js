// imageFile.js — Bilddatei als data:-URL, große Bilder verkleinert (WebP).
// Für Token- und Handout-Bilder in den Homebrew-Editoren.

/**
 * @param file  File aus einem <input type="file">
 * @param max   längste Kante in Pixeln
 * @returns data:-URL (unverändert, wenn das Bild klein genug ist)
 */
export function shrinkImage(file, max) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('Datei nicht lesbar'))
    reader.onload = () => {
      const src = String(reader.result)
      const img = new Image()
      img.onerror = () => reject(new Error('kein Bild'))
      img.onload = () => {
        const scale = Math.min(1, max / Math.max(img.width, img.height))
        if (scale === 1 && file.size < 400_000) { resolve(src); return }
        const c = document.createElement('canvas')
        c.width = Math.round(img.width * scale)
        c.height = Math.round(img.height * scale)
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height)
        resolve(c.toDataURL('image/webp', 0.9))
      }
      img.src = src
    }
    reader.readAsDataURL(file)
  })
}
