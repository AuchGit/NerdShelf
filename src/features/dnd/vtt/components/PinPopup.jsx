// Spieler: freigegebene Stecknadel eines DM-Markers (map.pins) — Klick auf
// die Nadel öffnet diese kleine Karte mit Titel und Text.
import { useEffect } from 'react';
import { useVtt, useActiveMap } from '../state/useVtt';
import { openPin } from '../state/actions';

export default function PinPopup() {
  const id = useVtt((s) => s.ui.openPinId);
  const map = useActiveMap();
  const pin = id ? (map?.pins || []).find((p) => p.id === id) : null;

  useEffect(() => {
    if (!id) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') openPin(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [id]);
  // Vom DM zurückgezogen → Karte schließen.
  useEffect(() => { if (id && map && !pin) openPin(null); }, [id, map, pin]);

  if (!pin) return null;
  return (
    <div style={{ ...S.card, borderColor: pin.color || 'var(--color-accent)' }}>
      <div style={S.head}>
        <b style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{pin.title || 'Hinweis'}</b>
        <span style={S.x} onClick={() => openPin(null)} title="Schließen">✕</span>
      </div>
      {pin.text && <div style={S.text}>{pin.text}</div>}
    </div>
  );
}

const S = {
  card: { position: 'absolute', top: 160, left: '50%', transform: 'translateX(-50%)', zIndex: 61, width: 300, maxWidth: 'calc(100vw - 40px)', background: 'color-mix(in srgb, var(--color-bg-elevated) 97%, transparent)', border: '1px solid', borderRadius: 'var(--radius-lg,10px)', boxShadow: '0 10px 34px #000a', padding: '10px 12px' },
  head: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  x: { cursor: 'pointer', color: 'var(--color-text-muted)', fontSize: 14, padding: '0 4px' },
  text: { fontSize: 'var(--fs-sm)', lineHeight: 1.45, marginTop: 6, whiteSpace: 'pre-wrap' },
};
