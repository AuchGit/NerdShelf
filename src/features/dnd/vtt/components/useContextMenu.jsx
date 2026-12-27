// Ein Rechtsklick-Menü an der Maus öffnen: `const [menu, open] = useContextMenu()`,
// {menu} ins JSX setzen, onContextMenu={(e) => open(e, items, title)}.
import { useCallback, useState } from 'react';
import ContextMenu from './ContextMenu';

/** Ein Menü an der Maus öffnen: `[menu, open]`; menu ins JSX setzen, open(e, items, title). */
export function useContextMenu() {
  const [state, setState] = useState(null);
  const close = useCallback(() => setState(null), []);
  const open = useCallback((e, items, title) => {
    e.preventDefault();
    e.stopPropagation();
    const list = (items || []).filter(Boolean);
    if (!list.some((it) => it.label)) return;
    setState({ x: e.clientX, y: e.clientY, items: list, title });
  }, []);
  const menu = state ? <ContextMenu {...state} onClose={close} /> : null;
  return [menu, open];
}
