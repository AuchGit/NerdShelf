// Rechtsklick auf die Karte (ohne zu ziehen): was an der Stelle liegt (Tür,
// Wand, Licht, Fläche, Marker) und was man dort tun kann. Die Spielleitung
// kann hier Kreaturen hinstellen, Gegenstände zeigen, Marker und Lichter
// setzen und die Gruppe herholen; alle können pingen.
import ContextMenu from './ContextMenu';
import { SearchPicker } from './MarkerPanel';
import { getState } from '../state/store';
import * as A from '../state/actions';
import { gatherParty } from '../lib/gatherParty';
import { toast } from '../lib/toast';
import { loadItemIndex, loadCreatureList } from '../../character-builder/lib/dataLoader';
import { enrichLegendaryGroup } from '../../character-builder/lib/fiveeImporter';

const clone = (x) => JSON.parse(JSON.stringify(x));
const crOf = (m) => (m?.cr == null ? null : typeof m.cr === 'object' ? m.cr.cr : m.cr);
const itemMeta = (x) => String(x.rarity && x.rarity !== 'none' ? x.rarity : (x.type || '')).split('|')[0];

export default function MapContextMenu({ menu, edition = '5e', onClose }) {
  const s = getState();
  const { mapId, level, pos, hits = [], pingColor } = menu;
  const map = s.maps[mapId];
  if (!map) return null;
  const sess = s.session;
  const isDM = sess.role === 'dm' && !sess.readOnly;
  const items = [];

  for (const h of hits) {
    if (h.kind === 'wall' && isDM) {
      const w = s.walls[h.id];
      if (!w) continue;
      const opening = w.kind === 'door' || w.kind === 'window';
      const noun = w.kind === 'window' ? 'Fenster' : w.kind === 'door' ? 'Tür' : 'Wand';
      items.push({ header: noun });
      if (opening) {
        items.push({ label: w.open ? `${noun} schließen` : `${noun} öffnen`, onClick: () => A.toggleDoor(w.id) });
        const locked = w.playerOpen === false;
        items.push({
          label: locked ? 'Für Spieler aufschließen' : 'Für Spieler abschließen',
          title: locked ? 'Spieler dürfen sie wieder öffnen' : 'Nur du kannst sie öffnen, Spieler sehen „verschlossen“',
          onClick: () => A.updateWall(w.id, { playerOpen: locked ? null : false }),
        });
      }
      items.push({ label: `${noun} bearbeiten…`, onClick: () => A.selectWall(w.id) });
      items.push({ label: `${noun} löschen`, danger: true, onClick: () => A.removeWall(w.id) });
    } else if (h.kind === 'light' && isDM) {
      const l = s.lights[h.id];
      if (!l) continue;
      items.push({ header: 'Licht' });
      items.push({ label: l.enabled === false ? 'Einschalten' : 'Ausschalten', onClick: () => A.toggleLight(l.id) });
      items.push({ label: 'Licht bearbeiten…', onClick: () => A.selectLight(l.id) });
      items.push({ label: 'Licht löschen', danger: true, onClick: () => A.removeLight(l.id) });
    } else if (h.kind === 'zone') {
      const z = s.zones[h.id];
      if (!z || sess.readOnly) continue;
      items.push({ header: 'Fläche' });
      if (isDM) items.push({ label: 'Fläche bearbeiten…', onClick: () => A.selectZone(z.id) });
      items.push({ label: 'Fläche entfernen', danger: true, onClick: () => A.removeZone(z.id) });
    } else if (h.kind === 'marker') {
      // DM-Sicht (auch abgeschlossene Kampagne: dann nur „Öffnen“); Spieler: Notizen.
      if (sess.role === 'dm') {
        const m = s.markers[h.id];
        if (!m) continue;
        items.push({ header: m.title || 'Marker' });
        items.push({ label: 'Öffnen', onClick: () => A.selectMarker(m.id) });
        if (isDM) {
          items.push({ label: m.done ? 'Als offen markieren' : 'Als erledigt markieren', onClick: () => A.updateMarker(m.id, { done: !m.done }) });
          items.push({ label: 'Marker löschen', danger: true, onClick: () => A.removeMarker(m.id) });
        }
      } else {
        items.push({ label: 'Notiz öffnen', onClick: () => A.openPin(h.id) });
      }
    }
  }

  if (items.length) items.push({ divider: true });
  if (!sess.readOnly) items.push({ label: 'Hier pingen', onClick: () => A.ping(mapId, pos.x, pos.y, pingColor) });
  if (isDM) {
    items.push({ label: 'Alle hierher schauen lassen', title: 'Ping, der bei allen die Kamera hierher schwenkt', onClick: () => A.ping(mapId, pos.x, pos.y, pingColor, true) });
    items.push({ divider: true });
    items.push({
      label: 'Kreatur hier hinstellen…',
      panel: (close) => (
        <SearchPicker load={() => loadCreatureList(edition)} placeholder="NPC / Monster suchen (auch Homebrew)…"
          meta={(x) => (crOf(x) != null ? `CR ${crOf(x)}` : '')}
          onPick={async (x) => {
            const copy = clone(x);
            await enrichLegendaryGroup(copy);
            A.placeStatblockToken(copy, { mapId, level, x: pos.x, y: pos.y });
            close();
          }} />
      ),
    });
    items.push({
      label: 'Gegenstand zeigen…',
      title: 'Alle sehen eine Karte mit „Nehmen“; wer zuerst nimmt, bekommt es',
      panel: (close) => (
        <SearchPicker load={() => loadItemIndex(edition)} placeholder="Item suchen (auch Homebrew)…" meta={itemMeta}
          onPick={(x) => { A.offerItem(clone(x), { mode: 'one' }); close(); }} />
      ),
    });
    items.push({
      label: 'Marker hier setzen',
      onClick: () => { const id = A.addMarker({ mapId, level, x: pos.x, y: pos.y }); if (id) A.selectMarker(id); },
    });
    items.push({
      label: 'Licht hier setzen',
      onClick: () => { const id = A.addLight({ mapId, level, x: pos.x, y: pos.y }); if (id) A.selectLight(id); },
    });
    items.push({
      label: 'Gruppe hierher holen',
      title: 'Alle Spielerfiguren dieser Karte um diese Stelle aufstellen',
      onClick: () => { const n = gatherParty(mapId, level, pos); if (n) toast(`${n} ${n === 1 ? 'Figur' : 'Figuren'} hergeholt.`, 'success'); },
    });
  }
  if (!items.some((it) => it.label)) return null;
  return <ContextMenu x={menu.x} y={menu.y} items={items} onClose={onClose} width={250} />;
}
