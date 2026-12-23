// Claude-Kit: Build, MCP-Server (Werkzeuge, Protokoll) und Lader.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync, cpSync, existsSync, readdirSync, copyFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { spawn } from 'node:child_process'
import { inflateRawSync } from 'node:zlib'
import { Buffer } from 'node:buffer'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { buildClaudeKit } from '../../../../scripts/build-claude-kit.mjs'
import { createServer, slug, imageSize } from '../../../../claude-kit/server.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..')
let tmp, out, base, server, nextId = 1

const rpc = async (method, params = {}) => server.handle({ jsonrpc: '2.0', id: nextId++, method, params })
const call = async (name, args) => {
  const r = await rpc('tools/call', { name, arguments: args })
  return { ...r.result, text: (r.result?.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n') }
}

// Minimaler Zip-Leser (zentrales Verzeichnis), nur für den Test.
function unzip(buf) {
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  const count = buf.readUInt16LE(end + 10)
  let p = buf.readUInt32LE(end + 16)
  const files = {}
  for (let i = 0; i < count; i++) {
    const csize = buf.readUInt32LE(p + 20)
    const nlen = buf.readUInt16LE(p + 28)
    const off = buf.readUInt32LE(p + 42)
    const name = buf.toString('utf8', p + 46, p + 46 + nlen)
    const lnlen = buf.readUInt16LE(off + 26)
    const lxlen = buf.readUInt16LE(off + 28)
    files[name] = inflateRawSync(buf.subarray(off + 30 + lnlen + lxlen, off + 30 + lnlen + lxlen + csize))
    p += 46 + nlen
  }
  return files
}

beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), 'ns-claude-'))
  out = join(tmp, 'out')
  base = join(tmp, 'docs', 'NerdShelf', 'Claude')
  await buildClaudeKit(out)
  server = createServer({ base, kitDir: join(out, 'kit') })
}, 30000)
afterAll(() => { if (tmp) rmSync(tmp, { recursive: true, force: true }) })

describe('Kit-Build', () => {
  it('schreibt Kit, Index und Erweiterung', () => {
    const index = JSON.parse(readFileSync(join(out, 'kit', 'index.json'), 'utf8'))
    expect(index.format).toBe('nerdshelf-claude-kit')
    expect(index.version.startsWith(`${index.app}-`)).toBe(true)
    for (const f of [...index.files.map((x) => x.name), ...index.intern]) expect(existsSync(join(out, 'kit', f))).toBe(true)
    expect(index.intern).toEqual(expect.arrayContaining(['server.mjs', 'validate.mjs', 'anleitung.md']))
    const ext = JSON.parse(readFileSync(join(out, 'erweiterung.json'), 'utf8'))
    expect(ext.loader).toBe('1')
    expect(ext.kit).toBe(index.version)
  })

  it('packt eine gültige Erweiterung mit Manifest, Lader und Kit', () => {
    const files = unzip(readFileSync(join(out, 'nerdshelf.mcpb')))
    const manifest = JSON.parse(files['manifest.json'].toString('utf8'))
    expect(manifest.server.entry_point).toBe('server/index.mjs')
    expect(manifest.server.mcp_config.args).toContain('${DOCUMENTS}')
    expect(files['server/index.mjs'].toString('utf8')).toContain('LOADER_VERSION')
    expect(files['server/kit/server.mjs'].equals(readFileSync(join(ROOT, 'claude-kit', 'server.mjs')))).toBe(true)
    expect(files['icon.png'].readUInt32BE(0)).toBe(0x89504e47)
  })
})

