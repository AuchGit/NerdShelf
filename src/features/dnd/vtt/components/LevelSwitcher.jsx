// Ebenen-Umschalter (DM) in der Werkzeugleiste: ein Knopf pro Ebene, von oben
// nach unten wie im Haus. Die Zahl zeigt, wie viele Spieler-Tokens dort
// stehen — so sieht man auf einen Blick, wo die Gruppe ist. Bild-Auf/Bild-Ab
// wechselt ebenfalls (VttRenderer). Ein Klick auf den Zähler springt zum
// ersten Spieler-Token dieser Ebene.
import { useVtt, useActiveMap } from '../state/useVtt';
import { setActiveLevel, levelsByFloor, focusToken, baseLevelId } from '../state/actions';

export default function LevelSwitcher() {
  const map = useActiveMap();
  const active = useVtt((s) => s.ui.activeLevel);
  const tokens = useVtt((s) => s.tokens);
  const nearIds = useVtt((s) => s.ui.nearMarkerIds || []);
  const markers = useVtt((s) => s.markers);
  if (!map || (map.levels || []).length < 2) return null;
  const base = baseLevelId(map);
  const cur = active || base;
  const party = Object.values(tokens).filter((t) => t.mapId === map.id && (t.characterId != null || t.kind === 'player'));
  // Von oben nach unten (höchstes Stockwerk zuerst), wie man es liest.
  const list = levelsByFloor(map).reverse();
  return (
    <div style={S.wrap} title="Ebene wechseln (Bild-Auf / Bild-Ab)">
      <span style={S.muted}>Ebene:</span>
      {list.map((l) => {
        const here = party.filter((t) => (t.level || base) === l.id);
        const alert = nearIds.some((id) => markers[id] && (markers[id].level || base) === l.id);
        const on = l.id === cur;
        return (
          <button key={l.id} onClick={() => setActiveLevel(l.id)}
            title={here.length ? `${l.name}: ${here.map((t) => t.name).join(', ')}` : l.name}
            style={{ ...S.btn, ...(on ? S.on : null), ...(alert && !on ? S.alert : null) }}>
            {l.name}
            {here.length > 0 && (
              <span style={{ ...S.count, ...(on ? S.countOn : null) }}
                title="Zum ersten Spieler-Token auf dieser Ebene springen"
                onClick={(e) => { e.stopPropagation(); focusToken(here[0].id); }}>{here.length}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

const S = {
  wrap: { display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap', borderLeft: '1px solid var(--color-border)', paddingLeft: 8, marginLeft: 4 },
  muted: { color: 'var(--color-text-muted)', fontSize: 'var(--fs-sm)' },
  btn: { display: 'inline-flex', alignItems: 'center', gap: 6, padding: '4px 9px', background: 'var(--color-surface)', color: 'var(--color-text)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', cursor: 'pointer', fontSize: 'var(--fs-sm)' },
  on: { background: 'var(--color-accent)', color: 'var(--color-accent-contrast)', border: '1px solid var(--color-accent)' },
  // Ein Marker auf dieser Ebene meldet „Spieler in der Nähe".
  alert: { borderColor: '#e0af68', boxShadow: '0 0 0 1px #e0af68' },
  count: { minWidth: 16, height: 16, padding: '0 4px', borderRadius: 999, background: 'color-mix(in srgb, var(--color-accent) 25%, transparent)', color: 'var(--color-text)', fontSize: 10, fontWeight: 800, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' },
  countOn: { background: 'color-mix(in srgb, var(--color-accent-contrast) 25%, transparent)', color: 'var(--color-accent-contrast)' },
};
