// Geschenke des DM: Liste state.gifts (gifts/set), Rückmeldung des Spielers
// (gift/done) und Nachfrage beim Beitritt (gift/ask).
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { getState, connectSync, applyRemote } from '../store';
import { giveItem, withdrawGift, clearGifts, giftDone, askGifts } from '../actions';

const sent = [];
let deliver = null;
// Stand wie ein Peer: __reqState → __snapshot (serialize), __snapshot → hydrate.
const serialize = () => { deliver({ type: '__reqState' }); return sent.pop().snapshot; };
const hydrate = (snapshot) => deliver({ type: '__snapshot', snapshot });
beforeAll(() => {
  connectSync({ onMessage(fn) { deliver = fn; }, send(op) { sent.push(op); } });
});
beforeEach(() => {
  hydrate({ ...serialize(), gifts: [] });
  sent.length = 0;
});

const potion = { name: 'Heiltrank', source: 'PHB', type: 'P', rarity: 'common', entries: ['Du erhältst 2W4+2 TP zurück.'] };

describe('Geschenke', () => {
  it('giveItem legt pro Charakter ein Geschenk ab und schickt die ganze Liste', () => {
    giveItem(potion, [11, 12]);
    const g = getState().gifts;
    expect(g).toHaveLength(2);
    expect(g.map((x) => x.characterId)).toEqual([11, 12]);
    expect(new Set(g.map((x) => x.id)).size).toBe(2);
    expect(g[0].kind).toBeUndefined(); // Items ohne kind (abwärtskompatibel)
    expect(sent.at(-1)).toEqual({ type: 'gifts/set', gifts: g });
  });

  it('mehrere Geschenke stehen nebeneinander', () => {
    giveItem(potion, [11]);
    giveItem({ ...potion, name: 'Seil' }, [11]);
    expect(getState().gifts.map((x) => x.item.name)).toEqual(['Heiltrank', 'Seil']);
  });

  it('Zauber aus dem Kompendium tragen kind und Edition mit', () => {
    giveItem({ name: 'Magisches Geschoss', level: 1 }, [11], { kind: 'spell', foundEdition: '2024', crossEdition: true });
    expect(getState().gifts[0]).toMatchObject({ kind: 'spell', foundEdition: '2024', crossEdition: true });
  });

  it('ohne Name oder Ziel passiert nichts', () => {
    giveItem({}, [11]);
    giveItem(potion, []);
    giveItem(potion, [null]);
    expect(getState().gifts).toEqual([]);
    expect(sent).toEqual([]);
  });

  it('zurücknehmen und erledigte entfernen', () => {
    giveItem(potion, [11, 12, 13]);
    const [a, b, c] = getState().gifts.map((x) => x.id);
    withdrawGift(a);
    expect(getState().gifts.map((x) => x.id)).toEqual([b, c]);
    clearGifts([b, c]);
    expect(getState().gifts).toEqual([]);
  });

  it('gift/done merkt die id (transient, ohne Doppelte)', () => {
    giftDone('gift_x');
    applyRemote({ type: 'gift/done', id: 'gift_x' });
    expect(getState().giftsDone.filter((x) => x === 'gift_x')).toHaveLength(1);
    expect(sent.map((o) => o.type)).toEqual(['gift/done']);
  });

  it('gift/ask stempelt die Nachfrage', () => {
    const before = getState().giftAsk;
    askGifts();
    expect(getState().giftAsk).toBeGreaterThanOrEqual(before);
    expect(getState().giftAsk).toBeGreaterThan(0);
    expect(sent.map((o) => o.type)).toEqual(['gift/ask']);
  });

  it('Geschenke überleben serialize/hydrate, Rückmeldungen nicht', () => {
    giveItem(potion, [11]);
    sent.length = 0;
    const snap = serialize();
    expect(snap.gifts).toHaveLength(1);
    expect(snap.giftsDone).toBeUndefined();
    hydrate({ ...snap, gifts: [] });
    expect(getState().gifts).toEqual([]);
    hydrate(snap);
    expect(getState().gifts).toHaveLength(1);
  });

  it('veraltetes DB-Echo direkt nach eigener Änderung wird ignoriert, Broadcast nicht', () => {
    giveItem(potion, [11]);
    const first = JSON.parse(JSON.stringify(getState().gifts));
    giveItem({ ...potion, name: 'Seil' }, [11]);
    applyRemote({ type: 'gifts/set', gifts: first, __db: true });
    expect(getState().gifts.map((x) => x.item.name)).toEqual(['Heiltrank', 'Seil']);
    applyRemote({ type: 'gifts/set', gifts: first });
    expect(getState().gifts.map((x) => x.item.name)).toEqual(['Heiltrank']);
  });

  it('identisches DB-Echo ändert nichts', () => {
    giveItem(potion, [11]);
    const ref = getState().gifts;
    applyRemote({ type: 'gifts/set', gifts: JSON.parse(JSON.stringify(ref)), __db: true });
    expect(getState().gifts).toBe(ref);
  });
});
