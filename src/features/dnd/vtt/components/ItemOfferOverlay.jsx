// Item-Karte mit „Nehmen" (aus einem DM-Marker gezeigt, actions.offerItem).
//  • Spieler: Karte mit Name, Art und Kurztext; „Nehmen" meldet den Wunsch an.
//    Bekommt der eigene Charakter das Item zugesprochen, trägt dieser Client
//    es selbst ins eigene Inventar ein (eigene Schreibrechte genügen).
//  • DM: kleine Statuskarte + die Vergabe: ein Einzelstück geht an den ersten,
//    der nimmt; bei „Jeder einmal" bekommt jeder Charakter eins.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useVtt } from '../state/useVtt';
import { claimOfferedItem, endItemOffer, setItemOffer } from '../state/actions';
import { applyOwnCharacter } from '../sync/characterBinding';
import { applyImport } from '../../character-builder/lib/fiveeImporter';
import { toast } from '../lib/toast';
import { resolveOfferTakers } from '../lib/markers';

const plain = (s) => String(s || '').replace(/\{@\w+\s+([^|}]*)[^}]*\}/g, '$1');
const shortText = (entries, max = 260) => {
  const t = (Array.isArray(entries) ? entries : []).filter((e) => typeof e === 'string').map(plain).join(' ');
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};
const metaOf = (it) => [String(it?.type || '').split('|')[0], it?.rarity && it.rarity !== 'none' ? it.rarity : null].filter(Boolean).join(' · ');

export default function ItemOfferOverlay({ edition = '5e' }) {
  const offer = useVtt((s) => s.itemOffer);
  const role = useVtt((s) => s.session.role);
  const realGM = useVtt((s) => !!s.session.realGM);
  const myId = useVtt((s) => s.ui.myCharacterId);
  const chars = useVtt((s) => s.ui.characters);
  const members = useVtt((s) => s.ui.campaignMembers);
  const [dismissed, setDismissed] = useState(null);
  const applied = useRef(new Set());

  // DM: Anfragen auflösen.
  useEffect(() => {
    if (!realGM || !offer) return;
    const takenBy = resolveOfferTakers(offer);
    if (takenBy.length !== (offer.takenBy || []).length) setItemOffer({ ...offer, takenBy });
  }, [realGM, offer]);

  // Spieler: zugesprochenes Item einmal ins eigene Inventar.
  const mine = !!(offer && myId != null && (offer.takenBy || []).some((x) => String(x) === String(myId)));
  useEffect(() => {
    if (!mine || !offer?.item) return;
    const key = `${offer.id}:${myId}`;
    if (applied.current.has(key)) return;
    applied.current.add(key);
    const it = offer.item;
    const res = applyImport((mut) => applyOwnCharacter(myId, mut),
      { type: 'item', entry: it, source: it.source || 'HB', foundEdition: edition, crossEdition: false });
    if (res?.ok) toast(`„${it.name}" liegt jetzt in deinem Inventar.`, 'success');
    else if (res?.reason === 'duplicate') toast(`„${it.name}" hast du schon.`, 'info');
    else toast(`„${it.name}" konnte nicht eingetragen werden (${res?.reason || 'Fehler'}).`);
  }, [mine, offer, myId, edition]);

  const nameOf = useMemo(() => (cid) => chars?.[cid]?.data?.info?.name
    || (members || []).find((m) => String(m.characterId) === String(cid))?.name || 'Jemand', [chars, members]);

  if (!offer?.item) return null;
  const it = offer.item;
  const takers = (offer.takenBy || []).map(nameOf);

  if (role === 'dm') {
    return (
      <div style={S.dm}>
        <span style={{ minWidth: 0 }}>
          {offer.given
            ? <>Gegeben: <b>{it.name}</b> <span style={{ ...S.muted, display: 'block' }}>an {takers.join(', ')} (landet im Inventar, sobald der Spieler am Tisch ist)</span></>
            : <>Gezeigt: <b>{it.name}</b> <span style={S.muted}>({offer.mode === 'each' ? 'jeder einmal' : 'Einzelstück'})</span>
              <span style={{ ...S.muted, display: 'block' }}>{takers.length ? `genommen von ${takers.join(', ')}` : 'noch niemand hat genommen'}</span></>}
        </span>
        <button type="button" style={S.btn} onClick={() => endItemOffer()}>{offer.given ? 'Ausblenden' : 'Beenden'}</button>
      </div>
    );
  }

  if (myId == null || dismissed === offer.id) return null;
  if (offer.to && !offer.to.some((x) => String(x) === String(myId))) return null;
  const claimed = (offer.claims || []).some((c) => String(c.characterId) === String(myId));
  const goneToOther = offer.mode !== 'each' && takers.length > 0 && !mine;
  const myName = nameOf(myId);
  const text = shortText(it.entries);

  return (
    <div style={S.card}>
      <div style={S.kicker}>{offer.given ? 'Der DM gibt dir einen Gegenstand' : 'Der DM zeigt einen Gegenstand'}</div>
      {it.imageUrl && <img src={it.imageUrl} alt="" style={S.img} />}
      <div style={S.name}>{it.name}</div>
      {metaOf(it) && <div style={S.muted}>{metaOf(it)}</div>}
      {text && <div style={S.text}>{text}</div>}
      <div style={S.row}>
        {mine && <span style={S.ok}>In deinem Inventar</span>}
        {!mine && goneToOther && <span style={S.muted}>{takers.join(', ')} hat es genommen.</span>}
        {!mine && !goneToOther && claimed && <span style={S.muted}>Angefragt…</span>}
        {!mine && !goneToOther && !claimed && (
          <button type="button" style={S.take} onClick={() => claimOfferedItem(offer.id, myId, myName)}>Nehmen</button>
        )}
        <button type="button" style={S.btn} onClick={() => setDismissed(offer.id)}>{mine || goneToOther ? 'Schließen' : 'Liegen lassen'}</button>
      </div>
    </div>
  );
}

