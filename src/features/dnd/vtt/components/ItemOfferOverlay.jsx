// Item-Karte mit „Nehmen" (aus einem DM-Marker gezeigt, actions.offerItem)
// und die Geschenke des DM (actions.giveItem, Liste state.gifts).
//  • Spieler: Karte mit Name, Art und Kurztext; „Nehmen" meldet den Wunsch an.
//    Bekommt der eigene Charakter das Item zugesprochen, trägt dieser Client
//    es selbst ins eigene Inventar ein (eigene Schreibrechte genügen).
//  • DM: kleine Statuskarte + die Vergabe: ein Einzelstück geht an den ersten,
//    der nimmt; bei „Jeder einmal" bekommt jeder Charakter eins.
//  • Geschenke: der Client des Spielers trägt sie in den eigenen Charakter ein
//    (auch beim nächsten Beitritt) und meldet das; der DM nimmt sie dann von der
//    Liste und sieht, was noch unterwegs ist (zurücknehmen geht).
import { useEffect, useMemo, useRef, useState } from 'react';
import { useVtt } from '../state/useVtt';
import { askGifts, claimOfferedItem, clearGifts, endItemOffer, giftDone, setItemOffer, withdrawGift } from '../state/actions';
import { apply, applyLocal, getState } from '../state/store';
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

// Welche Geschenke dieser Rechner schon eingetragen hat (pro Kampagne) — so
// trägt ein verspätetes Echo oder ein erneutes Senden nichts doppelt ein.
const DONE_KEY = (cid) => `nerdshelf.vttGiftsDone.${cid || 'local'}`;
const doneIds = (cid) => { try { return new Set(JSON.parse(localStorage.getItem(DONE_KEY(cid)) || '[]')); } catch { return new Set(); } };
const markDone = (cid, id) => {
  try { localStorage.setItem(DONE_KEY(cid), JSON.stringify([...doneIds(cid), id].slice(-300))); } catch { /* voll */ }
};

export default function ItemOfferOverlay({ edition = '5e' }) {
  const offer = useVtt((s) => s.itemOffer);
  const role = useVtt((s) => s.session.role);
  const realGM = useVtt((s) => !!s.session.realGM);
  const myId = useVtt((s) => s.ui.myCharacterId);
  const chars = useVtt((s) => s.ui.characters);
  const members = useVtt((s) => s.ui.campaignMembers);
  const [dismissed, setDismissed] = useState(null);
  const applied = useRef(new Set());
  const gifts = useVtt((s) => s.gifts);
  const giftsDone = useVtt((s) => s.giftsDone);
  const giftAsk = useVtt((s) => s.giftAsk);
  const campaignId = useVtt((s) => s.session.campaignId);
  const readOnly = useVtt((s) => !!s.session.readOnly);
  const hydratedFor = useVtt((s) => s.ui.hydratedFor);
  const got = useVtt((s) => s.ui.giftsGot); // Spieler: gerade eingetragene Geschenke (Karte)
  const asked = useRef(null);
  const myData = myId != null ? chars?.[myId]?.data : null;

  // Eigene Geschenke eintragen (sobald der Charakter geladen ist) — auch beim
  // DM, falls er selbst einen Charakter in der Kampagne hat.
  useEffect(() => {
    if (readOnly || myId == null || !myData) return;
    const done = doneIds(campaignId);
    for (const g of gifts || []) {
      if (String(g.characterId) !== String(myId) || applied.current.has(`g:${g.id}`)) continue;
      applied.current.add(`g:${g.id}`);
      // Schon eingetragen, aber der DM war nicht da, als das gemeldet wurde.
      if (done.has(g.id)) { giftDone(g.id); continue; }
      const it = g.item;
      const res = applyImport((mut) => applyOwnCharacter(myId, mut), {
        type: g.kind || 'item', entry: it, source: it?.source || 'HB',
        foundEdition: g.foundEdition || edition, crossEdition: !!g.crossEdition,
      });
      if (res?.ok || res?.reason === 'duplicate') {
        markDone(campaignId, g.id);
        giftDone(g.id);
        if (realGM) toast(res?.ok ? `„${it?.name}" ist jetzt bei deinem Charakter eingetragen.` : `„${it?.name}" hat dein Charakter schon.`, res?.ok ? 'success' : 'info');
        else applyLocal({ type: 'ui/set', ui: { giftsGot: [...(getState().ui.giftsGot || []), { ...g, dup: !res?.ok }] } });
      } else {
        toast(`„${it?.name || 'Geschenk'}" vom DM konnte nicht eingetragen werden (${res?.reason || 'Fehler'}).`);
      }
    }
  }, [gifts, myId, myData, realGM, readOnly, campaignId, edition]);

  // Spieler: beim Beitritt nach offenen Geschenken fragen (ohne DB-Spalte
  // kennt sie nur der DM-Client).
  useEffect(() => {
    if (realGM || readOnly || myId == null || !campaignId || hydratedFor !== campaignId) return;
    if (asked.current === campaignId) return;
    asked.current = campaignId;
    askGifts();
  }, [realGM, readOnly, myId, campaignId, hydratedFor]);

  // DM: eingetragene Geschenke von der Liste nehmen …
  useEffect(() => {
    if (!realGM || readOnly) return;
    const done = (gifts || []).filter((g) => (giftsDone || []).includes(g.id)).map((g) => g.id);
    if (done.length) clearGifts(done);
  }, [realGM, readOnly, gifts, giftsDone]);
  // … und einem neu dazugekommenen Spieler die offenen noch einmal schicken.
  useEffect(() => {
    if (!realGM || readOnly || !giftAsk) return;
    const list = getState().gifts || [];
    if (list.length) apply({ type: 'gifts/set', gifts: list });
  }, [realGM, readOnly, giftAsk]);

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

  const pending = role === 'dm' ? (gifts || []).filter((g) => !(giftsDone || []).includes(g.id)) : [];
  const giftCard = role === 'dm'
    ? (pending.length > 0 && <DmGifts list={pending} nameOf={nameOf} />)
    : (got?.length > 0 && <GotGifts list={got} onClose={() => applyLocal({ type: 'ui/set', ui: { giftsGot: [] } })} />);
  const offerCard = offer?.item ? <OfferCard {...{ offer, role, myId, dismissed, setDismissed, nameOf, mine }} /> : null;
  if (!offerCard && !giftCard) return null;
  return <div style={S.stack}>{offerCard}{giftCard}</div>;
}

