// entryText.js — 5etools-entries[] ⇄ Textfeld (Absatz = Eintrag).
//   • Zeilen mit „- " (oder „• ") werden eine Liste ({type:'list'}) und
//     stehen im Feld wieder als „- "-Zeilen.
//   • Andere Einträge, die keine Texte sind (Tabellen, benannte Blöcke),
//     stehen als JSON im Feld und kommen beim Speichern unverändert zurück.

export const isSimpleList = (e) => !!e && typeof e === 'object' && e.type === 'list'
  && Array.isArray(e.items) && e.items.length > 0 && e.items.every(i => typeof i === 'string')
  && Object.keys(e).every(k => k === 'type' || k === 'items')

export const entriesToText = (entries) => (Array.isArray(entries) ? entries : [])
  .map(e => (typeof e === 'string' ? e
    : isSimpleList(e) ? e.items.map(i => `- ${i}`).join('\n')
      : JSON.stringify(e, null, 2)))
  .join('\n\n')

const LIST_LINE = /^[-•]\s+(.*)$/

function blockToEntries(block) {
  if (block.startsWith('{') || block.startsWith('[')) {
    try { return [JSON.parse(block)] } catch { /* bleibt Text */ }
  }
  const lines = block.split('\n')
  if (!lines.some(l => LIST_LINE.test(l.trim()))) return [block]
  const out = []
  let para = []
  let list = null
  for (const raw of lines) {
    const l = raw.trim()
    const m = l.match(LIST_LINE)
    if (m) {
      if (para.length) { out.push(para.join('\n')); para = [] }
      if (!list) { list = { type: 'list', items: [] }; out.push(list) }
      if (m[1].trim()) list.items.push(m[1].trim())
    } else if (l) {
      list = null
      para.push(l)
    }
  }
  if (para.length) out.push(para.join('\n'))
  return out.filter(e => typeof e === 'string' || e.items.length)
}

export const textToEntries = (txt) => String(txt || '').split(/\n\n+/).map(s => s.trim()).filter(Boolean)
  .flatMap(blockToEntries)
