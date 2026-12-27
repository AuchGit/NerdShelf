// Kleines Rechtsklick-Menü für den Spieltisch (Karte, Türen, Lichter, Marker,
// Listen in den Seitenleisten). Einträge:
//   { label, onClick, danger?, disabled?, title? }   ein Befehl (schließt das Menü)
//   { label, panel: (close) => JSX }                 öffnet ein Unterfeld im Menü
//   { header: 'Tür' }                                Zwischenüberschrift
//   { divider: true }                                Trennlinie
// Escape, ein Klick daneben oder Mausrad schließen es. Gezeichnet wird es im
// Wurzelelement des Tisches (Seitenleisten mit Unschärfe würden ein festes
// Menü sonst einsperren und abschneiden).
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export default function ContextMenu({ x, y, title, items, onClose, width = 230 }) {
  const ref = useRef(null);
  const [hover, setHover] = useState(-1);
  const [panel, setPanel] = useState(null); // { label, render }
  const [pos, setPos] = useState({ left: x + 4, top: y + 4 });

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) onClose(); };
    const onWheel = (e) => { if (ref.current && !ref.current.contains(e.target)) onClose(); };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('wheel', onWheel, { capture: true, passive: true });
    window.addEventListener('blur', onClose);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('wheel', onWheel, { capture: true });
      window.removeEventListener('blur', onClose);
    };
  }, [onClose]);

  // Im Fenster halten (nach dem Zeichnen messen; auch wenn ein Unterfeld aufgeht).
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const left = Math.max(6, Math.min(x + 4, window.innerWidth - r.width - 6));
    const top = Math.max(6, Math.min(y + 4, window.innerHeight - r.height - 6));
    if (left !== pos.left || top !== pos.top) setPos({ left, top });
  }, [x, y, panel, items, pos.left, pos.top]);

  const run = (it) => {
    if (it.disabled) return;
    if (it.panel) { setPanel({ label: it.label, render: it.panel }); return; }
    onClose();
    it.onClick?.();
  };

  const host = (typeof document !== 'undefined' && (document.querySelector('[data-vtt-root]') || document.body)) || null;
  const el = (
    <div ref={ref} role="menu" data-vtt-menu style={{ ...S.menu, width, left: pos.left, top: pos.top }}
      onContextMenu={(e) => e.preventDefault()} onPointerDown={(e) => e.stopPropagation()}>
      {panel ? (
        <>
          <div style={S.head}>
            <button type="button" style={S.back} onClick={() => setPanel(null)} title="Zurück">‹</button>
            <span style={S.title}>{panel.label}</span>
          </div>
          <div style={S.panel}>{panel.render(onClose)}</div>
        </>
      ) : (
        <>
          {title && <div style={{ ...S.head, paddingLeft: 10 }}><span style={S.title}>{title}</span></div>}
          {items.map((it, i) => {
            if (it.divider) return <div key={i} style={S.divider} />;
            if (it.header) return <div key={i} style={S.header}>{it.header}</div>;
            return (
              <button key={i} type="button" role="menuitem" disabled={it.disabled} title={it.title || undefined}
                onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(-1)} onClick={() => run(it)}
                style={{ ...S.item, ...(hover === i && !it.disabled ? S.itemHover : null), ...(it.danger ? S.danger : null), ...(it.disabled ? S.disabled : null) }}>
                <span style={S.label}>{it.label}</span>
                {it.panel && <span style={S.more}>›</span>}
              </button>
            );
          })}
        </>
      )}
    </div>
  );
  return host ? createPortal(el, host) : el;
}

const S = {
  menu: { position: 'fixed', zIndex: 1200, maxHeight: 'calc(100vh - 12px)', overflowY: 'auto', background: 'var(--color-bg-elevated)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-lg, 10px)', boxShadow: '0 10px 30px #000b', padding: 4, fontSize: 'var(--fs-sm)', color: 'var(--color-text)' },
  head: { display: 'flex', alignItems: 'center', gap: 6, padding: '4px 4px 6px', borderBottom: '1px solid var(--color-border)', marginBottom: 4 },
  title: { fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  back: { width: 22, height: 22, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: 'var(--color-surface)', color: 'var(--color-text)', border: '1px solid var(--color-border)', borderRadius: 6, cursor: 'pointer', fontSize: 16, lineHeight: 1, padding: 0 },
  header: { padding: '6px 8px 2px', fontSize: 10.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5, color: 'var(--color-text-muted)' },
  divider: { height: 1, background: 'var(--color-border)', margin: '4px 2px' },
  item: { display: 'flex', alignItems: 'center', gap: 8, width: '100%', padding: '6px 8px', background: 'transparent', color: 'var(--color-text)', border: 'none', borderRadius: 6, cursor: 'pointer', textAlign: 'left', fontSize: 'var(--fs-sm)' },
  itemHover: { background: 'color-mix(in srgb, var(--color-accent) 16%, transparent)' },
  danger: { color: 'var(--color-danger)' },
  disabled: { opacity: 0.45, cursor: 'default' },
  label: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  more: { color: 'var(--color-text-muted)' },
  panel: { padding: 4 },
};
