// Kompendium des Spieltischs (Spielleitung): Facetten, Filter, Gruppen und
// Sortierung für Monster, Items, Spells, Handouts und Regeln. Rein — keine
// Daten laden, kein React. Die angebotenen Werte (Typen, Größen, Umgebungen,
// Item-Arten, Schulen, Klassen, Kategorien …) kommen aus den Einträgen selbst,
// Homebrew eingeschlossen.
import { SCHOOL_NAMES } from '../../character-builder/lib/sheetUtils';
import { languageLabel } from './fantasyLanguage';
import { NONE, adventuresOf, categoryOf } from '../../homebrew/lib/homebrewTags';

export const COMPENDIUM_KINDS = ['monster', 'items', 'spells', 'handouts', 'rules'];

const arr = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]);
const lc = (v) => String(v ?? '').trim().toLowerCase();
const cap = (s) => (s ? String(s).charAt(0).toUpperCase() + String(s).slice(1) : '');

/** Wert der Auswahl „Ohne …" (der leere Wert heißt dort „Alle"). */
export const NONE_VALUE = NONE;

/** Eindeutiger Schlüssel eines Eintrags (für Favoriten, Zuletzt, Auswahl). */
export const entryKey = (e) => `${lc(e?.name)}|${lc(e?._localMeta?.originalSource || e?.source)}`;

// ── Herkunft ─────────────────────────────────────────────────────────────
// official = mitgelieferte Daten, own = eigenes Homebrew, shared = Homebrew
// aus einer Kampagne (Quelle „Homebrew-<Spielername>").
export function originOf(e) {
  const owner = e?._localMeta?.owner || e?._owner || null;
  if (owner) return { kind: 'shared', label: String(e.source || 'Homebrew'), ownerId: owner.id ?? null };
  if (e?._localMeta || e?._isHomebrew) return { kind: 'own', label: 'Eigenes Homebrew' };
  return { kind: 'official', label: String(e?.source || '') };
}
export const isHomebrewEntry = (e) => originOf(e).kind !== 'official';

/**
 * Auswahl für „Herkunft": Gruppen plus jede vorkommende Quelle.
 * @returns {{value:string,label:string,count:number}[]}
 */
