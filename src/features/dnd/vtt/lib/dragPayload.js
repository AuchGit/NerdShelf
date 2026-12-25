// Was gerade aus dem Kompendium auf die Karte gezogen wird. Der Browser
// reicht beim Ziehen nur Text weiter; der Statblock selbst liegt hier, bis
// die Karte ihn beim Loslassen abholt.
export const DRAG_MIME = 'application/x-nerdshelf-statblock';

let payload = null;
export const setDragPayload = (p) => { payload = p || null; };
export const takeDragPayload = () => { const p = payload; payload = null; return p; };
export const peekDragPayload = () => payload;
