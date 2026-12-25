// Liste eines Kompendium-Reiters: Suche, Filter, Kategorien zum Aufklappen,
// Sortierung, Favoriten und „Zuletzt benutzt". Ein Klick öffnet die Vorschau
// mit den Aktionen; Monster lassen sich zusätzlich auf die Karte ziehen.
import { useMemo, useState } from 'react';
import { useVtt } from '../../state/useVtt';
import usePersistedState from '../../../../../shared/hooks/usePersistedState';
import {
  FACETS, DEFAULT_GROUP, NONE_VALUE, applyFilters, activeFilterCount, emptyFilters, entryKey, facetOptions,
  groupEntries, groupOptions, originOf, originOptions, rowMeta, sortOptions,
} from '../../lib/compendium';
import { toggleFavorite, useCompendiumFavorites, useCompendiumRecent } from '../../lib/compendiumPrefs';
import { journalEntryFor } from '../../lib/handoutActions';
import { DRAG_MIME, setDragPayload } from '../../lib/dragPayload';
import CompendiumPreview from './CompendiumPreview';

const PAGE = 60;
const SEARCH_HINT = { monster: 'Monster suchen…', items: 'Item suchen…', spells: 'Spell suchen…', handouts: 'Handout suchen (auch im Text)…', rules: 'Regel suchen (auch im Text)…' };

/**
 * @param kind      monster | items | spells | handouts | rules
 * @param list      geladene Einträge (null = lädt noch)
 * @param typeNames Item-Arten (Kürzel → Name)
 * @param renderGive (entry) => Element mit „Geben an …" (Items/Spells)
 * @param footer    Zusatz unter der Liste (Import per 5e.tools-Adresse)
 */