export function originOptions(list) {
  const counts = new Map();
  let official = 0; let own = 0; let shared = 0;
  for (const e of list || []) {
    const o = originOf(e);
    if (o.kind === 'official') official++; else if (o.kind === 'own') own++; else shared++;
    const k = `src:${o.label}`;
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  const out = [];
  if (official && (own || shared)) out.push({ value: 'official', label: 'Nur offiziell', count: official });
  if (own + shared) out.push({ value: 'homebrew', label: 'Nur Homebrew', count: own + shared });
  if (shared) out.push({ value: 'campaign', label: 'Homebrew dieser Kampagne', count: null });
  const sources = [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  for (const [value, count] of sources) out.push({ value, label: value.slice(4), count });
  return out;
}

function matchesOrigin(e, origin, ctx) {
  if (!origin) return true;
  const o = originOf(e);
  if (origin === 'official') return o.kind === 'official';
  if (origin === 'homebrew') return o.kind !== 'official';
  if (origin === 'campaign') {
    if (o.kind === 'own') return true;
    return o.kind === 'shared' && !!ctx?.memberIds?.has(o.ownerId);
  }
  if (origin.startsWith('src:')) return o.label === origin.slice(4);
  return true;
}

// ── Monster ──────────────────────────────────────────────────────────────
const SIZE_ORDER = ['T', 'S', 'M', 'L', 'H', 'G'];
export const SIZE_LABEL = { T: 'Tiny', S: 'Small', M: 'Medium', L: 'Large', H: 'Huge', G: 'Gargantuan' };

/** CR als Zahl (1/8 = 0.125); null, wenn keine Angabe. */
export function crValue(m) {
  const raw = m?.cr && typeof m.cr === 'object' ? m.cr.cr : m?.cr;
  if (raw == null || raw === '' || raw === 'Unknown') return null;
  const s = String(raw).trim();
  const frac = /^(\d+)\s*\/\s*(\d+)$/.exec(s);
  if (frac) return Number(frac[1]) / Number(frac[2]);
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}
export function crLabel(v) {
  if (v == null) return '—';
  if (v > 0 && v < 1) {
    const d = Math.round(1 / v);
    if (Math.abs(1 / d - v) < 1e-6) return `1/${d}`;
  }
  return String(v);
}

export function monsterTypes(m) {
  const t = m?.type;
  if (typeof t === 'string') return [lc(t)].filter(Boolean);
  if (t && typeof t === 'object') {
    if (typeof t.type === 'string') return [lc(t.type)].filter(Boolean);
    if (t.type && Array.isArray(t.type.choose)) return t.type.choose.map(lc).filter(Boolean);
  }
  return [];
}
export const monsterSizes = (m) => arr(m?.size).map((s) => String(s).toUpperCase()).filter(Boolean);
export const monsterEnvironments = (m) => arr(m?.environment).map(lc).filter(Boolean);

// ── Items ────────────────────────────────────────────────────────────────
const RARITY_ORDER = ['none', 'common', 'uncommon', 'rare', 'very rare', 'legendary', 'artifact', 'varies', 'unknown (magic)', 'unknown'];
export const rarityOf = (i) => lc(i?.rarity) || 'none';
const rarityLabel = (r) => (r === 'none' ? 'Keine (normal)' : cap(r));
export const isMagicItem = (i) => {
  const r = rarityOf(i);
  return (r !== 'none' && r !== 'unknown') || !!i?.wondrous || !!i?.reqAttune;
};
/** Art eines Items; Namen der Art-Kürzel kommen aus den Basisdaten (itemType). */
export function itemCategory(i, typeNames) {
  const code = String(i?.type || '').split('|')[0];
  if (code) return typeNames?.[code] || code;
  if (i?.wondrous || isMagicItem(i)) return 'Wondrous Item';
  return 'Other';
}

// ── Handouts ─────────────────────────────────────────────────────────────
export const handoutCategory = (h) => String(h?.category || '').trim();

// ── Regeln ───────────────────────────────────────────────────────────────
// Bereiche der Regeldatei (rules.json). `ruleType` der Regeln: C = Grundregel,
// O/VO = optional, V = Variante.
const RULE_SECTIONS = [
  ['condition', 'Zustände'], ['status', 'Status'], ['action', 'Aktionen'],
  ['rule', 'Regeln'], ['optional', 'Optionale Regeln'], ['variant', 'Varianten'], ['disease', 'Krankheiten'],
];
export function ruleSection(r) {
  if (r?._section !== 'variantrule') return r?._section || 'rule';
  const t = String(r.ruleType || 'C').toUpperCase();
  if (t === 'O' || t === 'VO') return 'optional';
  if (t === 'V') return 'variant';
  return 'rule';
}
/** rules.json → eine Liste mit Bereich je Eintrag. */
export function flattenRules(data) {
  const out = [];
  for (const sec of ['condition', 'status', 'action', 'variantrule', 'disease']) {
    for (const r of arr(data?.[sec])) if (r?.name) out.push({ ...r, _section: sec });
  }
  return out;
}

// ── Volltext (Handouts, Regeln) ──────────────────────────────────────────
const textCache = new WeakMap();
function flatText(v, out) {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) for (const x of v) flatText(x, out);
  else if (v && typeof v === 'object') {
    if (typeof v.name === 'string') out.push(v.name);
    flatText(v.entries, out); flatText(v.items, out); flatText(v.rows, out); flatText(v.entry, out);
  }
  return out;
}
function fullText(e) {
  let t = textCache.get(e);
  if (t == null) {
    t = flatText([e?.name, e?.body, e?.notes, e?.category, e?.entries], []).join(' ').toLowerCase();
    textCache.set(e, t);
  }
  return t;
}

// ── Facetten je Art ──────────────────────────────────────────────────────
// select = eine Auswahl, chips = mehrere wählbar, range = von–bis, flag = an/aus.
const SCHOOL_ORDER = Object.keys(SCHOOL_NAMES);
// Ordnen aus dem Homebrew (homebrewTags.js): erscheinen erst, wenn Einträge
// einem Abenteuer bzw. einer Kategorie zugeordnet sind.
const ADVENTURE_FACET = {
  id: 'abenteuer', label: 'Abenteuer', type: 'select',
  values: (e) => { const a = adventuresOf(e); return a.length ? a : ['']; },
  labelOf: (v) => v || 'Ohne Abenteuer', emptyLast: true,
};
const categoryFacet = (kind) => ({
  id: 'kategorie', label: 'Kategorie', type: 'select',
  values: (e) => [categoryOf(kind, e)], labelOf: (v) => v || 'Ohne Kategorie', emptyLast: true,
});
export const FACETS = {
  monster: [
    ADVENTURE_FACET,
    categoryFacet('monster'),
    { id: 'cr', label: 'CR', type: 'range', value: crValue, fmt: crLabel },
    { id: 'type', label: 'Typ', type: 'select', values: monsterTypes, labelOf: cap },
    { id: 'size', label: 'Größe', type: 'chips', values: monsterSizes, order: SIZE_ORDER, labelOf: (v) => SIZE_LABEL[v] || v },
    { id: 'environment', label: 'Umgebung', type: 'select', values: monsterEnvironments, labelOf: cap },
  ],
  items: [
    ADVENTURE_FACET,
    categoryFacet('items'),
    { id: 'category', label: 'Art', type: 'select', values: (i, ctx) => [itemCategory(i, ctx?.typeNames)] },
    { id: 'rarity', label: 'Seltenheit', type: 'select', values: (i) => [rarityOf(i)], order: RARITY_ORDER, labelOf: rarityLabel },
    { id: 'magic', label: 'Magisch', type: 'flag', test: isMagicItem },
    { id: 'attune', label: 'Attunement', type: 'flag', test: (i) => !!i?.reqAttune },
  ],
  spells: [
    ADVENTURE_FACET,
    categoryFacet('spells'),
    { id: 'level', label: 'Grad', type: 'chips', values: (s) => [String(s?.level ?? 0)], numeric: true, labelOf: (v) => (v === '0' ? 'Cantrip' : v) },
    { id: 'school', label: 'Schule', type: 'select', values: (s) => [String(s?.school || '')].filter(Boolean), order: SCHOOL_ORDER, labelOf: (v) => SCHOOL_NAMES[v] || v },
    { id: 'class', label: 'Klasse', type: 'select', values: (s) => arr(s?.classes).map(String) },
    { id: 'concentration', label: 'Konzentration', type: 'flag', test: (s) => !!s?.concentration },
    { id: 'ritual', label: 'Ritual', type: 'flag', test: (s) => !!s?.ritual },
  ],
  handouts: [
    ADVENTURE_FACET,
    { id: 'category', label: 'Kategorie', type: 'select', values: (h) => [handoutCategory(h)], labelOf: (v) => v || 'Ohne Kategorie', emptyLast: true },
    { id: 'language', label: 'Sprache', type: 'select', values: (h) => [h?.language || 'common'], labelOf: (v) => (v === 'common' ? 'Common' : languageLabel(v)) },
    { id: 'unshown', label: 'Noch nicht gezeigt', type: 'flag', test: (h, ctx) => !ctx?.inJournal?.(h) },
  ],
  rules: [],
};

// Gruppierungen: Facetten plus Herkunft und „A–Z" (ohne Gruppen).
const GROUP_EXTRA = {
  monster: [{ id: 'cr', label: 'CR' }],
  rules: [{ id: 'section', label: 'Bereich' }],
};
export function groupOptions(kind) {
  const facets = FACETS[kind].filter((f) => f.type !== 'flag' && f.type !== 'range')
    .map((f) => ({ id: f.id, label: f.label }));
  return [...(GROUP_EXTRA[kind] || []), ...facets, { id: 'origin', label: 'Herkunft' }, { id: 'az', label: 'A–Z (ohne Gruppen)' }];
}
export const DEFAULT_GROUP = { monster: 'cr', items: 'category', spells: 'level', handouts: 'category', rules: 'section' };

export function sortOptions(kind) {
  const out = [{ id: 'name', label: 'Name' }];
  if (kind === 'monster') out.push({ id: 'cr', label: 'CR' });
  if (kind === 'items') out.push({ id: 'rarity', label: 'Seltenheit' });
  if (kind === 'spells') out.push({ id: 'level', label: 'Grad' });
  return out;
}

/** Leerer Filterzustand. */
export const emptyFilters = () => ({ origin: '', facets: {}, favOnly: false });

/** Anzahl aktiver Filter (für die Anzeige am Filter-Knopf). */
export function activeFilterCount(filters) {
  let n = filters?.origin ? 1 : 0;
  if (filters?.favOnly) n++;
  for (const v of Object.values(filters?.facets || {})) {
    if (Array.isArray(v) ? v.length && v.some((x) => x != null && x !== '') : v != null && v !== '' && v !== false) n++;
  }
  return n;
}

/**
 * Werte jeder Facette mit Anzahl, aus der ganzen Liste.
 * @returns {Record<string, {value:string,label:string,count:number}[] | {min:number,max:number,values:number[]}>}
 */
export function facetOptions(kind, list, ctx) {
  const out = {};
  for (const f of FACETS[kind] || []) {
    if (f.type === 'flag') continue;
    if (f.type === 'range') {
      const vals = new Set();
      for (const e of list || []) { const v = f.value(e); if (v != null) vals.add(v); }
      const values = [...vals].sort((a, b) => a - b);
      out[f.id] = { values, min: values[0] ?? null, max: values[values.length - 1] ?? null };
      continue;
    }
    const counts = new Map();
    for (const e of list || []) for (const v of new Set(f.values(e, ctx))) counts.set(v, (counts.get(v) || 0) + 1);
    out[f.id] = [...counts.entries()]
      .map(([value, count]) => ({ value, label: f.labelOf ? f.labelOf(value) : value, count }))
      .sort(orderBy(f));
  }
  return out;
}

function orderBy(f) {
  return (a, b) => {
    if (f.emptyLast && (a.value === '') !== (b.value === '')) return a.value === '' ? 1 : -1;
    if (f.order) {
      const ia = f.order.indexOf(a.value); const ib = f.order.indexOf(b.value);
      if (ia !== ib) return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib);
    }
    if (f.numeric) return Number(a.value) - Number(b.value);
    return String(a.label).localeCompare(String(b.label));
  };
}

