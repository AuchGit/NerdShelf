import { describe, it, expect } from 'vitest'
import { Buffer } from 'node:buffer'
import { dataUrlToBlob, isSvgBlob, prepareSvg, rasterIfSvg } from '../svgImage'

const SVG = '<svg viewBox="0 0 200 100"><rect width="100%" height="50%" fill="#a33"/></svg>'

describe('dataUrlToBlob', () => {
  it('liest Base64 und Klartext, auch mit Parametern', async () => {
    const b64 = dataUrlToBlob(`data:image/svg+xml;base64,${Buffer.from(SVG).toString('base64')}`)
    expect(b64.type).toBe('image/svg+xml')
    expect(await b64.text()).toBe(SVG)
    // Klartext mit "%" und "#" — nicht URL-kodiert.
    expect(await dataUrlToBlob(`data:image/svg+xml;utf8,${SVG}`).text()).toBe(SVG)
    // URL-kodiert und mit charset.
    const enc = dataUrlToBlob(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(SVG)}`)
    expect(await enc.text()).toBe(SVG)
    const png = dataUrlToBlob('data:image/png;charset=binary;base64,AAEC')
    expect(png.type).toBe('image/png')
    expect([...new Uint8Array(await png.arrayBuffer())]).toEqual([0, 1, 2])
    expect(() => dataUrlToBlob('https://x/y.png')).toThrow()
  })

  it('erkennt SVG und lässt andere Bilder unverändert', async () => {
    const svg = dataUrlToBlob(`data:image/svg+xml;utf8,${SVG}`)
    const jpg = dataUrlToBlob('data:image/jpeg;base64,/9j/')
    expect(isSvgBlob(svg)).toBe(true)
    expect(isSvgBlob(jpg)).toBe(false)
    expect(await rasterIfSvg(jpg)).toBe(jpg)
  })
})

describe('prepareSvg', () => {
  it('setzt Zielgröße nach viewBox und ergänzt den Namensraum', () => {
    const r = prepareSvg(SVG, 1024)
    expect(r).toMatchObject({ width: 1024, height: 512 })
    expect(r.svg).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="1024" height="512" viewBox="0 0 200 100">/)
    // Kind-Attribute (width="100%") bleiben.
    expect(r.svg).toContain('<rect width="100%" height="50%"')
  })

  it('nimmt width/height ohne viewBox und ersetzt sie', () => {
    const r = prepareSvg('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="64px" height="32" stroke-width="2"><use xlink:href="#a"/></svg>', 512)
    expect(r).toMatchObject({ width: 512, height: 256 })
    expect(r.svg).toContain('<svg viewBox="0 0 64 32" width="512" height="256" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" stroke-width="2">')
    expect(r.svg.startsWith('<?xml version="1.0"?>')).toBe(true)
  })

  it('ergänzt xlink und wirft ohne <svg>', () => {
    expect(prepareSvg("<svg viewBox='0 0 10 10'><use xlink:href='#a'/></svg>", 100).svg).toContain('xmlns:xlink="http://www.w3.org/1999/xlink"')
    expect(() => prepareSvg('<div></div>')).toThrow()
  })
})