export default function CompendiumBrowser({ kind, list, error, edition, typeNames, renderGive, footer }) {
  const members = useVtt((s) => s.ui.campaignMembers || []);
  const journal = useVtt((s) => s.journal || []);
  const favorites = useCompendiumFavorites(kind);
  const recent = useCompendiumRecent(kind);

  const [q, setQ] = useState('');
  const [filters, setFilters] = usePersistedState(`vtt-compendium-filters-${kind}`, emptyFilters);
  const [group, setGroup] = usePersistedState(`vtt-compendium-group-${kind}`, DEFAULT_GROUP[kind]);
  const [sort, setSort] = usePersistedState(`vtt-compendium-sort-${kind}`, 'name');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [openGroups, setOpenGroups] = useState({});
  const [shown, setShown] = useState({});
  const [selected, setSelected] = useState(null);

  const ctx = useMemo(() => ({
    typeNames,
    favorites,
    memberIds: new Set(members.map((m) => m.userId).filter(Boolean)),
    inJournal: (h) => !!journalEntryFor(journal, h),
  }), [typeNames, favorites, members, journal]);

  const all = useMemo(() => list || [], [list]);
  const byKey = useMemo(() => new Map(all.map((e) => [entryKey(e), e])), [all]);
  const options = useMemo(() => facetOptions(kind, all, ctx), [kind, all, ctx]);
  const origins = useMemo(() => originOptions(all), [all]);
  const results = useMemo(() => applyFilters(kind, all, q, filters, ctx), [kind, all, q, filters, ctx]);
  const groups = useMemo(() => groupEntries(kind, results, group, sort, ctx), [kind, results, group, sort, ctx]);

  const nFilters = activeFilterCount(filters);
  const searching = !!q.trim() || nFilters > 0;
  const autoOpen = groups.length === 1 || (searching && results.length <= 80);
  const isOpen = (k) => openGroups[k] ?? autoOpen;
  const toggleGroup = (k) => setOpenGroups((o) => ({ ...o, [k]: !isOpen(k) }));

  const setFacet = (id, v) => setFilters((f) => ({ ...f, facets: { ...(f.facets || {}), [id]: v } }));
  const clearFilters = () => setFilters(emptyFilters());

  const favEntries = useMemo(() => [...favorites].map((k) => byKey.get(k)).filter(Boolean)
    .sort((a, b) => String(a.name).localeCompare(String(b.name))), [favorites, byKey]);
  const recentEntries = useMemo(() => recent.map((k) => byKey.get(k)).filter(Boolean), [recent, byKey]);

  const row = (e, scope) => {
    const key = entryKey(e);
    const sel = selected === `${scope}|${key}`;
    const fav = favorites.has(key);
    const origin = originOf(e);
    const drag = kind === 'monster' ? {
      draggable: true,
      onDragStart: (ev) => {
        setDragPayload(e);
        ev.dataTransfer.setData(DRAG_MIME, key);
        ev.dataTransfer.setData('text/plain', e.name || '');
        ev.dataTransfer.effectAllowed = 'copy';
      },
      onDragEnd: () => setDragPayload(null),
    } : null;
    return (
      <div key={`${scope}|${key}`}>
        <div style={{ ...S.row, ...(sel ? S.rowOn : null) }} {...drag}
          title={kind === 'monster' ? `${e.name}: klicken für den Statblock, auf die Karte ziehen zum Setzen` : `${e.name}: klicken für die Vorschau`}
          onClick={() => setSelected(sel ? null : `${scope}|${key}`)}>
          <span style={S.name}>{e.name}</span>
          {origin.kind !== 'official' && <span style={S.hb} title={origin.label}>HB</span>}
          <span style={S.meta}>{rowMeta(kind, e, ctx)}</span>
          <button type="button" style={{ ...S.star, ...(fav ? S.starOn : null) }} title={fav ? 'Aus den Favoriten nehmen' : 'Zu den Favoriten'}
            onClick={(ev) => { ev.stopPropagation(); toggleFavorite(kind, key); }}>{fav ? '★' : '☆'}</button>
        </div>
        {sel && <CompendiumPreview kind={kind} entry={e} edition={edition} give={renderGive?.(e)} />}
      </div>
    );
  };

  const section = (key, label, items, scope) => {
    const open = isOpen(key);
    const limit = shown[key] || PAGE;
    return (
      <div key={key}>
        <button type="button" style={S.group} onClick={() => toggleGroup(key)}>
          <span>{open ? '▾' : '▸'} {label}</span><span style={S.count}>{items.length}</span>
        </button>
        {open && (
          <>
            {items.slice(0, limit).map((e) => row(e, scope))}
            {items.length > limit && (
              <button type="button" style={S.more} onClick={() => setShown((s) => ({ ...s, [key]: limit + 100 }))}>
                Mehr anzeigen ({items.length - limit} weitere)
              </button>
            )}
          </>
        )}
      </div>
    );
  };

  return (
    <div style={S.wrap}>
      <div style={S.searchRow}>
        <input value={q} onChange={(e) => setQ(e.target.value)} disabled={!list}
          placeholder={list ? SEARCH_HINT[kind] : 'Lädt…'} style={{ ...S.input, flex: 1 }} />
        {(FACETS[kind].length > 0 || origins.length > 0) && (
          <button type="button" style={{ ...S.filterBtn, ...(nFilters ? S.filterBtnOn : null) }} onClick={() => setFiltersOpen((o) => !o)}
            title="Filter ein- und ausblenden">Filter{nFilters ? ` (${nFilters})` : ''}</button>
        )}
      </div>

      {filtersOpen && (
        <div style={S.filters}>
          {FACETS[kind].map((f) => (
            <FacetControl key={f.id} facet={f} options={options[f.id]} value={filters.facets?.[f.id]} onChange={(v) => setFacet(f.id, v)} />
          ))}
          {origins.length > 0 && (
            <label style={S.field}>
              <span style={S.lbl}>Herkunft</span>
              <select value={filters.origin || ''} onChange={(e) => setFilters((f) => ({ ...f, origin: e.target.value }))} style={S.input}>
                <option value="">Alle</option>
                {origins.map((o) => <option key={o.value} value={o.value}>{o.label}{o.count != null ? ` (${o.count})` : ''}</option>)}
              </select>
            </label>
          )}
          <div style={S.chips}>
            <Chip active={!!filters.favOnly} onClick={() => setFilters((f) => ({ ...f, favOnly: !f.favOnly }))}>Nur Favoriten</Chip>
            {nFilters > 0 && <button type="button" style={S.clear} onClick={clearFilters}>Filter zurücksetzen</button>}
          </div>
        </div>
      )}

      <div style={S.viewRow}>
        <label style={S.inline}>
          <span style={S.lbl}>Gruppen</span>
          <select value={group} onChange={(e) => { setGroup(e.target.value); setOpenGroups({}); }} style={S.small}>
            {groupOptions(kind).map((g) => <option key={g.id} value={g.id}>{g.label}</option>)}
          </select>
        </label>
        {sortOptions(kind).length > 1 && (
          <label style={S.inline}>
            <span style={S.lbl}>Sortierung</span>
            <select value={sort} onChange={(e) => setSort(e.target.value)} style={S.small}>
              {sortOptions(kind).map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </label>
        )}
      </div>

      {error && <div style={S.err}>{error}</div>}
      {list && (
        <div style={S.list}>
          {!searching && favEntries.length > 0 && section('__fav', 'Favoriten', favEntries, 'fav')}
          {!searching && recentEntries.length > 0 && section('__recent', 'Zuletzt benutzt', recentEntries, 'recent')}
          {searching && <div style={S.muted}>{results.length} Treffer</div>}
          {groups.map((g) => section(`g|${g.key}`, g.label, g.items, `g${g.key}`))}
          {results.length === 0 && <div style={S.muted}>{all.length ? 'Keine Treffer.' : 'Noch keine Einträge.'}</div>}
        </div>
      )}
      {footer}
    </div>
  );
}

function FacetControl({ facet, options, value, onChange }) {
  if (facet.type === 'flag') {
    return <Chip active={!!value} onClick={() => onChange(!value)}>{facet.label}</Chip>;
  }
  if (facet.type === 'range') {
    const vals = options?.values || [];
    if (!vals.length) return null;
    const [lo, hi] = Array.isArray(value) ? value : ['', ''];
    return (
      <div style={S.field}>
        <span style={S.lbl}>{facet.label} von – bis</span>
        <div style={{ display: 'flex', gap: 4 }}>
          <select value={lo ?? ''} onChange={(e) => onChange([e.target.value, hi ?? ''])} style={S.input}>
            <option value="">beliebig</option>
            {vals.map((v) => <option key={v} value={v}>{facet.fmt(v)}</option>)}
          </select>
          <select value={hi ?? ''} onChange={(e) => onChange([lo ?? '', e.target.value])} style={S.input}>
            <option value="">beliebig</option>
            {vals.map((v) => <option key={v} value={v}>{facet.fmt(v)}</option>)}
          </select>
        </div>
      </div>
    );
  }
  const opts = Array.isArray(options) ? options : [];
  if (!opts.length || (opts.length === 1 && opts[0].value === '')) return null;
  if (facet.type === 'chips') {
    const cur = Array.isArray(value) ? value : [];
    const flip = (v) => onChange(cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v]);
    return (
      <div style={S.field}>
        <span style={S.lbl}>{facet.label}</span>
        <div style={S.chips}>
          {opts.map((o) => <Chip key={o.value} active={cur.includes(o.value)} onClick={() => flip(o.value)} title={`${o.count}`}>{o.label}</Chip>)}
        </div>
      </div>
    );
  }
  return (
    <label style={S.field}>
      <span style={S.lbl}>{facet.label}</span>
      <select value={value ?? ''} onChange={(e) => onChange(e.target.value)} style={S.input}>
        <option value="">Alle</option>
        {/* Der leere Wert („Ohne …") bekommt einen eigenen, sonst wäre er „Alle". */}
        {opts.map((o) => <option key={o.value} value={o.value === '' ? NONE_VALUE : o.value}>{o.label} ({o.count})</option>)}
        {value && value !== NONE_VALUE && !opts.some((o) => o.value === value) && <option value={value}>{value} (0)</option>}
      </select>
    </label>
  );
}

