// Vorbereitete Handouts (nur Spielleitung): Briefe/Bilder aus dem eigenen
// Homebrew. Bis zum Zeigen liegen sie NUR dort — kein Spieler-Client sieht
// sie. „Zeigen" legt eine Kopie ins Journal der Kampagne und blendet sie bei
// allen ein, „Ins Journal" legt sie nur ab. Ein zweites Zeigen nimmt den
// vorhandenen Journal-Eintrag (mit dem aktuellen Stand aus dem Homebrew).
import { useEffect, useState } from 'react';
import { useVtt } from '../state/useVtt';
import { addJournalEntry, updateJournalEntry, presentHandout } from '../state/actions';
import { listHomebrew, invalidateHomebrewCache } from '../../homebrew/lib/homebrewStore';
import { languageLabel } from '../lib/fantasyLanguage';
import HandoutOverlay from './HandoutOverlay';

const sorted = (l) => [...(l || [])].sort((a, b) => String(a.name).localeCompare(String(b.name)));
const keyOf = (h) => `${String(h?.name || '').toLowerCase()}|${String(h?.source || '').toLowerCase()}`;
const handoutToJournal = (h) => ({
  title: h.name || 'Handout',
  body: h.body || '',
  language: h.language || null,
  imageUrl: h.imageUrl || null,
});

export default function PreparedHandouts() {
  const journal = useVtt((s) => s.journal || []);
  const [list, setList] = useState(null);
  const [open, setOpen] = useState(true);
  const [view, setView] = useState(null);

  useEffect(() => {
    let alive = true;
    listHomebrew('handouts').then((l) => { if (alive) setList(sorted(l)); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  const reload = () => {
    invalidateHomebrewCache('handouts');
    listHomebrew('handouts').then((l) => setList(sorted(l))).catch(() => {});
  };

  if (!list || list.length === 0) return null;

  const inJournal = (h) => journal.find((j) => j.homebrewKey === keyOf(h));
  const place = (h, show) => {
    const data = handoutToJournal(h);
    const existing = inJournal(h);
    let id = existing?.id;
    if (existing) updateJournalEntry(id, data);
    else id = addJournalEntry({ ...data, homebrewKey: keyOf(h) });
    if (show) presentHandout(id);
  };

  return (
    <div style={S.box}>
      <div style={S.head}>
        <button type="button" style={S.toggle} onClick={() => setOpen((o) => !o)}>
          {open ? '▾' : '▸'} Vorbereitet ({list.length})
        </button>
        <button type="button" style={S.mini} title="Liste neu laden (nach Änderungen im Homebrew)" onClick={reload}>↻</button>
      </div>
      {open && (
        <>
          <div style={S.muted}>Aus deinem Homebrew — nur du siehst sie, bis du sie zeigst.</div>
          {list.map((h) => {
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
                    <button type="button" style={{ ...S.act, ...S.actMain }} onClick={() => place(h, true)}>Zeigen</button>
                    {!j && <button type="button" style={S.act} title="Ins Journal legen, ohne es einzublenden" onClick={() => place(h, false)}>Ins Journal</button>}
                    {j && <span style={S.muted}>steht im Journal</span>}
                  </div>
                </div>
              </div>
            );
          })}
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
