// Baut das Claude-Kit und die Claude-Desktop-Erweiterung nach public/claude/:
//
//   public/claude/kit/            Kit-Dateien + index.json (NerdShelf schreibt sie
//                                 beim Start in Dokumente\NerdShelf\Claude\Kit)
//   public/claude/nerdshelf.mcpb  die Erweiterung (Lader + mitgeliefertes Kit)
//   public/claude/erweiterung.json  Version des Laders, für den Hinweis
//                                   „Erweiterung neu installieren"
//
// Quellen: claude-kit/ (Anleitung, Server, Lader, Vorlagen) und docs/
// (Formatbeschreibungen, nsmap.py, Vorlagen). Die Prüfregeln sind die echten
// Import-Funktionen der App (nsMap.js, homebrewFile.js), für Node gebündelt.
//
// Läuft automatisch vor `npm run build` und `npm run dev`.
//   node scripts/build-claude-kit.mjs [zielordner]
import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs'
import { join, resolve, dirname, relative } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createHash } from 'node:crypto'
import { deflateRawSync } from 'node:zlib'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

// [Quelle im Repo, Name im Kit, Beschreibung für die Liste]
const LISTED = [
  ['docs/kartenformat/README.md', 'kartenformat.md', 'Kartenformat .nsmap: alle Felder, Regeln, DM-Marker'],
  ['docs/kartenformat/vorlage.nsmap', 'vorlage.nsmap', 'gültige Beispielkarte mit zwei Ebenen (ohne echte Bilder)'],
  ['docs/homebrew-format/README.md', 'homebrew-format.md', 'Homebrew-Format .nsbrew: alle Arten und Felder'],
  ['docs/homebrew-format/vorlage.nsbrew', 'vorlage.nsbrew', 'gültige Homebrew-Datei mit mindestens einem Eintrag jeder Art'],
  ['claude-kit/abenteuer-bibel-vorlage.md', 'abenteuer-bibel-vorlage.md', 'Aufbau der Abenteuer-Bibel'],
  ['docs/kartenformat/nsmap.py', 'nsmap.py', 'Python für die Code-Umgebung: Karten bauen, prüfen, Vorschau, Umwandeln'],
  ['claude-kit/beispiel_taverne.py', 'beispiel_taverne.py', 'Python für die Code-Umgebung: vollständiges Kartenbeispiel mit Texturen und Stilen'],
  ['claude-kit/stile-vorschau.jpg', 'stile-vorschau.jpg', 'so sehen die Kartenstile aus'],
  ['claude-kit/taverne-vorschau.jpg', 'taverne-vorschau.jpg', 'Beispielkarte im Standard-Stil'],
]
// Gehört zum Kit, steht aber nicht in der Liste für Claude.
const INTERNAL = [
  ['claude-kit/anleitung.md', 'anleitung.md'],
  ['claude-kit/server.mjs', 'server.mjs'],
  ['claude-kit/faehigkeiten.md', 'faehigkeiten.md'],
]
// Für curl in der Code-Umgebung (Pfad im Repo, Tag = App-Version).
const SOURCES = { 'nsmap.py': 'docs/kartenformat/nsmap.py', 'beispiel_taverne.py': 'claude-kit/beispiel_taverne.py' }

const VALIDATE_ENTRY = `
export { parseNsMap, isNsMap } from ${JSON.stringify(pathToFileURL(join(ROOT, 'src/features/dnd/vtt/lib/nsMap.js')).href)}
export { parseHomebrewFile, isHomebrewFile, describeCounts, addAdventure } from ${JSON.stringify(pathToFileURL(join(ROOT, 'src/features/dnd/homebrew/lib/homebrewFile.js')).href)}
`

// ── Zip (nur das Nötigste: Deflate, UTF-8-Namen, feste Zeitstempel) ──
const CRC_TABLE = new Uint32Array(256).map((_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
export function zip(entries) {
  const locals = []
  const centrals = []
  let offset = 0
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8')
    const comp = deflateRawSync(data, { level: 9 })
    const crc = crc32(data)
    const head = Buffer.alloc(30)
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x0800, 6)
    head.writeUInt16LE(8, 8); head.writeUInt16LE(0, 10); head.writeUInt16LE(0x21, 12)
    head.writeUInt32LE(crc, 14); head.writeUInt32LE(comp.length, 18); head.writeUInt32LE(data.length, 22)
    head.writeUInt16LE(nameBuf.length, 26); head.writeUInt16LE(0, 28)
    locals.push(head, nameBuf, comp)
    const cen = Buffer.alloc(46)
    cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(0x0800, 8)
    cen.writeUInt16LE(8, 10); cen.writeUInt16LE(0, 12); cen.writeUInt16LE(0x21, 14)
    cen.writeUInt32LE(crc, 16); cen.writeUInt32LE(comp.length, 20); cen.writeUInt32LE(data.length, 24)
    cen.writeUInt16LE(nameBuf.length, 28); cen.writeUInt32LE(offset, 42)
    centrals.push(cen, nameBuf)
    offset += head.length + nameBuf.length + comp.length
  }
  const cd = Buffer.concat(centrals)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, cd, end])
}