describe('MCP-Server', () => {
  it('antwortet auf initialize mit einer bekannten Protokollversion', async () => {
    const r = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } })
    expect(r.result.protocolVersion).toBe('2025-06-18')
    expect(r.result.capabilities).toEqual({ tools: {}, prompts: {} })
    expect(r.result.instructions).toMatch(/nerdshelf_start/)
    const older = await rpc('initialize', { protocolVersion: '1999-01-01' })
    expect(older.result.protocolVersion).toBe('2025-06-18')
    expect(JSON.parse(readFileSync(join(base, 'verbindung.json'), 'utf8')).client).toBeNull()
  })

  it('lehnt server/discover ab, damit neuere Clients auf initialize zurückfallen', async () => {
    const r = await rpc('server/discover')
    expect(r.error.code).toBe(-32601)
  })

  it('ignoriert Benachrichtigungen und listet Werkzeuge und Vorlagen', async () => {
    expect(await server.handle({ jsonrpc: '2.0', method: 'notifications/initialized' })).toBeNull()
    const tools = (await rpc('tools/list')).result.tools
    expect(tools.map((t) => t.name)).toEqual(['nerdshelf_start', 'nerdshelf_datei', 'nerdshelf_pruefen', 'nerdshelf_senden',
      'abenteuer_bibel_lesen', 'abenteuer_bibel_speichern', 'nerdshelf_bild'])
    for (const t of tools) expect(t.inputSchema.type).toBe('object')
    const prompts = (await rpc('prompts/list')).result.prompts
    expect(prompts.length).toBeGreaterThan(3)
    const got = await rpc('prompts/get', { name: 'karte_bauen', arguments: { beschreibung: 'Leuchtturm' } })
    expect(got.result.messages[0].content.text).toMatch(/Leuchtturm/)
  })

  it('liefert Anleitung, Stand und Kit-Dateien', async () => {
    const start = await call('nerdshelf_start', {})
    expect(start.text).toMatch(/WERKZEUGE/)
    expect(start.text).toMatch(/homebrew-format\.md/)
    expect(start.text).toMatch(/raw\.githubusercontent\.com\/AuchGit\/NerdShelf\/v\d/)
    expect((await call('nerdshelf_datei', { name: 'vorlage.nsbrew' })).text).toMatch(/nerdshelf-homebrew/)
    const img = await call('nerdshelf_datei', { name: 'stile-vorschau.jpg' })
    expect(img.content[0]).toMatchObject({ type: 'image', mimeType: 'image/jpeg' })
    expect((await call('nerdshelf_datei', { name: 'server.mjs' })).isError).toBe(true)
  })

  it('prüft wie der Import von NerdShelf', async () => {
    const brew = readFileSync(join(ROOT, 'docs', 'homebrew-format', 'vorlage.nsbrew'), 'utf8')
    const ok = await call('nerdshelf_pruefen', { inhalt: brew })
    expect(ok.isError).toBeFalsy()
    expect(ok.text).toMatch(/^OK\. Homebrew/)
    const bad = await call('nerdshelf_pruefen', { inhalt: '{"format":"nerdshelf-map","grid":{}}' })
    expect(bad.isError).toBe(true)
    expect(bad.text).toMatch(/grid\.cols/)
    expect((await call('nerdshelf_pruefen', { inhalt: 'kein json' })).text).toMatch(/Kein gültiges JSON/)
  })

  it('schickt Dateien in den Eingang und setzt Bilder ein', async () => {
    copyFileSync(join(ROOT, 'claude-kit', 'taverne-vorschau.jpg'), join(base, 'Bilder', 'karte eins.jpg'))
    const map = JSON.parse(readFileSync(join(ROOT, 'docs', 'kartenformat', 'vorlage.nsmap'), 'utf8'))
    map.levels.forEach((l) => { l.image = 'bild:karte eins.jpg' })
    const sent = await call('nerdshelf_senden', { dateiname: 'turm.json', inhalt: JSON.stringify(map) })
    expect(sent.isError).toBeFalsy()
    const file = JSON.parse(readFileSync(join(base, 'Eingang', 'turm.nsmap'), 'utf8'))
    expect(file.levels[0].image).toMatch(/^data:image\/jpeg;base64,\/9j\//)
    // Fehlendes Bild → nichts geschickt.
    map.levels[1].image = 'bild:fehlt.png'
    const missing = await call('nerdshelf_senden', { dateiname: 'kaputt.nsmap', inhalt: JSON.stringify(map) })
    expect(missing.isError).toBe(true)
    expect(existsSync(join(base, 'Eingang', 'kaputt.nsmap'))).toBe(false)
    // Kein Pfad als Dateiname.
    expect((await call('nerdshelf_senden', { dateiname: '../boese.nsbrew', inhalt: '{}' })).isError).toBe(true)
  })

  it('lässt Text, der mit „Bild:" anfängt, in Ruhe', async () => {
    const brew = { format: 'nerdshelf-homebrew', version: 2, _meta: { sources: [{ json: 'TEST' }] },
      handout: [{ name: 'Gemälde', body: 'Bild: ein altes Gemälde über dem Kamin.' }] }
    const r = await call('nerdshelf_pruefen', { inhalt: JSON.stringify(brew) })
    expect(r.isError).toBeFalsy()
  })

  it('speichert Bibeln mit Sicherung der vorigen Fassung', async () => {
    expect((await call('abenteuer_bibel_lesen', { kurzname: 'Folterkeller' })).isError).toBe(true)
    await call('abenteuer_bibel_speichern', { kurzname: 'Der Folterkeller', inhalt: '# Bibel\n\nErste Fassung, lang genug.' })
    await call('abenteuer_bibel_speichern', { kurzname: 'der-folterkeller', inhalt: '# Bibel\n\nZweite Fassung, lang genug.' })
    expect((await call('abenteuer_bibel_lesen', { kurzname: 'DER FOLTERKELLER' })).text).toMatch(/Zweite Fassung/)
    expect(readdirSync(join(base, 'Abenteuer', 'der-folterkeller', 'frueher'))).toHaveLength(1)
    expect((await call('abenteuer_bibel_speichern', { kurzname: 'x', inhalt: 'kurz' })).isError).toBe(true)
    expect((await call('nerdshelf_start', {})).text).toMatch(/der-folterkeller — zuletzt geändert/)
  })

  it('meldet unbekannte Werkzeuge und Methoden als Fehler', async () => {
    expect((await rpc('tools/call', { name: 'gibt_es_nicht', arguments: {} })).error.code).toBe(-32602)
    expect((await rpc('foo/bar')).error.code).toBe(-32601)
    expect((await rpc('ping')).result).toEqual({})
  })
})

