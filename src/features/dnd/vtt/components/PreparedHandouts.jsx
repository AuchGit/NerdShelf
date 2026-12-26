// Vorbereitete Handouts (nur Spielleitung): Briefe/Bilder aus dem eigenen
// Homebrew. Bis zum Zeigen liegen sie NUR dort — kein Spieler-Client sieht
// sie. „Zeigen" legt eine Kopie ins Journal der Kampagne und blendet sie bei
// allen ein, „Ins Journal" legt sie nur ab. Ein zweites Zeigen nimmt den
// vorhandenen Journal-Eintrag (mit dem aktuellen Stand aus dem Homebrew).
// viewOnly (abgeschlossene Kampagne, Spieler): die Handouts, die die
// Spielleitung beim Abschließen freigegeben hat — nur ansehen.
import { useEffect, useMemo, useState } from 'react';
import { useVtt } from '../state/useVtt';
import { listHomebrew, invalidateHomebrewCache, listReleasedHandouts } from '../../homebrew/lib/homebrewStore';
import { languageLabel } from '../lib/fantasyLanguage';
import { handoutKey as keyOf, handoutToJournal, journalEntryFor, placeHandout } from '../lib/handoutActions';
import { applyFilters, groupEntries } from '../lib/compendium';
import HandoutOverlay from './HandoutOverlay';
import AdventureFilter from '../../homebrew/components/AdventureFilter';
import { useAdventureFilter } from '../../homebrew/lib/useAdventureFilter';

const sorted = (l) => [...(l || [])].sort((a, b) => String(a.name).localeCompare(String(b.name)));

export default function PreparedHandouts({ viewOnly = false }) {
  const journal = useVtt((s) => s.journal || []);
  const campaignId = useVtt((s) => s.session.campaignId);
  const gmId = useVtt((s) => s.session.gmId || null);
  const [list, setList] = useState(null);
  const [open, setOpen] = useState(true);
  const [view, setView] = useState(null);
  const [q, setQ] = useState('');
  const [closed, setClosed] = useState(() => new Set());
  // Abenteuer-Filter: pro Kampagne auf diesem Gerät gemerkt.
  const adventure = useAdventureFilter(list, campaignId ? `nerdshelf-vtt-handouts-abenteuer-${campaignId}` : null);
  // Nach Kategorie gruppiert (Feld im Handout-Editor), gefiltert per Suche.
  const groups = useMemo(() => groupEntries('handouts', applyFilters('handouts', adventure.filtered || [], q, null, null), 'category', 'name', null), [adventure.filtered, q]);

  const load = () => (viewOnly ? listReleasedHandouts(gmId) : listHomebrew('handouts'));
  useEffect(() => {
    let alive = true;
    (viewOnly ? listReleasedHandouts(gmId) : listHomebrew('handouts'))
      .then((l) => { if (alive) setList(sorted(l)); }).catch(() => {});
    return () => { alive = false; };
  }, [viewOnly, gmId]);
  const reload = () => {
    if (!viewOnly) invalidateHomebrewCache('handouts');
    load().then((l) => setList(sorted(l))).catch(() => {});
  };

  if (!list || list.length === 0) return null;

  const inJournal = (h) => journalEntryFor(journal, h);
  const place = (h, show) => placeHandout(h, show);
  const grouped = groups.length > 1 || (groups[0] && groups[0].key !== '');
  const flip = (k) => setClosed((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });

  return (
    <div style={S.box}>
      <div style={S.head}>
        <button type="button" style={S.toggle} onClick={() => setOpen((o) => !o)}>
          {open ? '▾' : '▸'} Vorbereitet ({adventure.value ? `${(adventure.filtered || []).length} von ${list.length}` : list.length})
        </button>
        <button type="button" style={S.mini} title="Liste neu laden (nach Änderungen im Homebrew)" onClick={reload}>↻</button>
      </div>
      {open && (
        <>
          <div style={S.muted}>{viewOnly
            ? 'Vorbereitete Handouts der Spielleitung, die sie beim Abschließen der Kampagne freigegeben hat.'
            : 'Aus deinem Homebrew — nur du siehst sie, bis du sie zeigst. Mehr Filter im Kompendium unter Handouts.'}</div>
          <AdventureFilter filter={adventure} style={S.search} />
          {list.length > 6 && (
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Handout suchen…" style={S.search} />
          )}
          {groups.length === 0 && <div style={S.muted}>Keine Treffer.</div>}
          {groups.map((g) => (
            <div key={g.key} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {grouped && (
                <button type="button" style={S.group} onClick={() => flip(g.key)}>
                  {closed.has(g.key) && !q ? '▸' : '▾'} {g.label} <span style={S.muted}>({g.items.length})</span>
                </button>
              )}
              {(!closed.has(g.key) || q) && g.items.map((h) => {
            const j = inJournal(h);
            return (
              <div key={h._localMeta?.id || keyOf(h)} style={S.row}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={S.title}>
                    {h.name}
                    {h.language && <span style={S.tag}>{languageLabel(h.language)}</span>}
                  </div>
                  {h.notes && <div style={S.note} title={h.notes}>{h.notes}</div>}
                  <div style={S.actions}>
                    <button type="button" style={S.act} onClick={() => setView(handoutToJournal(h))}>Ansehen</button>
                    {!viewOnly && <button type="button" style={{ ...S.act, ...S.actMain }} onClick={() => place(h, true)}>Zeigen</button>}
                    {!viewOnly && !j && <button type="button" style={S.act} title="Ins Journal legen, ohne es einzublenden" onClick={() => place(h, false)}>Ins Journal</button>}
                    {j && <span style={S.muted}>steht im Journal</span>}
                  </div>
                </div>
              </div>
            );
          })}
            </div>
          ))}
        </>
      )}
      {view && <HandoutOverlay entry={view} onClose={() => setView(null)} />}
    </div>
  );
}

