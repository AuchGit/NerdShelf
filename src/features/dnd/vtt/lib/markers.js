// DM-Marker: eine „Sammlung" an einem Ort der Karte — alles, was der DM dort
// nicht vergessen will. Rein (keine Store-/Pixi-Abhängigkeit): Typen,
// Normalisierung, die Spieler-Stecknadel und kleine Auswertungen.
//
// Marker (nur beim DM, siehe state/store.js → sendOp):
//   { id, mapId, level, x, y,          // Kartenpixel (Mittelpunkt), Ebene
//     title, icon, color,
//     done,                             // abgehakt → auf der Karte gedimmt
//     remindFt,                         // > 0: Hinweis, sobald ein Spieler-Token so nah ist
//     pin: null | { title, text },      // für Spieler sichtbar (Schild/Hinweis)
//     entries: [Eintrag…], createdAt, updatedAt }
//
// Einträge (entries[i].type):
//   note      Stichpunkt zum Abhaken          { text, done }
//   text      Beschreibung / Vorlesetext      { title, text }
//   roll      Probe oder Würfel               { label, mode:'check'|'save'|'dice', ability, skill, dc, formula }
//   handout   Brief/Bild, geheim bis gezeigt  { title, body, imageUrl, imagePath, language, journalId }
//   journal   Verweis auf einen Journal-Eintrag { journalId }
//   item      Gegenstand (5etools-Form)        { item, note }
//   creature  NPC / Monster (5etools-Statblock) { statblock, count, note }

export const MARKER_ICONS = {
  event:    { label: 'Ereignis',  src: '/Assets/vtt/markers/event.svg' },
  note:     { label: 'Notiz',     src: '/Assets/vtt/markers/note.svg' },
  letter:   { label: 'Brief',     src: '/Assets/vtt/markers/letter.svg' },
  treasure: { label: 'Schatz',    src: '/Assets/vtt/markers/treasure.svg' },
  trap:     { label: 'Falle',     src: '/Assets/vtt/markers/trap.svg' },
  npc:      { label: 'NPC',       src: '/Assets/vtt/markers/npc.svg' },
  combat:   { label: 'Kampf',     src: '/Assets/vtt/markers/combat.svg' },
  secret:   { label: 'Geheimnis', src: '/Assets/vtt/markers/secret.svg' },
  puzzle:   { label: 'Rätsel',    src: '/Assets/vtt/markers/puzzle.svg' },
};
export const DEFAULT_MARKER_ICON = 'event';

export const MARKER_COLORS = ['#e0af68', '#f7768e', '#7aa2f7', '#9ece6a', '#bb9af7', '#7dcfff', '#ff9e64', '#c0caf5'];
export const DEFAULT_MARKER_COLOR = MARKER_COLORS[0];
// Erinnerung: ab dieser Nähe eines Spieler-Tokens meldet sich der Marker.
export const DEFAULT_REMIND_FT = 10;

export const ENTRY_TYPES = {
  note:     { label: 'Stichpunkt' },
  text:     { label: 'Beschreibung' },
  roll:     { label: 'Wurf' },
  handout:  { label: 'Brief / Bild' },
  journal:  { label: 'Journal-Eintrag' },
  item:     { label: 'Item' },
  creature: { label: 'NPC / Monster' },
};

export const ABILITIES = ['str', 'dex', 'con', 'int', 'wis', 'cha'];
// Fertigkeit → Attribut (Schlüssel wie im Regelwerk des Charakter-Builders).
export const SKILLS = {
  acrobatics: { label: 'Acrobatics', ability: 'dex' },
  animalHandling: { label: 'Animal Handling', ability: 'wis' },
  arcana: { label: 'Arcana', ability: 'int' },
  athletics: { label: 'Athletics', ability: 'str' },
  deception: { label: 'Deception', ability: 'cha' },
  history: { label: 'History', ability: 'int' },
  insight: { label: 'Insight', ability: 'wis' },
  intimidation: { label: 'Intimidation', ability: 'cha' },
  investigation: { label: 'Investigation', ability: 'int' },
  medicine: { label: 'Medicine', ability: 'wis' },
  nature: { label: 'Nature', ability: 'int' },
  perception: { label: 'Perception', ability: 'wis' },
  performance: { label: 'Performance', ability: 'cha' },
  persuasion: { label: 'Persuasion', ability: 'cha' },
  religion: { label: 'Religion', ability: 'int' },
  sleightOfHand: { label: 'Sleight of Hand', ability: 'dex' },
  stealth: { label: 'Stealth', ability: 'dex' },
  survival: { label: 'Survival', ability: 'wis' },
};

const uid = (p = '') => p + Math.random().toString(36).slice(2, 10);
export const newEntryId = () => uid('me_');

const str = (v) => (typeof v === 'string' ? v : v == null ? '' : String(v));
const num = (v, d = null) => { const n = Number(v); return Number.isFinite(n) ? n : d; };

/** Fertigkeit aus Schlüssel ODER Anzeigename („Perception", „sleight of hand"). */
export function skillKey(v) {
  if (!v) return null;
  const s = String(v).trim();
  if (SKILLS[s]) return s;
  const low = s.toLowerCase().replace(/[^a-z]/g, '');
  return Object.keys(SKILLS).find((k) => k.toLowerCase() === low || SKILLS[k].label.toLowerCase().replace(/[^a-z]/g, '') === low) || null;
}