async function bundleValidator() {
  const { build } = await import('rolldown')
  const res = await build({
    input: 'claude-validate',
    platform: 'node',
    write: false,
    logLevel: 'silent',
    plugins: [{
      name: 'entry',
      resolveId: (id) => (id === 'claude-validate' ? id : null),
      load: (id) => (id === 'claude-validate' ? VALIDATE_ENTRY : null),
    }],
    output: { format: 'esm', minify: true },
  })
  const chunk = res.output.find((o) => o.type === 'chunk')
  return `// Prüfregeln von NerdShelf (aus src/, automatisch gebündelt).\n${chunk.code}`
}

/**
 * Kit und Erweiterung bauen.
 * @param {string} outDir Zielordner (Standard: public/claude)
 * @returns {{ version: string, files: number, mcpbBytes: number }}
 */
export async function buildClaudeKit(outDir = join(ROOT, 'public', 'claude')) {
  const app = JSON.parse(readFileSync(join(ROOT, 'src-tauri', 'tauri.conf.json'), 'utf8')).version
  const kit = [] // { name, data, beschreibung? }
  for (const [src, name, beschreibung] of LISTED) kit.push({ name, data: readFileSync(join(ROOT, src)), beschreibung })
  for (const [src, name] of INTERNAL) kit.push({ name, data: readFileSync(join(ROOT, src)) })
  kit.push({ name: 'validate.mjs', data: Buffer.from(await bundleValidator(), 'utf8') })

  const hash = createHash('sha256')
  for (const f of kit) hash.update(f.name).update(f.data)
  const version = `${app}-${hash.digest('hex').slice(0, 8)}`
  const index = {
    format: 'nerdshelf-claude-kit',
    version,
    app,
    files: kit.filter((f) => f.beschreibung).map((f) => ({ name: f.name, beschreibung: f.beschreibung, groesse: f.data.length })),
    intern: kit.filter((f) => !f.beschreibung).map((f) => f.name),
    quellen: SOURCES,
  }
  const indexData = Buffer.from(`${JSON.stringify(index, null, 2)}\n`, 'utf8')

  const kitOut = join(outDir, 'kit')
  rmSync(kitOut, { recursive: true, force: true })
  mkdirSync(kitOut, { recursive: true })
  for (const f of kit) writeFileSync(join(kitOut, f.name), f.data)
  writeFileSync(join(kitOut, 'index.json'), indexData)

  const manifest = readFileSync(join(ROOT, 'claude-kit', 'erweiterung', 'manifest.json'))
  const loader = readFileSync(join(ROOT, 'claude-kit', 'erweiterung', 'server', 'index.mjs'))
  const loaderVersion = /LOADER_VERSION = '([^']+)'/.exec(loader.toString('utf8'))?.[1] || '1'
  const mcpb = zip([
    { name: 'manifest.json', data: manifest },
    { name: 'icon.png', data: readFileSync(join(ROOT, 'src-tauri', 'icons', '128x128@2x.png')) },
    { name: 'server/index.mjs', data: loader },
    ...kit.map((f) => ({ name: `server/kit/${f.name}`, data: f.data })),
    { name: 'server/kit/index.json', data: indexData },
  ])
  writeFileSync(join(outDir, 'nerdshelf.mcpb'), mcpb)
  writeFileSync(join(outDir, 'erweiterung.json'), `${JSON.stringify({
    loader: loaderVersion,
    manifest: JSON.parse(manifest.toString('utf8')).version,
    kit: version,
  }, null, 2)}\n`)
  return { version, files: kit.length, mcpbBytes: mcpb.length }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = process.argv[2] ? resolve(process.argv[2]) : undefined
  const t = Date.now()
  buildClaudeKit(out).then((r) => {
    const where = relative(ROOT, out || join(ROOT, 'public', 'claude')) || '.'
    console.log(`[claude-kit] ${r.version}: ${r.files} Dateien, Erweiterung ${(r.mcpbBytes / 1024).toFixed(0)} KB → ${where} (${Date.now() - t} ms)`)
  }, (e) => {
    console.error('[claude-kit] fehlgeschlagen:', e?.stack || e)
    process.exit(1)
  })
}
