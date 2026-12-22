// Homebrew importieren: Format erkennen und in Einträge umwandeln.
//
//   NerdShelf-Homebrew-Datei / 5etools-Homebrew   → homebrewFile.js
//   Foundry VTT (dnd5e) Actor/Item-Exporte         → foundry.js
//   Statblock- oder Item-Text (kopiert)            → statblockText.js
//
// Rein: keine Netzwerk-/Store-Zugriffe.
import { isHomebrewFile, parseHomebrewFile, HomebrewFileError } from '../homebrewFile'
import { validateHomebrew } from '../homebrewValidate'
import { isFoundryExport, convertFoundry } from './foundry'
import { parseStatblockText, looksLikeStatblockText } from './statblockText'

export const FORMAT_LABELS = {
  nerdshelf: 'NerdShelf-Homebrew',
  '5etools': '5etools-Homebrew',
  foundry: 'Foundry VTT',
  text: 'Statblock-Text',
}

// Kompendium-Dateien aus Foundry: eine JSON-Zeile pro Eintrag.
function parseJsonLoose(text) {
  try { return JSON.parse(text) } catch (err) {
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
    if (lines.length > 1 && lines.every((l) => l.startsWith('{'))) {
      try { return lines.map((l) => JSON.parse(l)) } catch { /* unten melden */ }
    }
    throw new HomebrewFileError([`Die Datei ist kein gültiges JSON: ${err.message}`])
  }
}

/**
 * @param input  Text (Datei-Inhalt oder eingefügt) oder bereits geparstes JSON
 * @returns {{ format, label, name, source, entries: [{kind, entry}], warnings: string[] }}
 * @throws HomebrewFileError wenn nichts erkannt wird
 */
export function convertHomebrewInput(input) {
  let data = input
  if (typeof input === 'string') {
    const t = input.trim()
    if (!t) throw new HomebrewFileError(['Nichts zum Importieren.'])
    if (t.startsWith('{') || t.startsWith('[')) data = parseJsonLoose(t)
    else {
      if (!looksLikeStatblockText(t)) {
        throw new HomebrewFileError(['Kein Format erkannt. Erwartet: eine Homebrew-Datei (NerdShelf oder 5etools), einen Foundry-VTT-Export oder einen Statblock als Text (Name, darunter Größe und Typ, dann AC und HP).'])
      }
      const { entries, warnings } = parseStatblockText(t)
      return finish({ format: 'text', name: entries.length === 1 ? entries[0].entry.name : 'Statblock-Text', source: null, entries, warnings })
    }
  }
  if (isHomebrewFile(data)) {
    const p = parseHomebrewFile(data)
    return { format: data.format ? 'nerdshelf' : '5etools', label: FORMAT_LABELS[data.format ? 'nerdshelf' : '5etools'], ...p }
  }
  if (isFoundryExport(data)) {
    const { entries, warnings } = convertFoundry(data)
    if (!entries.length) throw new HomebrewFileError(['Im Foundry-Export ist kein NPC und kein Item.', ...warnings])
    return finish({ format: 'foundry', name: entries.length === 1 ? entries[0].entry.name : 'Foundry-Export', source: null, entries, warnings })
  }
  throw new HomebrewFileError(['Kein bekanntes Format. Erwartet: NerdShelf-/5etools-Homebrew ("monster", "item" …) oder einen Foundry-VTT-Export (Actor oder Item, System dnd5e).'])
}

function finish(res) {
  for (const { kind, entry } of res.entries) {
    for (const v of validateHomebrew(kind, entry)) {
      if (v.level === 'error') res.warnings.push(`„${entry.name}": ${v.msg}`)
    }
  }
  return { ...res, label: FORMAT_LABELS[res.format] }
}

// Deutsche Namen der häufigsten Basis-Waffen und -Rüstungen.
const BASE_DE = {
  langschwert: 'longsword', kurzschwert: 'shortsword', dolch: 'dagger', streitaxt: 'battleaxe', zweihandschwert: 'greatsword',
  'zweihändige axt': 'greataxe', zweihandaxt: 'greataxe', 'kurzbogen': 'shortbow', langbogen: 'longbow', 'leichte armbrust': 'light crossbow',
  'schwere armbrust': 'heavy crossbow', 'handarmbrust': 'hand crossbow', rapier: 'rapier', 'krummsäbel': 'scimitar', kriegshammer: 'warhammer',
  streitkolben: 'mace', speer: 'spear', kampfstab: 'quarterstaff', handaxt: 'handaxe', morgenstern: 'morningstar', hellebarde: 'halberd',
  plattenpanzer: 'plate armor', kettenhemd: 'chain shirt', kettenpanzer: 'chain mail', 'lederrüstung': 'leather armor',
  'beschlagene lederrüstung': 'studded leather armor', brustplatte: 'breastplate', halbplatte: 'half plate armor',
  schuppenpanzer: 'scale mail', schild: 'shield', 'fellrüstung': 'hide armor', ringpanzer: 'ring mail', schienenpanzer: 'splint armor',
}
const BASE_FIELDS = ['type', 'weaponCategory', 'property', 'dmg1', 'dmgType', 'dmg2', 'range', 'ac', 'strength', 'stealth',
  'weapon', 'armor', 'ammoType', 'mastery', 'sword', 'axe', 'bow', 'crossbow', 'spear', 'hammer', 'mace', 'dagger', 'polearm']

/**
 * Magische Waffen und Rüstungen („Weapon (longsword)") übernehmen Schaden,
 * Eigenschaften und AC von der offiziellen Basis — wie offizielle Varianten.
 * @param entries  [{kind, entry}] — entry._base wird entfernt
 * @param baseItems  Liste der Basis-Items (items-base.json → baseitem)
 * @returns string[] Hinweise
 */
export function applyBaseItems(entries, baseItems = []) {
  const hints = []
  const byName = new Map()
  for (const b of baseItems) {
    const k = String(b.name || '').toLowerCase()
    if (!byName.has(k) || b.source === 'PHB' || b.source === 'XPHB') byName.set(k, b)
  }
  const find = (n) => {
    const s = String(n || '').toLowerCase().trim()
    return byName.get(s) || byName.get(BASE_DE[s]) || byName.get(`${s} armor`) || byName.get(BASE_DE[s] && `${BASE_DE[s]} armor`)
  }
  for (const { kind, entry } of entries) {
    if (kind !== 'items' || !entry._base) continue
    const base = find(entry._base)
    if (base) {
      for (const f of BASE_FIELDS) if (base[f] != null && entry[f] == null) entry[f] = base[f]
      if (base.type) entry.type = base.type
      if (entry.weight == null && base.weight != null) entry.weight = base.weight
      entry.baseItem = `${base.name.toLowerCase()}|${String(base.source || 'phb').toLowerCase()}`
    } else hints.push(`„${entry.name}": Basis „${entry._base}" nicht gefunden — Schaden bzw. AC im Item-Editor eintragen.`)
    delete entry._base
  }
  return hints
}