const S = {
  card: { position: 'absolute', top: 160, left: '50%', transform: 'translateX(-50%)', zIndex: 62, width: 340, maxWidth: 'calc(100vw - 40px)', background: 'color-mix(in srgb, var(--color-bg-elevated) 97%, transparent)', border: '1px solid var(--color-accent)', borderRadius: 'var(--radius-lg,10px)', boxShadow: '0 10px 34px #000a', padding: '12px 14px' },
  dm: { position: 'absolute', top: 160, left: '50%', transform: 'translateX(-50%)', zIndex: 62, display: 'flex', alignItems: 'center', gap: 12, maxWidth: 420, background: 'color-mix(in srgb, var(--color-bg-elevated) 97%, transparent)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-lg,10px)', boxShadow: '0 6px 20px #0008', padding: '8px 12px', fontSize: 'var(--fs-sm)' },
  kicker: { fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.5, color: 'var(--color-text-muted)' },
  name: { fontSize: 'var(--fs-lg, 18px)', fontWeight: 700, margin: '2px 0' },
  img: { display: 'block', width: 140, height: 140, objectFit: 'cover', borderRadius: 8, border: '1px solid var(--color-border)', margin: '8px auto 6px' },
  text: { fontSize: 'var(--fs-sm)', lineHeight: 1.45, margin: '8px 0', color: 'var(--color-text)' },
  row: { display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 8, marginTop: 10 },
  take: { padding: '6px 16px', background: 'var(--color-accent)', color: 'var(--color-bg)', border: 'none', borderRadius: 'var(--radius-md)', cursor: 'pointer', fontWeight: 700 },
  btn: { padding: '5px 10px', background: 'var(--color-surface)', color: 'var(--color-text)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', cursor: 'pointer', fontSize: 'var(--fs-sm)' },
  ok: { color: 'var(--color-accent)', fontWeight: 600, fontSize: 'var(--fs-sm)', marginRight: 'auto' },
  muted: { color: 'var(--color-text-muted)', fontSize: 11 },
};
