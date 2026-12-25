#!/usr/bin/env node
// scripts/download-rules.cjs
//
// Lädt die Regeltexte für den Reiter „Regeln" im Kompendium des Spieltischs:
// Zustände, Status, Krankheiten, Aktionen und das Regelglossar bzw. die
// optionalen Regeln. Pro Edition entsteht EINE Datei:
//   public/data/5e/rules.json
//   public/data/5.5e/rules.json
//
// Quelle: GitHub-Mirror der 5etools-Daten (wie download-bestiary.cjs).
//
// Usage:
//   node scripts/download-rules.cjs           # beide Editionen
//   node scripts/download-rules.cjs 5e        # nur 5e

const fs = require('fs')
const path = require('path')

const MIRROR_BASE = 'https://raw.githubusercontent.com/5etools-mirror-3/5etools-src/main/data'
const FILES = ['conditionsdiseases.json', 'actions.json', 'variantrules.json']

// Welche Bücher pro Edition. Krankheiten stehen auch in Abenteuern — dort
// nimmt 5e alle Quellen außer den 2024er Büchern.
const NEW_BOOKS = ['XPHB', 'XDMG', 'XMM']
const EDITIONS = {
  '5e': {
    core: ['PHB', 'DMG', 'XGE', 'TCE'],
    disease: (src) => !NEW_BOOKS.includes(src),
  },
  '5.5e': {
    core: ['XPHB', 'XDMG'],
    disease: (src) => NEW_BOOKS.includes(src),
  },
}

async function download(file) {
  const url = `${MIRROR_BASE}/${file}`
  const res = await fetch(url, { headers: { 'User-Agent': 'NerdShelf-rules-downloader/1.0' } })
  if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`)
  return res.json()
}

// Nur, was der Spieltisch anzeigt — Fluff-Verweise, Bild-Hinweise und
// Reprint-Zeiger fallen weg.
const KEEP = ['name', 'source', 'page', 'entries', 'ruleType', 'time', 'fromVariant', 'seeAlsoAction', 'srd', 'srd52', 'basicRules', 'freeRules2024']
function slim(e) {
  const out = {}
  for (const k of KEEP) if (e[k] !== undefined) out[k] = e[k]
  return out
}

async function main() {
  const arg = process.argv[2]
  const editions = arg ? [arg] : Object.keys(EDITIONS)
  const data = {}
  for (const f of FILES) {
    process.stdout.write(`fetch ${f} … `)
    data[f] = await download(f)
    console.log('ok')
  }
  const cd = data['conditionsdiseases.json']
  const actions = data['actions.json'].action || []
  const rules = data['variantrules.json'].variantrule || []
  for (const ed of editions) {
    const cfg = EDITIONS[ed]
    if (!cfg) { console.warn(`unknown edition: ${ed}`); continue }
    const core = (e) => cfg.core.includes(e.source)
    const byName = (a, b) => String(a.name).localeCompare(String(b.name))
    const payload = {
      _meta: {
        generatedBy: 'download-rules.cjs',
        generatedAt: new Date().toISOString(),
        sourceList: cfg.core,
      },
      condition: (cd.condition || []).filter(core).map(slim).sort(byName),
      status: (cd.status || []).filter(core).map(slim).sort(byName),
      disease: (cd.disease || []).filter((e) => cfg.disease(e.source)).map(slim).sort(byName),
      action: actions.filter(core).map(slim).sort(byName),
      variantrule: rules.filter(core).map(slim).sort(byName),
    }
    const outDir = path.join('public', 'data', ed)
    fs.mkdirSync(outDir, { recursive: true })
    const outFile = path.join(outDir, 'rules.json')
    fs.writeFileSync(outFile, JSON.stringify(payload), 'utf-8')
    const counts = ['condition', 'status', 'disease', 'action', 'variantrule'].map((k) => `${k} ${payload[k].length}`).join(', ')
    console.log(`${ed}: ${counts} → ${outFile} (${(fs.statSync(outFile).size / 1024).toFixed(0)} KB)`)
  }
}

main().catch((e) => {
  console.error('FATAL:', e)
  process.exit(1)
})