describe('Helfer', () => {
  it('slug macht brauchbare Kurznamen', () => {
    expect(slug('Der Folterkeller')).toBe('der-folterkeller')
    expect(slug('Überfall auf Größenwahn!')).toBe('uberfall-auf-grossenwahn')
    expect(slug('')).toBe('')
  })
  it('imageSize liest PNG und JPEG', () => {
    expect(imageSize(readFileSync(join(ROOT, 'src-tauri', 'icons', '128x128.png')))).toEqual({ width: 128, height: 128 })
    expect(imageSize(readFileSync(join(ROOT, 'claude-kit', 'stile-vorschau.jpg')))).toEqual({ width: 1400, height: 783 })
  })
})

describe('Lader', () => {
  // Erweiterung wie installiert: server/index.mjs + server/kit.
  function run(docs, home, messages) {
    return new Promise((resolve, reject) => {
      const p = spawn(process.execPath, [join(tmp, 'ext', 'server', 'index.mjs'), docs], {
        env: { ...process.env, USERPROFILE: home, HOME: home }, stdio: ['pipe', 'pipe', 'pipe'],
      })
      let stdout = ''
      p.stdout.on('data', (d) => { stdout += d })
      p.on('error', reject)
      p.on('close', () => resolve(stdout.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))))
      for (const m of messages) p.stdin.write(`${JSON.stringify(m)}\n`)
      p.stdin.end()
    })
  }
  const startMsg = [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {} } },
    { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'nerdshelf_start', arguments: {} } },
  ]

  beforeAll(() => {
    mkdirSync(join(tmp, 'ext', 'server'), { recursive: true })
    copyFileSync(join(ROOT, 'claude-kit', 'erweiterung', 'server', 'index.mjs'), join(tmp, 'ext', 'server', 'index.mjs'))
    cpSync(join(out, 'kit'), join(tmp, 'ext', 'server', 'kit'), { recursive: true })
  })

  it('nimmt das mitgelieferte Kit, solange NerdShelf keins hingelegt hat', async () => {
    const docs = join(tmp, 'leer-docs')
    const res = await run(docs, join(tmp, 'leer-home'), startMsg)
    expect(res[0].result.serverInfo.name).toBe('nerdshelf')
    expect(res[1].result.content[0].text).toMatch(/WERKZEUGE/)
    expect(existsSync(join(docs, 'NerdShelf', 'Claude', 'verbindung.json'))).toBe(true)
  }, 20000)

  it('nimmt das Kit von NerdShelf (Wegweiser-Datei), wenn es mindestens so neu ist', async () => {
    const home = join(tmp, 'home')
    const shared = join(tmp, 'woanders', 'Claude')
    cpSync(join(out, 'kit'), join(shared, 'Kit'), { recursive: true })
    writeFileSync(join(shared, 'Kit', 'anleitung.md'), 'ANLEITUNG AUS NERDSHELF')
    mkdirSync(join(home, '.nerdshelf'), { recursive: true })
    writeFileSync(join(home, '.nerdshelf', 'claude.json'), JSON.stringify({ ordner: shared }))
    const res = await run(join(tmp, 'falsche-docs'), home, startMsg)
    expect(res[1].result.content[0].text).toMatch(/ANLEITUNG AUS NERDSHELF/)
    // Älteres Kit von NerdShelf → das mitgelieferte gewinnt.
    const idx = JSON.parse(readFileSync(join(shared, 'Kit', 'index.json'), 'utf8'))
    writeFileSync(join(shared, 'Kit', 'index.json'), JSON.stringify({ ...idx, app: '0.0.1' }))
    const res2 = await run(join(tmp, 'falsche-docs'), home, startMsg)
    expect(res2[1].result.content[0].text).not.toMatch(/ANLEITUNG AUS NERDSHELF/)
  }, 20000)
})
