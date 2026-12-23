// Lader der NerdShelf-Erweiterung für Claude Desktop.
//
// Die Erweiterung wird einmal installiert und danach nicht mehr angefasst.
// Alles Inhaltliche (Werkzeuge, Anleitung, Formate, Prüfregeln) liegt im
// Kit-Ordner, den NerdShelf bei jedem Start auf den Stand seiner Version
// bringt. Der Lader nimmt von zwei Kits das neuere: das im Arbeitsordner
// (von NerdShelf) oder das mitgelieferte (falls NerdShelf fehlt oder älter ist).
import { existsSync, readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'

const LOADER_VERSION = '1'
const here = dirname(fileURLToPath(import.meta.url))
const log = (m) => process.stderr.write(`[nerdshelf-lader] ${m}\n`)

function baseDir() {
  // 1. Von NerdShelf hinterlegt: der tatsächliche Ordner (auch bei verschobenen Dokumenten).
  try {
    const p = JSON.parse(readFileSync(join(homedir(), '.nerdshelf', 'claude.json'), 'utf8'))
    if (p && typeof p.ordner === 'string' && existsSync(p.ordner)) return p.ordner
  } catch { /* noch nicht da */ }
  // 2. Vom Claude-Programm übergeben: der Dokumente-Ordner.
  const arg = process.argv[2]
  const docs = arg && !arg.includes('${') ? arg : join(homedir(), 'Documents')
  return join(docs, 'NerdShelf', 'Claude')
}

const kitVersion = (dir) => {
  try { return JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8')) } catch { return null }
}
// "1.1.56" → [1, 1, 56]; Vergleich Stelle für Stelle.
const parts = (v) => String(v || '0').split(/[^0-9]+/).filter(Boolean).map(Number)
function newer(a, b) {
  const x = parts(a); const y = parts(b)
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0)
  }
  return false
}

const base = baseDir()
const bundled = join(here, 'kit')
const shared = join(base, 'Kit')
const sv = kitVersion(shared)
const bv = kitVersion(bundled)
// Gleiche Version: das Kit von NerdShelf (es kann nachträglich korrigiert sein).
const order = sv && existsSync(join(shared, 'server.mjs')) && !(bv && newer(bv.app, sv.app))
  ? [shared, bundled] : [bundled, shared]

let started = false
for (const kitDir of order) {
  if (!existsSync(join(kitDir, 'server.mjs'))) continue
  try {
    const mod = await import(pathToFileURL(join(kitDir, 'server.mjs')).href)
    mod.start({ base, kitDir, loaderVersion: LOADER_VERSION })
    started = true
    break
  } catch (e) {
    log(`Kit in ${kitDir} ließ sich nicht starten: ${e?.stack || e}`)
  }
}
if (!started) {
  log('Kein startfähiges Kit gefunden. NerdShelf einmal öffnen oder die Erweiterung neu installieren.')
  process.exit(1)
}
