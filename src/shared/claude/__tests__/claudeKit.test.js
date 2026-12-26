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
import { createServer, slug, imageSize, imageName, newerVersion, reloadIfNewer } from '../../../../claude-kit/server.mjs'
import { imageFileName } from '../../images/imageGen'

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

  it('nennt im Manifest alle Werkzeuge des Servers', async () => {
    const manifest = JSON.parse(readFileSync(join(ROOT, 'claude-kit', 'erweiterung', 'manifest.json'), 'utf8'))
    const tools = (await rpc('tools/list')).result.tools
    expect(manifest.tools.map((x) => x.name).sort()).toEqual(tools.map((x) => x.name).sort())
  })
})

describe('MCP-Server', () => {
  it('antwortet auf initialize mit einer bekannten Protokollversion', async () => {
    const r = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } })
    expect(r.result.protocolVersion).toBe('2025-06-18')
    expect(r.result.capabilities).toEqual({ tools: { listChanged: true }, prompts: { listChanged: true } })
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
      'nerdshelf_kampagnen', 'nerdshelf_kampagne_anlegen', 'nerdshelf_karte_holen',
      'abenteuer_bibel_lesen', 'abenteuer_bibel_speichern', 'nerdshelf_bild', 'nerdshelf_bilder_erzeugen', 'nerdshelf_bilder_stand', 'nerdshelf_svg_speichern'])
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
    // Karte ohne Kampagne → nur, wenn ausdrücklich gewollt.
    const refused = await call('nerdshelf_senden', { dateiname: 'turm.json', inhalt: JSON.stringify(map) })
    expect(refused.isError).toBe(true)
    expect(refused.text).toMatch(/einmal, in welche Kampagne/)
    expect(existsSync(join(base, 'Eingang', 'turm.nsmap'))).toBe(false)
    const sent = await call('nerdshelf_senden', { dateiname: 'turm.json', inhalt: JSON.stringify(map), ohne_kampagne: true })
    expect(sent.isError).toBeFalsy()
    const file = JSON.parse(readFileSync(join(base, 'Eingang', 'turm.nsmap'), 'utf8'))
    expect(file.levels[0].image).toMatch(/^data:image\/jpeg;base64,\/9j\//)
    // Fehlendes Bild → nichts geschickt.
    map.levels[1].image = 'bild:fehlt.png'
    const missing = await call('nerdshelf_senden', { dateiname: 'kaputt.nsmap', inhalt: JSON.stringify(map), ohne_kampagne: true })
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
    expect((await call('nerdshelf_start', {})).text).toMatch(/der-folterkeller — „Bibel", Kampagne: noch keine .* — zuletzt geändert/)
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
  it('imageName benennt Bilder wie die App', () => {
    for (const n of ['Mara die Hexe', 'schwert.png', 'Krähe & Rabe.JPG', 'Größe', '  ', 'bild:wirt.jpg']) {
      expect(imageName(n)).toBe(imageFileName(n.replace(/^bild:/, '')))
    }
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

describe('Kampagnen über die laufende App', () => {
  // Spielt NerdShelf: Lebenszeichen schreiben und Anfragen beantworten.
  let srv, appBase, timer
  const kit = () => join(out, 'kit')
  const anfragen = () => join(appBase, 'Anfragen')
  const CAMP = {
    id: 'c-1', name: 'Der Folterkeller', edition: '5e', beschreibung: 'Ein dunkler Keller.', beitrittscode: 'K7QM2F',
    spieler: [{ spieler: 'Pascal', charakter: 'Thorin', volk: 'Mountain Dwarf', klassen: 'Fighter 3', stufe: 3, hp: 31, hpAktuell: 20, ac: 18 }],
    karten: [{ id: 'map_1', name: 'Kellergewölbe', felder: '20 × 10', ebenen: [{ id: 'lvl_a', name: 'Keller', stockwerk: -1 }] }],
  }
  let handler = () => ({ ok: false, fehler: 'nicht vorgesehen' })
  const alive = (extra = {}) => writeFileSync(join(appBase, 'nerdshelf.json'), JSON.stringify({ laeuft: true, angemeldet: true, zeit: Date.now(), ...extra }))
  const tool = async (name, args) => {
    const r = await srv.handle({ jsonrpc: '2.0', id: nextId++, method: 'tools/call', params: { name, arguments: args } })
    return { ...r.result, text: (r.result?.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n') }
  }

  beforeAll(() => {
    appBase = join(tmp, 'app', 'Claude')
    srv = createServer({ base: appBase, kitDir: kit(), waitScale: 0.05 })
    mkdirSync(anfragen(), { recursive: true })
    timer = setInterval(() => {
      for (const n of readdirSync(anfragen())) {
        if (!n.endsWith('.json') || n.endsWith('.antwort.json')) continue
        const req = JSON.parse(readFileSync(join(anfragen(), n), 'utf8'))
        rmSync(join(anfragen(), n))
        writeFileSync(join(anfragen(), n.replace(/\.json$/, '.antwort.json')), JSON.stringify(handler(req)))
      }
    }, 20)
  })
  afterAll(() => clearInterval(timer))

  it('meldet, wenn NerdShelf nicht läuft', async () => {
    const r = await tool('nerdshelf_kampagnen', {})
    expect(r.isError).toBe(true)
    expect(r.text).toMatch(/läuft gerade nicht/)
    expect((await tool('nerdshelf_kampagne_anlegen', { name: 'X' })).text).toMatch(/läuft gerade nicht/)
  })

  it('liest Kampagnen frisch aus der App und fällt sonst auf den gespeicherten Stand zurück', async () => {
    alive()
    handler = (req) => (req.art === 'kampagnen' ? { ok: true, stand: new Date().toISOString(), kampagnen: [CAMP] } : { ok: false })
    const r = await tool('nerdshelf_kampagnen', { kampagne: 'folterkeller' })
    expect(r.isError).toBeFalsy()
    expect(r.text).toMatch(/frisch aus NerdShelf/)
    expect(r.text).toMatch(/Pascal spielt Thorin \(Mountain Dwarf\): Fighter 3, Stufe 3, HP 20\/31, AC 18/)
    expect(r.text).toMatch(/Kellergewölbe \(Id map_1\), 20 × 10 Felder, Ebenen: Keller \(-1\)/)
    // App weg → gespeicherter Stand (kampagnen.json schreibt NerdShelf).
    mkdirSync(join(appBase, 'Kampagnen'), { recursive: true })
    writeFileSync(join(appBase, 'Kampagnen', 'kampagnen.json'), JSON.stringify({ stand: new Date().toISOString(), kampagnen: [CAMP] }))
    writeFileSync(join(appBase, 'nerdshelf.json'), JSON.stringify({ zeit: Date.now() - 120000 }))
    const old = await tool('nerdshelf_kampagnen', {})
    expect(old.text).toMatch(/gespeicherter Stand/)
    expect(old.text).toMatch(/Der Folterkeller/)
    expect((await tool('nerdshelf_start', {})).text).toMatch(/Der Folterkeller \(5e\): 1 Spieler, 1 Karte/)
  })

  it('legt Kampagnen über die App an', async () => {
    alive()
    handler = (req) => ({ ok: true, neu: true, kampagne: { id: 'c-2', name: req.name, edition: req.edition, beitrittscode: 'ABC123' } })
    const r = await tool('nerdshelf_kampagne_anlegen', { name: 'Neue Runde', edition: '5.5e' })
    expect(r.text).toMatch(/„Neue Runde" \(5\.5e\) in NerdShelf angelegt\. Beitrittscode für die Spieler: ABC123/)
  })

  it('schickt Dateien mit Ziel und meldet das Ergebnis der App', async () => {
    const map = JSON.parse(readFileSync(join(ROOT, 'docs', 'kartenformat', 'vorlage.nsmap'), 'utf8'))
    copyFileSync(join(ROOT, 'claude-kit', 'taverne-vorschau.jpg'), join(appBase, 'Bilder', 'k.jpg'))
    map.levels.forEach((l) => { l.image = 'bild:k.jpg' })
    // Spieltisch zu → liegt bereit, Ziel steht vorne in der Datei.
    alive({ spieltisch: null })
    handler = (req) => (req.art === 'kampagnen' ? { ok: true, stand: new Date().toISOString(), kampagnen: [CAMP] } : { ok: false })
    const queued = await tool('nerdshelf_senden', { dateiname: 'keller', inhalt: JSON.stringify(map), kampagne: 'Der Folterkeller', karte: 'kellergewölbe' })
    expect(queued.isError).toBeFalsy()
    expect(queued.text).toMatch(/ersetzt die Karte „Kellergewölbe"/)
    expect(queued.text).toMatch(/sobald der Nutzer den Spieltisch dieser Kampagne öffnet/)
    expect(queued.text).not.toMatch(/LAN/)
    const raw = readFileSync(join(appBase, 'Eingang', 'keller.nsmap'), 'utf8')
    expect(raw.startsWith('{"ziel":{"kampagne":"c-1","kampagneName":"Der Folterkeller","karte":"map_1","karteName":"Kellergewölbe"}')).toBe(true)
    // Spieltisch offen → wartet auf das Ergebnis.
    alive({ spieltisch: 'c-1', spieltischBereit: true })
    const done = join(appBase, 'Eingang', 'erledigt')
    setTimeout(() => {
      mkdirSync(done, { recursive: true })
      writeFileSync(join(done, 'keller.nsmap.ergebnis.json'), JSON.stringify({ ok: true, art: 'ersetzt', kampagne: { name: 'Der Folterkeller' }, karte: { name: 'Kellergewölbe' }, zahlen: { levels: 2, walls: 40 }, sicherung: 'Kampagnen/der-folterkeller/frueher/x.nsmap', hinweise: ['Ein Hinweis'] }))
    }, 150)
    const res = await tool('nerdshelf_senden', { dateiname: 'keller.nsmap', inhalt: JSON.stringify(map), kampagne: 'c-1', karte: 'map_1' })
    expect(res.text).toMatch(/Karte „Kellergewölbe" in „Der Folterkeller" ersetzt/)
    expect(res.text).toMatch(/Sicherung/)
    expect(res.text).toMatch(/Ein Hinweis/)
    // Unbekannte Kampagne → nichts geschickt.
    const bad = await tool('nerdshelf_senden', { dateiname: 'x.nsmap', inhalt: JSON.stringify(map), kampagne: 'Gibt es nicht' })
    expect(bad.isError).toBe(true)
    expect(bad.text).toMatch(/Vorhanden: „Der Folterkeller"/)
    expect((await tool('nerdshelf_senden', { dateiname: 'y.nsmap', inhalt: JSON.stringify(map), karte: 'map_1', ohne_kampagne: true })).text).toMatch(/auch "kampagne"/)
  })

  it('spielt Karten bei geschlossenem Spieltisch im Hintergrund ein, außer im LAN-Modus', async () => {
    const map = JSON.parse(readFileSync(join(ROOT, 'docs', 'kartenformat', 'vorlage.nsmap'), 'utf8'))
    map.levels.forEach((l) => { l.image = 'bild:k.jpg' })
    handler = (req) => (req.art === 'kampagnen' ? { ok: true, stand: new Date().toISOString(), kampagnen: [CAMP] } : { ok: false })
    const done = join(appBase, 'Eingang', 'erledigt')
    // Online, Spieltisch zu → wartet auf das Ergebnis der App.
    alive({ spieltisch: null, kartenOhneSpieltisch: true })
    setTimeout(() => {
      mkdirSync(done, { recursive: true })
      writeFileSync(join(done, 'hof.nsmap.ergebnis.json'), JSON.stringify({ ok: true, art: 'neu', kampagne: { name: 'Der Folterkeller' }, karte: { name: 'Hof' }, zahlen: { levels: 2 } }))
    }, 150)
    const bg = await tool('nerdshelf_senden', { dateiname: 'hof', inhalt: JSON.stringify(map), kampagne: 'c-1' })
    expect(bg.isError).toBeFalsy()
    expect(bg.text).toMatch(/„Hof"/)
    expect(bg.text).not.toMatch(/Spieltisch dieser Kampagne öffnet/)
    // Spieltisch einer anderen Kampagne offen → wartet, bis er zu ist.
    alive({ spieltisch: 'c-9', kartenOhneSpieltisch: true })
    expect((await tool('nerdshelf_senden', { dateiname: 'hof2', inhalt: JSON.stringify(map), kampagne: 'c-1' })).text).toMatch(/anderen Kampagne offen/)
    // LAN-Modus → erst beim Öffnen.
    alive({ spieltisch: null, kartenOhneSpieltisch: false })
    expect((await tool('nerdshelf_senden', { dateiname: 'hof3', inhalt: JSON.stringify(map), kampagne: 'c-1' })).text).toMatch(/LAN-Direkt-Modus/)
  })

  it('merkt sich die Kampagne eines Abenteuers und ordnet beim Senden alles zu', async () => {
    alive({ spieltisch: null, kartenOhneSpieltisch: true })
    handler = (req) => (req.art === 'kampagnen' ? { ok: true, stand: new Date().toISOString(), kampagnen: [CAMP] } : { ok: false })
    const bibel = '# Abenteuer-Bibel: Die dreizehnte Glocke\n\nEine Glocke schlägt dreizehn.'
    // Ohne Kampagne → Hinweis, einmal zu fragen; Senden mit abenteuer wird abgelehnt.
    const first = await tool('abenteuer_bibel_speichern', { kurzname: 'dreizehn', inhalt: bibel })
    expect(first.text).toMatch(/noch keine Kampagne fest/)
    expect((await tool('nerdshelf_start', {})).text).toMatch(/dreizehn — „Die dreizehnte Glocke", Kampagne: noch keine/)
    const brew = { format: 'nerdshelf-homebrew', version: 2, _meta: { sources: [{ json: 'DREIZEHN' }] },
      monster: [{ name: 'Glöckner', size: ['M'], type: 'humanoid', ac: [12], hp: { average: 9, formula: '2d8' }, speed: { walk: 30 },
        str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10, cr: '1/2', kategorie: 'Kupferau' }],
      handout: [{ name: 'Brief', body: 'Komm zur Glocke.', category: 'Akt 1' }] }
    const no = await tool('nerdshelf_senden', { dateiname: 'dreizehn-homebrew', inhalt: JSON.stringify(brew), abenteuer: 'dreizehn' })
    expect(no.isError).toBe(true)
    expect(no.text).toMatch(/Für das Abenteuer „Die dreizehnte Glocke" steht noch keine Kampagne fest/)
    expect(existsSync(join(appBase, 'Eingang', 'dreizehn-homebrew.nsbrew'))).toBe(false)
    // Unbekannte Kampagne → nicht zugeordnet.
    expect((await tool('abenteuer_bibel_speichern', { kurzname: 'dreizehn', inhalt: bibel, kampagne: 'Gibt es nicht' })).text).toMatch(/nicht gefunden/)
    // Kampagne einmal angeben → gemerkt.
    const saved = await tool('abenteuer_bibel_speichern', { kurzname: 'dreizehn', inhalt: bibel, name: 'Die 13. Glocke', kampagne: 'Folterkeller' })
    expect(saved.text).toMatch(/gehört zur Kampagne „Der Folterkeller"/)
    const meta = JSON.parse(readFileSync(join(appBase, 'Abenteuer', 'dreizehn', 'abenteuer.json'), 'utf8'))
    expect(meta).toMatchObject({ kurzname: 'dreizehn', name: 'Die 13. Glocke', kampagne: { id: 'c-1', name: 'Der Folterkeller' } })
    // Später ohne kampagne gespeichert → bleibt.
    await tool('abenteuer_bibel_speichern', { kurzname: 'dreizehn', inhalt: `${bibel}\nMehr.` })
    expect(JSON.parse(readFileSync(join(appBase, 'Abenteuer', 'dreizehn', 'abenteuer.json'), 'utf8')).kampagne.id).toBe('c-1')
    // Senden mit abenteuer → Ziel aus dem Abenteuer, Einträge zugeordnet, Kategorien bleiben.
    setTimeout(() => {
      const done = join(appBase, 'Eingang', 'erledigt')
      mkdirSync(done, { recursive: true })
      writeFileSync(join(done, 'dreizehn-homebrew.nsbrew.ergebnis.json'), JSON.stringify({ ok: true, art: 'homebrew', kampagne: { name: 'Der Folterkeller' }, zahlen: { monster: 1, handout: 1 } }))
    }, 150)
    const ok = await tool('nerdshelf_senden', { dateiname: 'dreizehn-homebrew', inhalt: JSON.stringify(brew), abenteuer: 'Dreizehn' })
    expect(ok.isError).toBeFalsy()
    expect(ok.text).toMatch(/dem Abenteuer „Die 13\. Glocke" zugeordnet/)
    const file = JSON.parse(readFileSync(join(appBase, 'Eingang', 'dreizehn-homebrew.nsbrew'), 'utf8'))
    expect(Object.keys(file)[0]).toBe('ziel')
    expect(file.ziel).toEqual({ kampagne: 'c-1', kampagneName: 'Der Folterkeller' })
    expect(file.monster[0]).toMatchObject({ abenteuer: ['Die 13. Glocke'], kategorie: 'Kupferau' })
    expect(file.handout[0]).toMatchObject({ abenteuer: ['Die 13. Glocke'], category: 'Akt 1' })
    // Karten mit abenteuer: auch der homebrew-Block wird zugeordnet.
    const map = JSON.parse(readFileSync(join(ROOT, 'docs', 'kartenformat', 'vorlage.nsmap'), 'utf8'))
    map.levels.forEach((l) => { l.image = 'bild:k.jpg' })
    map.homebrew = { monster: [brew.monster[0]] }
    setTimeout(() => {
      const done = join(appBase, 'Eingang', 'erledigt')
      writeFileSync(join(done, 'dreizehn-hof.nsmap.ergebnis.json'), JSON.stringify({ ok: true, art: 'neu', kampagne: { name: 'Der Folterkeller' }, karte: { name: 'Hof' }, zahlen: {} }))
    }, 150)
    const m = await tool('nerdshelf_senden', { dateiname: 'dreizehn-hof', inhalt: JSON.stringify(map), abenteuer: 'dreizehn' })
    expect(m.isError).toBeFalsy()
    const mf = JSON.parse(readFileSync(join(appBase, 'Eingang', 'dreizehn-hof.nsmap'), 'utf8'))
    expect(mf.ziel.kampagne).toBe('c-1')
    expect(mf.homebrew.monster[0].abenteuer).toEqual(['Die 13. Glocke'])
    // Unbekanntes Abenteuer → nichts geschickt.
    const bad = await tool('nerdshelf_senden', { dateiname: 'x', inhalt: JSON.stringify(brew), abenteuer: 'gibtsnicht' })
    expect(bad.isError).toBe(true)
    expect(bad.text).toMatch(/Vorhanden: dreizehn/)
  })

  it('holt Karten samt Vorschaubild', async () => {
    alive({ spieltisch: 'c-1', spieltischBereit: true })
    const folder = join(appBase, 'Kampagnen', 'der-folterkeller', 'vorschau')
    mkdirSync(folder, { recursive: true })
    copyFileSync(join(ROOT, 'claude-kit', 'taverne-vorschau.jpg'), join(folder, 'kellergewolbe-keller.jpg'))
    handler = (req) => (req.art === 'karte_holen'
      ? { ok: true, kampagne: { id: 'c-1', name: 'Der Folterkeller' }, karte: { id: 'map_1', name: 'Kellergewölbe' }, pfad: 'Kampagnen/der-folterkeller/kellergewolbe.nsmap',
        inhalt: '{"format":"nerdshelf-map"}', bilder: [{ ebene: 'Keller', pfad: 'Kampagnen/der-folterkeller/vorschau/kellergewolbe-keller.jpg', felder: [20, 10] }, { ebene: 'Dach', pfad: 'Kampagnen/../Kit/server.mjs' }] }
      : { ok: false })
    const r = await tool('nerdshelf_karte_holen', { kampagne: 'Der Folterkeller', karte: 'Kellergewölbe' })
    expect(r.isError).toBeFalsy()
    expect(r.text).toMatch(/"format":"nerdshelf-map"/)
    expect(r.content.filter((c) => c.type === 'image')).toHaveLength(1)
    handler = () => ({ ok: false, grund: 'spieltisch', fehler: 'Der Spieltisch ist nicht offen.' })
    expect((await tool('nerdshelf_karte_holen', { kampagne: 'x' })).text).toMatch(/Spieltisch ist nicht offen/)
  })

  it('bestellt Bilder bei der App, wartet kurz und schickt Dateien, bevor alle fertig sind', async () => {
    const bilder = join(appBase, 'Bilder')
    mkdirSync(bilder, { recursive: true })
    const queueFile = join(bilder, '.warteschlange.json')
    // App aus → klare Meldung.
    writeFileSync(join(appBase, 'nerdshelf.json'), JSON.stringify({ zeit: Date.now() - 120000 }))
    const off = await tool('nerdshelf_bilder_erzeugen', { bilder: [{ name: 'x', art: 'portrait', beschreibung: 'a' }] })
    expect(off.isError).toBe(true)
    expect(off.text).toMatch(/läuft gerade nicht/)
    // App an: nimmt an, das erste Bild ist schnell fertig, das zweite dauert.
    alive({ bildSchluessel: false })
    let seenReq = null
    handler = (req) => {
      if (req.art !== 'bilder') return { ok: false }
      seenReq = req
      const names = req.bilder.map((b) => b.name)
      writeFileSync(queueFile, JSON.stringify({ sekundenProBild: 49, bilder: names.map((name) => ({ name, art: 'portrait', status: 'wartet' })) }))
      setTimeout(() => {
        copyFileSync(join(ROOT, 'claude-kit', 'taverne-vorschau.jpg'), join(bilder, names[0]))
        writeFileSync(queueFile, JSON.stringify({ sekundenProBild: 49, bilder: names.slice(1).map((name) => ({ name, art: 'item', status: 'wartet' })) }))
      }, 100)
      return { ok: true, angenommen: names, schluessel: false, sekundenProBild: 49 }
    }
    const r = await tool('nerdshelf_bilder_erzeugen', {
      stil: 'ink and watercolor',
      bilder: [
        { name: 'Mara die Hexe', art: 'portrait', beschreibung: 'old witch with a crooked nose' },
        { name: 'schwert', art: 'item', beschreibung: 'rusty sword' },
        { name: 'kaputt', art: 'karte', beschreibung: 'x' },
      ],
    })
    expect(r.isError).toBeFalsy()
    expect(seenReq.stil).toBe('ink and watercolor')
    expect(seenReq.bilder.map((b) => b.name)).toEqual(['mara-die-hexe.jpg', 'schwert.jpg'])
    expect(r.text).toMatch(/Fertig: bild:mara-die-hexe\.jpg/)
    expect(r.text).toMatch(/In Arbeit: bild:schwert\.jpg — fertig in etwa 50 s/)
    expect(r.text).toMatch(/kaputt\.jpg: art muss/)
    // Schon vorhanden → nicht noch einmal bestellt.
    seenReq = null
    const again = await tool('nerdshelf_bilder_erzeugen', { bilder: [{ name: 'mara-die-hexe', art: 'portrait', beschreibung: 'x' }] })
    expect(seenReq).toBeNull()
    expect(again.text).toMatch(/Gibt es schon/)

    // Senden: das fertige Bild steckt drin, das bestellte bleibt als Verweis (Schreibweise angepasst).
    const brew = {
      format: 'nerdshelf-homebrew', version: 2, _meta: { sources: [{ json: 'TEST' }] },
      monster: [{ name: 'Mara', size: ['M'], type: 'humanoid', ac: [12], hp: { average: 9, formula: '2d8' }, speed: { walk: 30 },
        str: 8, dex: 12, con: 10, int: 14, wis: 16, cha: 12, cr: '1/2', token: 'bild:Mara die Hexe.jpg' }],
      item: [{ name: 'Rostiges Schwert', type: 'M', rarity: 'none', image: 'bild:Schwert.jpg' }],
    }
    const sent = await tool('nerdshelf_senden', { dateiname: 'hexe.nsbrew', inhalt: JSON.stringify(brew) })
    expect(sent.isError).toBeFalsy()
    expect(sent.text).toMatch(/Bilder in Arbeit \(1\): schwert\.jpg/)
    expect(sent.text).toMatch(/erzeugt noch 1 Bild/)
    const file = JSON.parse(readFileSync(join(appBase, 'Eingang', 'hexe.nsbrew'), 'utf8'))
    expect(file.monster[0].token).toMatch(/^data:image\/jpeg;base64,/)
    expect(file.item[0].image).toBe('bild:schwert.jpg')
    // Weder da noch bestellt → nicht geschickt.
    brew.item[0].image = 'bild:gibtsnicht.jpg'
    const bad = await tool('nerdshelf_pruefen', { inhalt: JSON.stringify(brew) })
    expect(bad.isError).toBe(true)
    expect(bad.text).toMatch(/nerdshelf_bilder_erzeugen/)
    // Stand und Überblick.
    const st = await tool('nerdshelf_bilder_stand', {})
    expect(st.text).toMatch(/In Arbeit: 1 — schwert\.jpg/)
    expect(st.text).toMatch(/bild:mara-die-hexe\.jpg/)
    expect((await tool('nerdshelf_start', {})).text).toMatch(/Bilddienst kostenlos ohne Schlüssel[\s\S]*In Arbeit: 1 \(schwert\.jpg\)/)
  })

  it('legt SVG-Ersatzbilder ab und setzt sie für fehlende Bilder ein', async () => {
    const bilder = join(appBase, 'Bilder')
    const shapes = Array.from({ length: 30 }, (_, i) => `<circle cx="${i * 16}" cy="256" r="8" fill="url(#g)"/>`).join('')
    const svg = `<svg viewBox="0 0 512 512"><defs><radialGradient id="g"><stop offset="0" stop-color="#fff"/></radialGradient></defs>${shapes}</svg>`
    // Skripte, Verweise nach außen und fehlende viewBox werden abgelehnt.
    const bad = await tool('nerdshelf_svg_speichern', { name: 'x', svg: '<svg viewBox="0 0 10 10"><script>alert(1)</script><image href="https://e.com/a.png"/></svg>' })
    expect(bad.isError).toBe(true)
    expect(bad.text).toMatch(/<script>/)
    expect(bad.text).toMatch(/Verweise nach außen/)
    expect((await tool('nerdshelf_svg_speichern', { name: 'x', svg: '<svg><rect/></svg>' })).text).toMatch(/viewBox fehlt/)
    expect((await tool('nerdshelf_svg_speichern', { name: 'x', svg: "<svg viewBox='0 0 9 9'><rect fill='url( \"#g\")'/></svg>" })).isError).toBeFalsy()
    expect(existsSync(join(bilder, 'x.svg'))).toBe(true)
    // Gespeichert mit Namensraum; Verweis wie bei bestellten Bildern.
    const ok = await tool('nerdshelf_svg_speichern', { name: 'Grimm der Wirt', svg, art: 'portrait' })
    expect(ok.isError).toBeFalsy()
    expect(ok.text).toMatch(/Gespeichert: bild:grimm-der-wirt\.svg/)
    expect(ok.text).toMatch(/"bild:grimm-der-wirt\.jpg"/)
    expect(ok.text).not.toMatch(/Hinweise/)
    expect(readFileSync(join(bilder, 'grimm-der-wirt.svg'), 'utf8').startsWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">')).toBe(true)
    const thin = await tool('nerdshelf_svg_speichern', { name: 'flach', svg: '<svg viewBox="0 0 300 200"><rect width="10" height="10"/></svg>', art: 'item' })
    expect(thin.text).toMatch(/Nur 1 Formen/)
    expect(thin.text).toMatch(/quadratisch/)
    // schwert.jpg ist noch bestellt: Verweise darauf warten weiter auf das JPG.
    expect((await tool('nerdshelf_svg_speichern', { name: 'schwert', svg })).text).toMatch(/noch bestellt/)

    const brew = {
      format: 'nerdshelf-homebrew', version: 2, _meta: { sources: [{ json: 'TEST' }] },
      monster: [{ name: 'Grimm', size: ['M'], type: 'humanoid', ac: [12], hp: { average: 9, formula: '2d8' }, speed: { walk: 30 },
        str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10, cr: '1/4', token: 'bild:Grimm der Wirt.jpg' }],
      item: [
        { name: 'Flacher Stein', type: 'G', rarity: 'none', image: 'bild:flach.svg' },
        { name: 'Schwert', type: 'M', rarity: 'none', image: 'bild:schwert.jpg' },
      ],
    }
    const sent = await tool('nerdshelf_senden', { dateiname: 'grimm.nsbrew', inhalt: JSON.stringify(brew) })
    expect(sent.isError).toBeFalsy()
    const file = JSON.parse(readFileSync(join(appBase, 'Eingang', 'grimm.nsbrew'), 'utf8'))
    expect(file.monster[0].token).toMatch(/^data:image\/svg\+xml;base64,/)
    expect(Buffer.from(file.monster[0].token.split(',')[1], 'base64').toString('utf8')).toContain('radialGradient')
    expect(file.item[0].image).toMatch(/^data:image\/svg\+xml;base64,/)
    expect(file.item[1].image).toBe('bild:schwert.jpg')
    expect(sent.text).not.toMatch(/Ohne Bild/)

    // Eigene NSCs und Items ohne Bild meldet die Prüfung.
    const noPics = { ...brew, monster: [{ ...brew.monster[0], token: undefined }], item: [{ name: 'Leerer Becher', type: 'G', rarity: 'none' }] }
    const hint = await tool('nerdshelf_pruefen', { inhalt: JSON.stringify(noPics) })
    expect(hint.isError).toBeFalsy()
    expect(hint.text).toMatch(/Ohne Bild \(NSCs\/Monster: Grimm; Items: Leerer Becher\)/)

    // Ansehen: SVG als Text, nicht als Bild.
    const show = await tool('nerdshelf_bild', { name: 'grimm-der-wirt.svg' })
    expect(show.content.some((c) => c.type === 'image')).toBe(false)
    expect(show.text).toMatch(/SVG, 512 × 512/)
    expect((await tool('nerdshelf_start', {})).text).toMatch(/bild:grimm-der-wirt\.svg/)

    // Nicht als Bild einer Kartenebene.
    const map = JSON.parse(readFileSync(join(ROOT, 'docs', 'kartenformat', 'vorlage.nsmap'), 'utf8'))
    map.levels.forEach((l) => { l.image = 'bild:grimm-der-wirt.svg' })
    const mapBad = await tool('nerdshelf_pruefen', { inhalt: JSON.stringify(map) })
    expect(mapBad.isError).toBe(true)
    expect(mapBad.text).toMatch(/nicht als Bild einer Kartenebene/)
    // Und ein fehlendes Kartenbild nimmt kein gleichnamiges SVG.
    map.levels.forEach((l) => { l.image = 'bild:grimm-der-wirt.jpg' })
    expect((await tool('nerdshelf_pruefen', { inhalt: JSON.stringify(map) })).text).toMatch(/gibt es nicht/)
  })
})

describe('Kit nachladen', () => {
  it('vergleicht Versionen Stelle für Stelle', () => {
    expect(newerVersion('1.1.57', '1.1.56')).toBe(true)
    expect(newerVersion('1.1.9', '1.1.10')).toBe(false)
    expect(newerVersion('1.1.56', '1.1.56')).toBe(false)
  })

  it('lädt ein neueres Kit aus dem Arbeitsordner, aber kein älteres', async () => {
    const b = join(tmp, 'nachladen', 'Claude')
    cpSync(join(out, 'kit'), join(b, 'Kit'), { recursive: true })
    const idx = JSON.parse(readFileSync(join(b, 'Kit', 'index.json'), 'utf8'))
    const current = { version: 'alt', app: '0.0.1' }
    const next = await reloadIfNewer({ base: b, current, opts: { client: { name: 'test' } } })
    expect(next).toBeTruthy()
    expect(current.version).toBe(idx.version)
    const tools = (await next.handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' })).result.tools
    expect(tools.map((t) => t.name)).toContain('nerdshelf_kampagnen')
    expect(next.client()).toEqual({ name: 'test' })
    // Gleiche Version → nichts; laufendes Kit neuer → nichts.
    expect(await reloadIfNewer({ base: b, current, opts: {} })).toBeNull()
    expect(await reloadIfNewer({ base: b, current: { version: 'x', app: '99.0.0' }, opts: {} })).toBeNull()
  })
})