/**
 * Suche + Filter anwenden.
 * @param ctx { typeNames, memberIds:Set, inJournal(h), favorites:Set<key> }
 */
export function applyFilters(kind, list, query, filters, ctx) {
  const needle = lc(query);
  const deep = kind === 'handouts' || kind === 'rules';
  const facets = filters?.facets || {};
  const defs = (FACETS[kind] || []).filter((f) => {
    const v = facets[f.id];
    return Array.isArray(v) ? v.some((x) => x != null && x !== '') : v != null && v !== '' && v !== false;
  });
  return (list || []).filter((e) => {
    if (needle) {
      const hit = lc(e?.name).includes(needle) || (deep && fullText(e).includes(needle));
      if (!hit) return false;
    }
    if (filters?.favOnly && !ctx?.favorites?.has(entryKey(e))) return false;
    if (!matchesOrigin(e, filters?.origin, ctx)) return false;
    for (const f of defs) {
      const want = facets[f.id];
      if (f.type === 'flag') { if (!f.test(e, ctx)) return false; continue; }
      if (f.type === 'range') {
        const v = f.value(e);
        const [lo, hi] = want;
        if (v == null) return false;
        if (lo != null && lo !== '' && v < Number(lo)) return false;
        if (hi != null && hi !== '' && v > Number(hi)) return false;
        continue;
      }
      const have = f.values(e, ctx);
      if (f.type === 'chips') { if (!want.some((w) => have.includes(w))) return false; continue; }
      if (!have.includes(want === NONE_VALUE ? '' : want)) return false;
    }
    return true;
  });
}