/** Einen Eintrag in Form bringen (unbekannte Typen → Stichpunkt). */
export function normalizeEntry(e) {
  const base = { id: str(e?.id) || newEntryId() };
  const type = ENTRY_TYPES[e?.type] ? e.type : 'note';
  switch (type) {
    case 'note': return { ...base, type, text: str(e?.text), done: !!e?.done };
    case 'text': return { ...base, type, title: str(e?.title), text: str(e?.text) };
    case 'roll': {
      const skill = skillKey(e?.skill);
      const ability = ABILITIES.includes(e?.ability) ? e.ability : (skill ? SKILLS[skill].ability : 'wis');
      const mode = ['check', 'save', 'dice'].includes(e?.mode) ? e.mode : (e?.formula && !skill ? 'dice' : 'check');
      return { ...base, type, label: str(e?.label), mode, ability, skill: mode === 'check' ? skill : null, dc: num(e?.dc), formula: str(e?.formula) };
    }
    case 'handout': return {
      ...base, type, title: str(e?.title), body: str(e?.body),
      imageUrl: e?.imageUrl || null, imagePath: e?.imagePath || null,
      imageUrlFull: e?.imageUrlFull || null, imageFullName: e?.imageFullName || null,
      language: e?.language || null, journalId: e?.journalId || null,
    };
    case 'journal': return { ...base, type, journalId: e?.journalId || null };
    case 'item': return { ...base, type, item: e?.item && typeof e.item === 'object' ? e.item : null, note: str(e?.note) };
    case 'creature': return { ...base, type, statblock: e?.statblock && typeof e.statblock === 'object' ? e.statblock : null, count: Math.max(1, num(e?.count, 1)), note: str(e?.note) };
    default: return { ...base, type: 'note', text: '' };
  }
}

/** Neuen Marker (oder gespeicherten) in Form bringen. */
export function normalizeMarker(m) {
  const now = Date.now();
  const pin = m?.pin && typeof m.pin === 'object' ? { title: str(m.pin.title), text: str(m.pin.text) } : null;
  return {
    id: str(m?.id) || uid('mk_'),
    mapId: m?.mapId || null,
    level: m?.level || null,
    x: num(m?.x, 0),
    y: num(m?.y, 0),
    title: str(m?.title),
    icon: MARKER_ICONS[m?.icon] ? m.icon : DEFAULT_MARKER_ICON,
    color: typeof m?.color === 'string' && /^#[0-9a-f]{3,8}$/i.test(m.color) ? m.color : DEFAULT_MARKER_COLOR,
    done: !!m?.done,
    remindFt: Math.max(0, num(m?.remindFt, DEFAULT_REMIND_FT)),
    pin,
    entries: Array.isArray(m?.entries) ? m.entries.map(normalizeEntry) : [],
    createdAt: num(m?.createdAt, now),
    updatedAt: num(m?.updatedAt, now),
  };
}

/** Was Spieler von einem freigegebenen Marker sehen (map.pins). */
export function pinOf(m) {
  if (!m?.pin) return null;
  return {
    id: m.id, level: m.level || null, x: Math.round(m.x), y: Math.round(m.y),
    icon: m.icon, color: m.color,
    title: m.pin.title || '', text: m.pin.text || '',
  };
}

/** Alle Stecknadeln einer Karte aus den Markern (stabil sortiert). */
export function pinsForMap(markers, mapId) {
  return Object.values(markers || {})
    .filter((m) => m.mapId === mapId && m.pin)
    .map(pinOf)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Abhak-Stand: { done, total } über Stichpunkte. */
export function markerProgress(m) {
  const notes = (m?.entries || []).filter((e) => e.type === 'note');
  return { done: notes.filter((e) => e.done).length, total: notes.length };
}

/** Kurzer Titel für Listen, auch ohne vergebenen Namen. */
export function markerLabel(m) {
  if (m?.title) return m.title;
  return MARKER_ICONS[m?.icon]?.label || 'Marker';
}

/** Kurzbeschreibung eines Wurf-Eintrags („Perception DC 15", „2d6"). */
export function rollLabel(e) {
  if (!e) return '';
  if (e.mode === 'dice') return e.label || e.formula || 'Würfel';
  const what = e.mode === 'check' && e.skill ? SKILLS[e.skill]?.label : `${String(e.ability || '').toUpperCase()} ${e.mode === 'save' ? 'Save' : 'Check'}`;
  return `${e.label ? `${e.label}: ` : ''}${what}${e.dc ? ` DC ${e.dc}` : ''}`;
}

/**
 * Item-Karte („Nehmen"): wer bekommt das Item? Entschieden in der Reihenfolge
 * der Anfragen — ein Einzelstück geht an den Ersten, bei mode 'each' jeder
 * Charakter einmal. Bereits Vergebenes bleibt stehen. Nur der DM-Client ruft
 * das auf (components/ItemOfferOverlay.jsx).
 */
export function resolveOfferTakers(offer) {
  const taken = [...(offer?.takenBy || [])];
  const has = (cid) => taken.some((x) => String(x) === String(cid));
  for (const c of offer?.claims || []) {
    if (c?.characterId == null) continue;
    if (offer.to && !offer.to.some((x) => String(x) === String(c.characterId))) continue;
    if (offer.mode === 'each') { if (!has(c.characterId)) taken.push(c.characterId); }
    else if (!taken.length) taken.push(c.characterId);
  }
  return taken;
}
