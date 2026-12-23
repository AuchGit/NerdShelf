// entryText.js — 5etools-entries[] ⇄ Textfeld (Absatz = Eintrag). Einträge,
// die keine Texte sind (Listen, Tabellen), stehen als JSON im Feld und
// kommen beim Speichern unverändert zurück.

export const entriesToText = (entries) => (Array.isArray(entries) ? entries : [])
  .map(e => (typeof e === 'string' ? e : JSON.stringify(e, null, 2))).join('\n\n')

export const textToEntries = (txt) => String(txt || '').split(/\n\n+/).map(s => s.trim()).filter(Boolean)
  .map(s => {
    if (s.startsWith('{') || s.startsWith('[')) {
      try { return JSON.parse(s) } catch { return s }
    }
    return s
  })