const byName = (a, b) => String(a?.name || '').localeCompare(String(b?.name || ''));
function sorter(kind, sortId) {
  if (sortId === 'cr' && kind === 'monster') return (a, b) => (crValue(a) ?? -1) - (crValue(b) ?? -1) || byName(a, b);
  if (sortId === 'level' && kind === 'spells') return (a, b) => (a.level ?? 0) - (b.level ?? 0) || byName(a, b);
  if (sortId === 'rarity' && kind === 'items') {
    const ix = (i) => { const k = RARITY_ORDER.indexOf(rarityOf(i)); return k < 0 ? 999 : k; };
    return (a, b) => ix(a) - ix(b) || byName(a, b);
  }
  return byName;
}

/**
 * Einträge in Gruppen ordnen. Ein Eintrag kann in mehreren Gruppen stehen
 * (Spell mit mehreren Klassen, Monster mit Typ-Auswahl).
 * @returns {{key:string,label:string,items:any[]}[]}
 */
export function groupEntries(kind, list, groupId, sortId, ctx) {
  const sort = sorter(kind, sortId);
  const sorted = [...(list || [])].sort(sort);
  if (!groupId || groupId === 'az') return [{ key: 'all', label: 'Alle', items: sorted }];
  let keysOf; let labelOf = (k) => k; let order = null; let numeric = false; let emptyLast = false;
  if (groupId === 'origin') {
    keysOf = (e) => [originOf(e).label || 'Ohne Quelle'];
  } else if (groupId === 'section' && kind === 'rules') {
    keysOf = (e) => [ruleSection(e)];
    labelOf = (k) => RULE_SECTIONS.find(([id]) => id === k)?.[1] || k;
    order = RULE_SECTIONS.map(([id]) => id);
  } else if (groupId === 'cr' && kind === 'monster') {
    keysOf = (e) => { const v = crValue(e); return [v == null ? '' : String(v)]; };
    labelOf = (k) => (k === '' ? 'Ohne CR' : `CR ${crLabel(Number(k))}`);
    numeric = true; emptyLast = true;
  } else {
    const f = (FACETS[kind] || []).find((x) => x.id === groupId);
    if (!f || !f.values) return [{ key: 'all', label: 'Alle', items: sorted }];
    keysOf = (e) => { const v = [...new Set(f.values(e, ctx))]; return v.length ? v : ['']; };
    labelOf = (k) => (k === '' && !f.labelOf ? 'Ohne Angabe' : f.labelOf ? f.labelOf(k) : k);
    order = f.order || null; numeric = !!f.numeric; emptyLast = true;
  }
  const groups = new Map();
  for (const e of sorted) {
    for (const k of keysOf(e)) {
      let g = groups.get(k);
      if (!g) { g = { key: k, label: labelOf(k), items: [] }; groups.set(k, g); }
      g.items.push(e);
    }
  }
  return [...groups.values()].sort((a, b) => {
    if (emptyLast && (a.key === '') !== (b.key === '')) return a.key === '' ? 1 : -1;
    if (order) {
      const ia = order.indexOf(a.key); const ib = order.indexOf(b.key);
      if (ia !== ib) return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib);
    }
    if (numeric) return Number(a.key) - Number(b.key);
    return String(a.label).localeCompare(String(b.label));
  });
}

/** Kurzinfo rechts in der Zeile. */
export function rowMeta(kind, e, ctx) {
  const own = categoryOf(kind, e) || null;
  if (kind === 'monster') {
    const v = crValue(e);
    const t = monsterTypes(e)[0];
    return [v != null ? `CR ${crLabel(v)}` : null, t ? cap(t) : null, own].filter(Boolean).join(' · ');
  }
  if (kind === 'items') {
    const r = rarityOf(e);
    return [itemCategory(e, ctx?.typeNames), r !== 'none' ? cap(r) : null, own].filter(Boolean).join(' · ');
  }
  if (kind === 'spells') return [e?.level ? `Grad ${e.level}` : 'Cantrip', own].filter(Boolean).join(' · ');
  if (kind === 'handouts') return handoutCategory(e);
  if (kind === 'rules') return RULE_SECTIONS.find(([id]) => id === ruleSection(e))?.[1] || '';
  return '';
}