function OfferCard({ offer, role, myId, dismissed, setDismissed, nameOf, mine }) {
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

// DM: Geschenke, die noch nicht eingetragen sind (der Spieler war noch nicht am Tisch).
function DmGifts({ list, nameOf }) {
  const [open, setOpen] = useState(false);
  return (
    <div style={{ ...S.dm, flexDirection: 'column', alignItems: 'stretch', gap: 4 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <span style={{ minWidth: 0, flex: 1 }}>
          <b>{list.length === 1 ? '1 Geschenk unterwegs' : `${list.length} Geschenke unterwegs`}</b>
          <span style={{ ...S.muted, display: 'block' }}>{list.length === 1 ? 'wird' : 'werden'} eingetragen, sobald der Spieler am Tisch ist</span>
        </span>
        <button type="button" style={S.btn} onClick={() => setOpen((v) => !v)}>{open ? 'Weniger' : 'Zeigen'}</button>
      </div>
      {open && list.map((g) => (
        <div key={g.id} style={S.giftRow}>
          <span style={{ minWidth: 0, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}><b>{g.item?.name}</b>{g.kind === 'spell' ? ' (Zauber)' : ''} → {nameOf(g.characterId)}</span>
          <button type="button" style={S.btn} onClick={() => withdrawGift(g.id)} title="Nicht mehr geben">Zurücknehmen</button>
        </div>
      ))}
    </div>
  );
}

// Spieler: was der DM gerade ins Inventar gelegt hat.
function GotGifts({ list, onClose }) {
  const one = list.length === 1 ? list[0] : null;
  const text = one ? shortText(one.item?.entries) : '';
  const spells = list.every((g) => g.kind === 'spell');
  const items = list.every((g) => !g.kind || g.kind === 'item');
  const what = list.length === 1
    ? (spells ? 'einen Zauber' : items ? 'einen Gegenstand' : 'etwas')
    : `${list.length} ${spells ? 'Zauber' : items ? 'Gegenstände' : 'Dinge'}`;
  const where = spells ? 'Bei deinen Zaubern' : items ? 'In deinem Inventar' : 'Bei deinem Charakter';
  return (
    <div style={S.card}>
      <div style={S.kicker}>Der DM hat dir {what} gegeben</div>
      {one?.item?.imageUrl && <img src={one.item.imageUrl} alt="" style={S.img} />}
      {list.map((g) => (
        <div key={g.id}>
          <div style={S.name}>{g.item?.name}{g.dup && list.length > 1 && <span style={{ ...S.muted, fontWeight: 400 }}> · hattest du schon</span>}</div>
          {g.kind !== 'spell' && metaOf(g.item) && <div style={S.muted}>{metaOf(g.item)}</div>}
        </div>
      ))}
      {text && <div style={S.text}>{text}</div>}
      <div style={S.row}>
        <span style={S.ok}>{list.every((g) => g.dup) ? 'Hattest du schon' : where}</span>
        <button type="button" style={S.btn} onClick={onClose}>Schließen</button>
      </div>
    </div>
  );
}

const S = {
  stack: { position: 'absolute', top: 160, left: '50%', transform: 'translateX(-50%)', zIndex: 62, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, maxWidth: 'calc(100vw - 40px)' },
  giftRow: { display: 'flex', alignItems: 'center', gap: 8, borderTop: '1px solid var(--color-border)', paddingTop: 4 },
  card: { width: 340, maxWidth: 'calc(100vw - 40px)', background: 'color-mix(in srgb, var(--color-bg-elevated) 97%, transparent)', border: '1px solid var(--color-accent)', borderRadius: 'var(--radius-lg,10px)', boxShadow: '0 10px 34px #000a', padding: '12px 14px' },
  dm: { display: 'flex', alignItems: 'center', gap: 12, maxWidth: 420, background: 'color-mix(in srgb, var(--color-bg-elevated) 97%, transparent)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-lg,10px)', boxShadow: '0 6px 20px #0008', padding: '8px 12px', fontSize: 'var(--fs-sm)' },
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