const S = {
  box: { display: 'flex', flexDirection: 'column', gap: 6, paddingBottom: 8, borderBottom: '1px solid var(--color-border)' },
  head: { display: 'flex', alignItems: 'center', justifyContent: 'space-between' },
  toggle: { background: 'none', border: 'none', color: 'var(--color-text)', fontWeight: 700, cursor: 'pointer', padding: 0, fontSize: 'var(--fs-sm)' },
  search: { width: '100%', boxSizing: 'border-box', padding: '4px 8px', background: 'var(--color-surface)', color: 'var(--color-text)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', fontSize: 'var(--fs-sm)' },
  group: { background: 'none', border: 'none', padding: 0, textAlign: 'left', color: 'var(--color-text)', fontWeight: 700, fontSize: 12, cursor: 'pointer' },
  mini: { padding: '1px 6px', fontSize: 11, background: 'var(--color-bg-sunken)', color: 'var(--color-text)', border: '1px solid var(--color-border)', borderRadius: 4, cursor: 'pointer' },
  muted: { color: 'var(--color-text-muted)', fontSize: 11 },
  row: { display: 'flex', gap: 8, padding: 6, border: '1px dashed var(--color-border)', borderRadius: 'var(--radius-md)', background: 'var(--color-bg-sunken)' },
  title: { fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginBottom: 2 },
  note: { fontSize: 11, color: 'var(--color-text-dim)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginBottom: 4 },
  tag: { marginLeft: 6, padding: '0 6px', fontSize: 9, fontWeight: 800, borderRadius: 999, color: 'var(--color-accent)', border: '1px solid color-mix(in srgb, var(--color-accent) 55%, transparent)', verticalAlign: 'middle' },
  actions: { display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' },
  act: { padding: '2px 8px', fontSize: 11, background: 'var(--color-surface)', color: 'var(--color-text)', border: '1px solid var(--color-border)', borderRadius: 4, cursor: 'pointer' },
  actMain: { background: 'var(--color-accent)', color: 'var(--color-accent-contrast)', border: 'none' },
};