function Chip({ active, onClick, children, title }) {
  return (
    <button type="button" title={title} aria-pressed={active} onClick={onClick}
      style={{ ...S.chip, ...(active ? S.chipOn : null) }}>{children}</button>
  );
}

const S = {
  wrap: { display: 'flex', flexDirection: 'column', gap: 6 },
  searchRow: { display: 'flex', gap: 4 },
  input: { width: '100%', boxSizing: 'border-box', padding: '5px 8px', background: 'var(--color-surface)', color: 'var(--color-text)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', fontSize: 'var(--fs-sm)' },
  small: { padding: '3px 6px', background: 'var(--color-surface)', color: 'var(--color-text)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', fontSize: 12, minWidth: 0 },
  filterBtn: { flexShrink: 0, padding: '0 10px', fontSize: 12, background: 'var(--color-surface)', color: 'var(--color-text)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', cursor: 'pointer' },
  filterBtnOn: { borderColor: 'var(--color-accent)', color: 'var(--color-accent)', fontWeight: 700 },
  filters: { display: 'flex', flexDirection: 'column', gap: 6, padding: 8, border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', background: 'var(--color-bg-sunken)' },
  field: { display: 'flex', flexDirection: 'column', gap: 3 },
  inline: { display: 'flex', alignItems: 'center', gap: 4, minWidth: 0 },
  lbl: { fontSize: 11, color: 'var(--color-text-muted)' },
  chips: { display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' },
  chip: { padding: '2px 8px', fontSize: 11, background: 'var(--color-surface)', color: 'var(--color-text)', border: '1px solid var(--color-border)', borderRadius: 999, cursor: 'pointer' },
  chipOn: { background: 'var(--color-accent)', color: 'var(--color-accent-contrast)', borderColor: 'var(--color-accent)', fontWeight: 700 },
  clear: { marginLeft: 'auto', background: 'none', border: 'none', color: 'var(--color-accent)', fontSize: 11, cursor: 'pointer', padding: 0 },
  viewRow: { display: 'flex', gap: 8, flexWrap: 'wrap' },
  list: { display: 'flex', flexDirection: 'column', gap: 1 },
  group: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%', padding: '4px 6px', marginTop: 2, background: 'var(--color-surface)', color: 'var(--color-text)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', cursor: 'pointer', fontSize: 12, fontWeight: 700, textAlign: 'left' },
  count: { color: 'var(--color-text-muted)', fontWeight: 400, fontSize: 11 },
  row: { display: 'flex', alignItems: 'center', gap: 6, padding: '3px 6px', borderRadius: 'var(--radius-md)', cursor: 'pointer', fontSize: 'var(--fs-sm)' },
  rowOn: { background: 'color-mix(in srgb, var(--color-accent) 14%, transparent)' },
  name: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  hb: { flexShrink: 0, padding: '0 5px', fontSize: 9, fontWeight: 800, borderRadius: 999, color: 'var(--color-accent)', border: '1px solid color-mix(in srgb, var(--color-accent) 55%, transparent)' },
  meta: { flexShrink: 0, maxWidth: '45%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--color-text-muted)', fontSize: 11 },
  star: { flexShrink: 0, background: 'none', border: 'none', padding: '0 2px', fontSize: 14, lineHeight: 1, cursor: 'pointer', color: 'var(--color-text-muted)' },
  starOn: { color: 'var(--color-accent)' },
  more: { margin: '2px 0 4px', background: 'none', border: 'none', color: 'var(--color-accent)', fontSize: 11, cursor: 'pointer', textAlign: 'left', padding: '2px 6px' },
  muted: { color: 'var(--color-text-muted)', fontSize: 'var(--fs-sm)', padding: '4px 6px' },
  err: { color: 'var(--color-danger)', fontSize: 'var(--fs-sm)' },
};
