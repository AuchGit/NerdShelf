// DM-Seitenleiste „Marker": alle Marker der aktiven Karte, nach Ebene
// gruppiert (oberste zuerst). Klick springt hin (Ebene + Kamera) und öffnet
// den Marker. Neue Marker setzt du mit dem Marker-Werkzeug auf der Karte.
import { useMemo, useState } from 'react';
import { useVtt, useActiveMap } from '../state/useVtt';
import { focusMapPoint, selectMarker, setHideMarkers, setTool, updateMarker, removeMarker, levelsByFloor, baseLevelId } from '../state/actions';
import { useContextMenu } from './useContextMenu';
import { MARKER_ICONS, markerLabel, markerProgress } from '../lib/markers';

const floorLabel = (f) => (f === 0 ? 'EG' : f > 0 ? `OG ${f}` : `UG ${-f}`);

export default function MarkerSidebar() {
  const [menu, openMenu] = useContextMenu();
  const map = useActiveMap();
  // Als Liste wählen: der Store ändert s.markers an Ort und Stelle, die Liste
  // bemerkt Änderungen an einzelnen Markern (erledigt, Titel) nur so.
  const markers = useVtt((s) => Object.values(s.markers || {}));
  const selectedId = useVtt((s) => s.ui.selectedMarkerId);
  const near = useVtt((s) => s.ui.nearMarkerIds);
  const hidden = useVtt((s) => !!s.ui.hideMarkers);
  const readOnly = useVtt((s) => !!s.session.readOnly);
  const tool = useVtt((s) => s.ui.tool);
  const activeLevel = useVtt((s) => s.ui.activeLevel);
  const [q, setQ] = useState('');
  const [showDone, setShowDone] = useState(true);

  const groups = useMemo(() => {
    if (!map) return [];
    const base = baseLevelId(map);
    const needle = q.trim().toLowerCase();
    const match = (m) => {
      if (!showDone && m.done) return false;
      if (!needle) return true;
      if (markerLabel(m).toLowerCase().includes(needle)) return true;
      return m.entries.some((e) => [e.text, e.title, e.label, e.item?.name, e.statblock?.name]
        .some((v) => typeof v === 'string' && v.toLowerCase().includes(needle)));
    };
    const all = Object.values(markers || {}).filter((m) => m.mapId === map.id && match(m));
    const levels = levelsByFloor(map).reverse();
    const out = levels.map((l) => ({
      id: l.id, name: l.name || floorLabel(l.floor ?? 0),
      items: all.filter((m) => (m.level || base) === l.id),
    }));
    // Marker ohne (noch) existierende Ebene nicht verlieren.
    const known = new Set(levels.map((l) => l.id));
    const orphans = all.filter((m) => m.level && !known.has(m.level) && m.level !== base);
    if (orphans.length) out.push({ id: '_orphan', name: 'Ohne Ebene', items: orphans });
    if (!levels.length) out.push({ id: base || '_base', name: 'Karte', items: all.filter((m) => !orphans.includes(m)) });
    for (const g of out) g.items.sort((a, b) => (a.done - b.done) || markerLabel(a).localeCompare(markerLabel(b)));
    return out.filter((g) => g.items.length);
  }, [map, markers, q, showDone]);

  if (!map) return null;
  const total = Object.values(markers || {}).filter((m) => m.mapId === map.id).length;
  const nearSet = new Set(near || []);
  const curLevel = activeLevel || baseLevelId(map);
  const open = (m) => { focusMapPoint(m); selectMarker(m.id); };
  const menuFor = (e, m) => openMenu(e, [
    { label: 'Hinspringen und öffnen', onClick: () => open(m) },
    { label: 'Nur hinspringen', onClick: () => focusMapPoint(m) },
    // Abgeschlossene Kampagne: nur ansehen.
    !readOnly && { label: m.done ? 'Als offen markieren' : 'Als erledigt markieren', onClick: () => updateMarker(m.id, { done: !m.done }) },
    !readOnly && { divider: true },
    !readOnly && { label: 'Marker löschen', danger: true, onClick: () => { if (window.confirm(`Marker „${markerLabel(m)}" löschen?`)) removeMarker(m.id); } },
  ], markerLabel(m));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {menu}
      <div style={S.hint}>
        Nur du siehst Marker. Setzen mit dem Werkzeug <b>Marker</b> in der Werkzeugleiste, dann auf die Karte klicken.
      </div>
      <div style={{ display: 'flex', gap: 6 }}>
        <button type="button" style={{ ...S.btn, ...(tool === 'marker' ? S.btnOn : null) }} onClick={() => setTool(tool === 'marker' ? 'select' : 'marker')}>
          {tool === 'marker' ? 'Setzen aktiv' : 'Marker setzen'}
        </button>
        <button type="button" style={S.btn} onClick={() => setHideMarkers(!hidden)} title="Nur die Anzeige auf deiner Karte">
          {hidden ? 'Einblenden' : 'Ausblenden'}
        </button>
      </div>
      {total > 0 && (
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Suchen (auch in Einträgen)…" style={S.search} />
          <label style={S.check} title="Erledigte Marker anzeigen">
            <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> erledigte
          </label>
        </div>
      )}
      {total === 0 && <div style={S.muted}>Auf dieser Karte gibt es noch keine Marker.</div>}
      {total > 0 && groups.length === 0 && <div style={S.muted}>Keine Treffer.</div>}
      {groups.map((g) => (
        <div key={g.id}>
          <div style={{ ...S.level, color: g.id === curLevel ? 'var(--color-accent)' : 'var(--color-text-muted)' }}>{g.name}</div>
          {g.items.map((m) => {
            const p = markerProgress(m);
            const isNear = nearSet.has(m.id);
            return (
              <div key={m.id} onClick={() => open(m)} onContextMenu={(e) => menuFor(e, m)} title="Klick: hinspringen und öffnen · Rechtsklick: mehr"
                style={{ ...S.row, opacity: m.done ? 0.5 : 1, borderColor: m.id === selectedId ? m.color : isNear ? 'var(--color-accent)' : 'transparent' }}>
                <span style={{ ...S.dot, background: m.color }}><img src={MARKER_ICONS[m.icon]?.src} alt="" width={12} height={12} /></span>
                <span style={S.name}>{markerLabel(m)}</span>
                {m.pin && <span style={S.tag} title="Spieler sehen eine Stecknadel">sichtbar</span>}
                {isNear && <span style={{ ...S.tag, background: 'var(--color-accent)', color: 'var(--color-bg)' }}>nah</span>}
                {p.total > 0 && <span style={S.meta}>{p.done}/{p.total}</span>}
                <input type="checkbox" checked={m.done} title="Erledigt"
                  onClick={(e) => e.stopPropagation()} onChange={(e) => updateMarker(m.id, { done: e.target.checked })} />
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

const S = {
  hint: { fontSize: 11, color: 'var(--color-text-muted)', lineHeight: 1.4 },
  btn: { flex: 1, padding: '5px 8px', background: 'var(--color-surface)', color: 'var(--color-text)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', cursor: 'pointer', fontSize: 'var(--fs-sm)' },
  btnOn: { background: 'var(--color-accent)', color: 'var(--color-bg)', borderColor: 'var(--color-accent)' },
  search: { flex: 1, minWidth: 0, padding: '5px 8px', background: 'var(--color-surface)', color: 'var(--color-text)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', fontSize: 'var(--fs-sm)' },
  check: { display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, color: 'var(--color-text-muted)', whiteSpace: 'nowrap', cursor: 'pointer' },
  level: { fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.5, margin: '6px 0 3px' },
  row: { display: 'flex', alignItems: 'center', gap: 6, padding: '4px 6px', marginBottom: 2, borderRadius: 6, background: 'var(--color-surface)', cursor: 'pointer', border: '1px solid transparent', fontSize: 'var(--fs-sm)' },
  dot: { width: 18, height: 18, borderRadius: '50%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  name: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  tag: { fontSize: 10, padding: '0 5px', borderRadius: 6, border: '1px solid var(--color-border)', color: 'var(--color-text-muted)', whiteSpace: 'nowrap' },
  meta: { fontSize: 11, color: 'var(--color-text-muted)' },
  muted: { fontSize: 'var(--fs-sm)', color: 'var(--color-text-muted)' },
};
