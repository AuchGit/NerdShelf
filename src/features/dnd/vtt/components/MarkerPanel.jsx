// DM-Marker bearbeiten: schwebendes, verschiebbares Fenster für den gerade
// gewählten Marker (ui.selectedMarkerId). Ein Marker ist eine Sammlung für
// einen Ort — Stichpunkte zum Abhaken, Vorlesetext, Würfe, Briefe/Bilder,
// Journal-Verweise, Items und NPCs. Aus jedem Eintrag heraus lässt sich das
// Passende direkt auslösen (zeigen, anfordern, würfeln, Token setzen).
import { useEffect, useMemo, useRef, useState } from 'react';
import { useVtt, useActiveMap } from '../state/useVtt';
import { getState } from '../state/store';
import {
  updateMarker, removeMarker, selectMarker, focusMapPoint,
  addMarkerEntry, updateMarkerEntry, removeMarkerEntry, moveMarkerEntry,
  showMarkerHandout, presentHandout, requestRollFromEntry, offerItem,
  createTokenFromStatblock,
} from '../state/actions';
import {
  MARKER_ICONS, MARKER_COLORS, ENTRY_TYPES, ABILITIES, SKILLS, markerLabel, rollLabel,
} from '../lib/markers';
import { INGAME_LANGUAGES } from '../lib/fantasyLanguage';
import { uploadHandoutImage, uploadMapToRelay, saveMapOriginalLocal } from '../lib/mapStorage';
import { getConnectionMode, getRelayUrl } from '../lib/vttPrefs';
import { dispatchRoll } from '../lib/rollDice';
import { toast } from '../lib/toast';
import { applyOwnCharacter } from '../sync/characterBinding';
import { loadItemIndex, loadCreatureList } from '../../character-builder/lib/dataLoader';
import { applyImport, enrichLegendaryGroup } from '../../character-builder/lib/fiveeImporter';
import RichTextEditor from './RichTextEditor';
import HandoutOverlay from './HandoutOverlay';
import { listHomebrew } from '../../homebrew/lib/homebrewStore';
import { renderMarkdown } from '../lib/miniMarkdown';
import { sanitizeHtml } from '../lib/sanitizeHtml';

const floorLabel = (f) => (f === 0 ? 'EG' : f > 0 ? `OG ${f}` : `UG ${-f}`);
// 5etools-Tags ({@damage 2d6}, {@item Rope|PHB}) für Kurztexte entfernen.
const plain = (s) => String(s || '').replace(/\{@\w+\s+([^|}]*)[^}]*\}/g, '$1');
const firstText = (entries, max = 180) => {
  const t = (Array.isArray(entries) ? entries : []).filter((e) => typeof e === 'string').map(plain).join(' ');
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};
const crOf = (m) => (m?.cr == null ? null : typeof m.cr === 'object' ? m.cr.cr : m.cr);
const acOf = (m) => {
  const a = Array.isArray(m?.ac) ? m.ac[0] : m?.ac;
  return typeof a === 'number' ? a : (a && typeof a.ac === 'number' ? a.ac : null);
};
const clone = (o) => (typeof structuredClone === 'function' ? structuredClone(o) : JSON.parse(JSON.stringify(o)));

export default function MarkerPanel({ edition = '5e' }) {
  const id = useVtt((s) => s.ui.selectedMarkerId);
  const m = useVtt((s) => (id ? s.markers[id] : null));
  const near = useVtt((s) => (id ? (s.ui.nearMarkerIds || []).includes(id) : false));
  const map = useActiveMap();
  const readOnly = useVtt((s) => !!s.session.readOnly);
  const [pos, setPos] = useState(null);
  // Auswahl „+ Eintrag" offen — gilt nur für den Marker, bei dem sie geöffnet wurde.
  const [addingFor, setAddingFor] = useState(null);
  const adding = addingFor != null && addingFor === id;
  const dragRef = useRef(null);

  useEffect(() => {
    const move = (e) => { if (dragRef.current) setPos({ x: e.clientX - dragRef.current.dx, y: e.clientY - dragRef.current.dy }); };
    const up = () => { dragRef.current = null; };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    return () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
  }, []);
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Escape' || !id) return;
      // Esc in einem Eingabefeld soll nur das Feld verlassen.
      if (e.target?.closest?.('input,textarea,select,[contenteditable="true"]')) return;
      selectMarker(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [id]);
  if (!m || !map || m.mapId !== map.id) return null;

  const lvl = (map.levels || []).find((l) => l.id === m.level);
  const startDrag = (e) => {
    const base = pos || { x: window.innerWidth - 440, y: 96 };
    if (!pos) setPos(base);
    dragRef.current = { dx: e.clientX - base.x, dy: e.clientY - base.y };
  };
  const style = pos ? { ...S.wrap, left: pos.x, top: pos.y } : { ...S.wrap, right: 70, top: 96 };
  const set = (patch) => updateMarker(m.id, patch);
  const del = () => {
    if (m.entries.length && !window.confirm(`Marker „${markerLabel(m)}" mit ${m.entries.length} Einträgen löschen?`)) return;
    removeMarker(m.id);
  };
  const add = (type) => { addMarkerEntry(m.id, { type }); setAddingFor(null); };

  return (
    <div style={style}>
      <div style={S.head} onMouseDown={startDrag} title="Ziehen zum Verschieben">
        <span style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
          <span style={{ ...S.dot, background: m.color }}><img src={MARKER_ICONS[m.icon]?.src} alt="" width={13} height={13} /></span>
          <b style={S.ellipsis}>{markerLabel(m)}</b>
          <span style={S.muted}>{lvl ? (lvl.name || floorLabel(lvl.floor ?? 0)) : ''}</span>
          {near && <span style={S.near} title="Ein Spieler-Token ist in der Nähe">in der Nähe</span>}
        </span>
        <span style={S.x} onMouseDown={(e) => e.stopPropagation()} onClick={() => selectMarker(null)} title="Schließen (Marker erneut anklicken öffnet wieder)">✕</span>
      </div>

      <div style={S.body}>
        {readOnly && <div style={S.muted}>Abgeschlossene Kampagne — nur ansehen.</div>}
        <input value={m.title} onChange={(e) => set({ title: e.target.value })} placeholder="Titel (z. B. Kammer des Wärters)" style={S.input} />

        <div style={S.pickRow}>
          {Object.entries(MARKER_ICONS).map(([k, v]) => (
            <button key={k} type="button" title={v.label} onClick={() => set({ icon: k })}
              style={{ ...S.iconBtn, background: m.icon === k ? m.color : 'var(--color-surface)' }}>
              <img src={v.src} alt={v.label} width={16} height={16} />
            </button>
          ))}
        </div>
        <div style={S.pickRow}>
          {MARKER_COLORS.map((c) => (
            <button key={c} type="button" title={c} onClick={() => set({ color: c })}
              style={{ ...S.swatch, background: c, outline: m.color === c ? '2px solid var(--color-text)' : 'none' }} />
          ))}
        </div>

        <div style={S.row}>
          <label style={S.check}><input type="checkbox" checked={m.done} onChange={(e) => set({ done: e.target.checked })} /> Erledigt</label>
          <label style={S.check} title="Meldet sich, sobald ein Spieler-Token so nah kommt (0 = aus)">
            Erinnern ab
            <input type="number" min={0} step={5} value={m.remindFt} onChange={(e) => set({ remindFt: Math.max(0, Number(e.target.value) || 0) })} style={S.num} />
            ft
          </label>
        </div>

        <label style={S.check} title="Spieler sehen dann eine Stecknadel mit Titel und Text — sonst nichts aus diesem Marker">
          <input type="checkbox" checked={!!m.pin} onChange={(e) => set({ pin: e.target.checked ? { title: m.title || '', text: '' } : null })} />
          Für Spieler sichtbar (Stecknadel)
        </label>
        {m.pin && (
          <div style={S.pinBox}>
            <input value={m.pin.title} onChange={(e) => set({ pin: { ...m.pin, title: e.target.value } })} placeholder="Was Spieler sehen: Titel" style={S.input} />
            <textarea value={m.pin.text} onChange={(e) => set({ pin: { ...m.pin, text: e.target.value } })} placeholder="Kurzer Text für Spieler (optional)" rows={2} style={{ ...S.input, resize: 'vertical', marginBottom: 0 }} />
          </div>
        )}

        <div style={S.entries}>
          {m.entries.length === 0 && <div style={S.muted}>Noch leer. Füge unten Stichpunkte, Würfe, Briefe, Items oder NPCs hinzu.</div>}
          {m.entries.map((e, i) => (
            <EntryCard key={e.id} m={m} e={e} first={i === 0} last={i === m.entries.length - 1} edition={edition} />
          ))}
        </div>

        {adding ? (
          <div style={S.addGrid}>
            {Object.entries(ENTRY_TYPES).map(([k, v]) => (
              <button key={k} type="button" style={S.addBtn} onClick={() => add(k)}>{v.label}</button>
            ))}
            <button type="button" style={{ ...S.addBtn, color: 'var(--color-text-muted)' }} onClick={() => setAddingFor(null)}>Abbrechen</button>
          </div>
        ) : (
          <button type="button" style={S.addMain} onClick={() => setAddingFor(m.id)}>+ Eintrag</button>
        )}

        <div style={S.footer}>
          <button type="button" style={S.btn} onClick={() => focusMapPoint(m)}>Hinspringen</button>
          <button type="button" style={S.remove} onClick={del}>Marker löschen</button>
        </div>
      </div>
    </div>
  );
}

function EntryCard({ m, e, first, last, edition }) {
  const upd = (patch) => updateMarkerEntry(m.id, e.id, patch);
  const confirmDel = () => {
    const filled = Object.entries(e).some(([k, v]) => !['id', 'type', 'done', 'mode', 'ability', 'count'].includes(k) && v);
    if (filled && !window.confirm(`${ENTRY_TYPES[e.type]?.label || 'Eintrag'} löschen?`)) return;
    removeMarkerEntry(m.id, e.id);
  };
  // Stichpunkte bleiben einzeilig, ohne eigene Kopfzeile.
  if (e.type === 'note') {
    return (
      <div style={{ ...S.noteRow, opacity: e.done ? 0.55 : 1 }}>
        <input type="checkbox" checked={e.done} onChange={(ev) => upd({ done: ev.target.checked })} title="Erwähnt / erledigt" />
        <input value={e.text} onChange={(ev) => upd({ text: ev.target.value })} placeholder="Was du erwähnen willst…"
          style={{ ...S.inputBare, textDecoration: e.done ? 'line-through' : 'none' }} />
        <Order m={m} e={e} first={first} last={last} onDelete={confirmDel} />
      </div>
    );
  }
  return (
    <div style={S.card}>
      <div style={S.cardHead}>
        <span style={S.cardType}>{ENTRY_TYPES[e.type]?.label}</span>
        <Order m={m} e={e} first={first} last={last} onDelete={confirmDel} />
      </div>
      {e.type === 'text' && <TextEntry e={e} upd={upd} />}
      {e.type === 'roll' && <RollEntry e={e} upd={upd} />}
      {e.type === 'handout' && <HandoutEntry m={m} e={e} upd={upd} />}
      {e.type === 'journal' && <JournalEntry e={e} upd={upd} />}
      {e.type === 'item' && <ItemEntry e={e} upd={upd} edition={edition} />}
      {e.type === 'creature' && <CreatureEntry e={e} upd={upd} edition={edition} />}
    </div>
  );
}

function Order({ m, e, first, last, onDelete }) {
  return (
    <span style={{ display: 'flex', gap: 2, flexShrink: 0 }}>
      <button type="button" style={S.mini} disabled={first} onClick={() => moveMarkerEntry(m.id, e.id, -1)} title="Nach oben">↑</button>
      <button type="button" style={S.mini} disabled={last} onClick={() => moveMarkerEntry(m.id, e.id, 1)} title="Nach unten">↓</button>
      <button type="button" style={{ ...S.mini, color: 'var(--color-danger)' }} onClick={onDelete} title="Eintrag löschen">✕</button>
    </span>
  );
}

function TextEntry({ e, upd }) {
  return (
    <>
      <input value={e.title} onChange={(ev) => upd({ title: ev.target.value })} placeholder="Überschrift (optional)" style={S.input} />
      <textarea value={e.text} onChange={(ev) => upd({ text: ev.target.value })} placeholder="Beschreibung / Vorlesetext…" rows={4}
        style={{ ...S.input, resize: 'vertical', marginBottom: 0, fontFamily: 'inherit', lineHeight: 1.45 }} />
    </>
  );
}

// Wurf: Fertigkeit, Attributs-Check, Save (bei Spielern anfordern) oder freie Würfel.
function RollEntry({ e, upd }) {
  const party = useParty();
  const [to, setTo] = useState('all');
  const kind = e.mode === 'dice' ? 'dice' : e.mode === 'save' ? 'save' : e.skill ? 'skill' : 'check';
  const setKind = (k) => {
    if (k === 'skill') { const skill = e.skill || 'perception'; upd({ mode: 'check', skill, ability: SKILLS[skill].ability }); }
    else if (k === 'check') upd({ mode: 'check', skill: null });
    else if (k === 'save') upd({ mode: 'save', skill: null });
    else upd({ mode: 'dice', formula: e.formula || '1d6' });
  };
  const request = () => {
    requestRollFromEntry(e, to === 'all' ? null : [to]);
    toast(`Angefordert: ${rollLabel({ ...e, label: '' })}`, 'info');
  };
  return (
    <>
      <input value={e.label} onChange={(ev) => upd({ label: ev.target.value })} placeholder="Wofür? (nur du siehst das)" style={S.input} />
      <div style={S.row}>
        <select value={kind} onChange={(ev) => setKind(ev.target.value)} style={S.sel}>
          <option value="skill">Fertigkeit</option>
          <option value="check">Attribut-Check</option>
          <option value="save">Save</option>
          <option value="dice">Würfel</option>
        </select>
        {kind === 'skill' && (
          <select value={e.skill || ''} onChange={(ev) => upd({ skill: ev.target.value, ability: SKILLS[ev.target.value].ability })} style={S.sel}>
            {Object.entries(SKILLS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select>
        )}
        {(kind === 'check' || kind === 'save') && (
          <select value={e.ability} onChange={(ev) => upd({ ability: ev.target.value })} style={S.sel}>
            {ABILITIES.map((a) => <option key={a} value={a}>{a.toUpperCase()}</option>)}
          </select>
        )}
        {kind === 'dice'
          ? <input value={e.formula} onChange={(ev) => upd({ formula: ev.target.value })} placeholder="2d6+1" style={{ ...S.sel, width: 80 }} />
          : (
            <label style={S.check}>DC
              <input type="number" min={1} max={40} value={e.dc ?? ''} onChange={(ev) => upd({ dc: ev.target.value === '' ? null : Number(ev.target.value) })} style={S.num} />
            </label>
          )}
      </div>
      <div style={S.actions}>
        {kind === 'dice' ? (
          <button type="button" style={S.act} onClick={() => dispatchRoll(e.formula, e.label || 'Marker')} disabled={!e.formula}>Würfeln</button>
        ) : (
          <>
            <select value={to} onChange={(ev) => setTo(ev.target.value)} style={S.sel} title="Wer soll würfeln?">
              <option value="all">alle am Tisch</option>
              {party.map((p) => <option key={p.characterId} value={p.characterId}>{p.name}</option>)}
            </select>
            <button type="button" style={S.act} onClick={request}>Anfordern</button>
          </>
        )}
      </div>
    </>
  );
}

// Brief / Bild: liegt geheim im Marker, bis du „Zeigen" drückst.
function HandoutEntry({ m, e, upd }) {
  const campaignId = useVtt((s) => s.session.campaignId);
  const presented = useVtt((s) => s.presentedHandout);
  const inJournal = useVtt((s) => !!(e.journalId && (s.journal || []).some((j) => j.id === e.journalId)));
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState(false);
  const showing = inJournal && presented === e.journalId;
  // Vorbereitete Handouts aus dem eigenen Homebrew als Vorlage.
  const [prepared, setPrepared] = useState([]);
  useEffect(() => {
    let alive = true;
    listHomebrew('handouts').then((l) => { if (alive) setPrepared(l || []); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  const fromHomebrew = (id) => {
    const h = prepared.find((x) => x._localMeta?.id === id);
    if (!h) return;
    const body = h.body ? (/<[a-z][\s\S]*>/i.test(h.body) ? sanitizeHtml(h.body) : sanitizeHtml(renderMarkdown(h.body))) : '';
    upd({ title: h.name || '', body, language: h.language || null, imageUrl: h.imageUrl || null, imagePath: null, imageUrlFull: null, imageFullName: null });
  };

  const upload = async (file) => {
    if (!file || getState().session.readOnly) return; // abgeschlossene Kampagne: nur ansehen
    setBusy(true);
    try {
      const img = await uploadHandoutImage(campaignId, file);
      const ext = (file.name.split('.').pop() || 'png').toLowerCase();
      const name = `h_${Math.random().toString(36).slice(2, 10)}.${ext}`;
      img.imageFullName = await saveMapOriginalLocal(name, file);
      if (img.imageFullName && getConnectionMode() === 'relay' && getRelayUrl()) {
        try { await uploadMapToRelay(getRelayUrl(), name, file); } catch (err) { console.warn('[vtt] relay handout PUT failed', err?.message); }
      }
      upd({ ...img, imageUrlFull: null, ...(e.title ? {} : { title: file.name.replace(/\.[^.]+$/, '') }) });
    } catch (err) {
      toast('Bild-Upload fehlgeschlagen: ' + (err?.message || err));
    } finally { setBusy(false); }
  };

  return (
    <>
      {prepared.length > 0 && (
        <select value="" onChange={(ev) => fromHomebrew(ev.target.value)} style={{ ...S.sel, width: '100%', marginBottom: 4 }}
          title="Titel, Text, Sprache und Bild aus einem vorbereiteten Handout deines Homebrews übernehmen">
          <option value="">Aus Homebrew übernehmen…</option>
          {prepared.map((h) => <option key={h._localMeta?.id} value={h._localMeta?.id}>{h.name}</option>)}
        </select>
      )}
      <input value={e.title} onChange={(ev) => upd({ title: ev.target.value })} placeholder="Titel (z. B. Brief an den Wärter)" style={S.input} />
      <RichTextEditor value={e.body} onChange={(body) => upd({ body })} minHeight={90} placeholder="Text des Briefs…" />
      <div style={{ ...S.row, marginTop: 6 }}>
        <select value={e.language || ''} onChange={(ev) => upd({ language: ev.target.value || null })} style={S.sel} title="Ganzer Brief in einer Ingame-Sprache — nur lesbar, wer sie kennt">
          <option value="">Sprache: Common</option>
          {INGAME_LANGUAGES.filter((l) => l.id !== 'common').map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
        </select>
        <label style={{ ...S.act, opacity: busy ? 0.6 : 1 }}>
          {busy ? 'Lädt…' : e.imageUrl ? 'Bild ersetzen' : 'Bild…'}
          <input type="file" accept="image/*" style={{ display: 'none' }} disabled={busy} onChange={(ev) => { upload(ev.target.files?.[0]); ev.target.value = ''; }} />
        </label>
        {e.imageUrl && <button type="button" style={S.mini} onClick={() => upd({ imageUrl: null, imagePath: null, imageUrlFull: null, imageFullName: null })} title="Bild entfernen">✕</button>}
      </div>
      {e.imageUrl && <img src={e.imageUrl} alt="" style={S.thumb} />}
      <div style={S.actions}>
        <span style={S.muted}>{showing ? 'wird gerade gezeigt' : inJournal ? 'schon gezeigt · steht im Journal' : 'geheim bis zum Zeigen'}</span>
        <button type="button" style={S.act} onClick={() => setView(true)}>Ansehen</button>
        {showing
          ? <button type="button" style={S.act} onClick={() => presentHandout(null)}>Beenden</button>
          : <button type="button" style={S.actMain} onClick={() => showMarkerHandout(m.id, e.id)} disabled={!e.title && !e.body && !e.imageUrl}>Zeigen</button>}
      </div>
      {view && <HandoutOverlay entry={e} onClose={() => setView(false)} />}
    </>
  );
}

function JournalEntry({ e, upd }) {
  const journal = useVtt((s) => s.journal || []);
  const presented = useVtt((s) => s.presentedHandout);
  const [view, setView] = useState(false);
  const j = journal.find((x) => x.id === e.journalId);
  return (
    <>
      <select value={e.journalId || ''} onChange={(ev) => upd({ journalId: ev.target.value || null })} style={{ ...S.sel, width: '100%' }}>
        <option value="">Journal-Eintrag wählen…</option>
        {journal.map((x) => <option key={x.id} value={x.id}>{x.title || 'Ohne Titel'}</option>)}
      </select>
      {e.journalId && !j && <div style={S.warn}>Der verknüpfte Eintrag ist nicht mehr im Journal.</div>}
      {j && (
        <div style={S.actions}>
          <span style={S.muted}>Journal-Einträge sehen Spieler im Journal.</span>
          <button type="button" style={S.act} onClick={() => setView(true)}>Ansehen</button>
          {presented === j.id
            ? <button type="button" style={S.act} onClick={() => presentHandout(null)}>Beenden</button>
            : <button type="button" style={S.actMain} onClick={() => presentHandout(j.id)}>Zeigen</button>}
        </div>
      )}
      {view && j && <HandoutOverlay entry={j} onClose={() => setView(false)} />}
    </>
  );
}

function ItemEntry({ e, upd, edition }) {
  const party = useParty();
  const chars = useVtt((s) => s.ui.characters || {});
  const offer = useVtt((s) => s.itemOffer);
  const [mode, setMode] = useState('one');
  const [give, setGive] = useState('');
  if (!e.item) {
    return <SearchPicker load={() => loadItemIndex(edition)} placeholder="Item suchen (auch Homebrew)…"
      meta={(x) => String(x.rarity && x.rarity !== 'none' ? x.rarity : (x.type || '')).split('|')[0]}
      onPick={(x) => upd({ item: clone(x) })} />;
  }
  const it = e.item;
  const giveTo = (charId) => {
    if (!charId) return;
    const name = chars[charId]?.data?.info?.name || party.find((p) => String(p.characterId) === String(charId))?.name || 'Spieler';
    const res = applyImport((mut) => applyOwnCharacter(charId, mut),
      { type: 'item', entry: it, source: it.source || 'HB', foundEdition: edition, crossEdition: false });
    if (res?.ok) toast(`„${it.name}" an ${name} gegeben.`, 'success');
    else if (res?.reason === 'duplicate') toast(`${name} hat „${it.name}" schon.`, 'info');
    else toast(`Konnte „${it.name}" nicht geben (${res?.reason || 'Fehler'}).`);
    setGive('');
  };
  const offering = offer && offer.item?.name === it.name;
  return (
    <>
      <div style={S.itemHead}>
        <b>{it.name}</b>
        <span style={S.muted}>{[String(it.type || '').split('|')[0], it.rarity && it.rarity !== 'none' ? it.rarity : null, it.source].filter(Boolean).join(' · ')}</span>
        <button type="button" style={{ ...S.mini, marginLeft: 'auto' }} onClick={() => upd({ item: null })} title="Anderes Item wählen">ändern</button>
      </div>
      {firstText(it.entries) && <div style={S.desc}>{firstText(it.entries)}</div>}
      <input value={e.note} onChange={(ev) => upd({ note: ev.target.value })} placeholder="Notiz (z. B. unter dem Bett versteckt)" style={S.input} />
      <div style={S.actions}>
        <select value={mode} onChange={(ev) => setMode(ev.target.value)} style={S.sel} title="Einzelstück: wer zuerst nimmt · Jeder: jeder Spieler bekommt eins">
          <option value="one">Einzelstück</option>
          <option value="each">Jeder einmal</option>
        </select>
        <button type="button" style={S.actMain} onClick={() => offerItem(clone(it), { mode })}
          title={'Spieler sehen eine Karte mit „Nehmen"'}>{offering ? 'Erneut zeigen' : 'Zeigen'}</button>
        <select value={give} onChange={(ev) => giveTo(ev.target.value)} style={S.sel} title="Direkt ins Inventar legen">
          <option value="">Geben an…</option>
          {party.map((p) => <option key={p.characterId} value={p.characterId}>{p.name}</option>)}
        </select>
      </div>
    </>
  );
}

function CreatureEntry({ e, upd, edition }) {
  const sb = e.statblock;
  if (!sb) {
    return <SearchPicker load={() => loadCreatureList(edition)} placeholder="NPC / Monster suchen (auch Homebrew)…"
      meta={(x) => (crOf(x) != null ? `CR ${crOf(x)}` : '')}
      onPick={(x) => upd({ statblock: clone(x) })} />;
  }
  const place = async () => {
    const copy = clone(sb);
    await enrichLegendaryGroup(copy);
    createTokenFromStatblock(copy);
  };
  return (
    <>
      <div style={S.itemHead}>
        <b>{sb.name}</b>
        <span style={S.muted}>{[crOf(sb) != null ? `CR ${crOf(sb)}` : null, acOf(sb) != null ? `AC ${acOf(sb)}` : null, sb.hp?.average != null ? `HP ${sb.hp.average}` : null].filter(Boolean).join(' · ')}</span>
        <button type="button" style={{ ...S.mini, marginLeft: 'auto' }} onClick={() => upd({ statblock: null })} title="Anderen Statblock wählen">ändern</button>
      </div>
      <input value={e.note} onChange={(ev) => upd({ note: ev.target.value })} placeholder="Notiz (Verhalten, was er weiß, …)" style={S.input} />
      <div style={S.actions}>
        <label style={S.check}>Anzahl
          <input type="number" min={1} max={30} value={e.count} onChange={(ev) => upd({ count: Math.max(1, Number(ev.target.value) || 1) })} style={S.num} />
        </label>
        <button type="button" style={S.actMain} onClick={place} title="Danach auf ein Feld klicken; für mehrere einfach erneut">Token setzen</button>
      </div>
    </>
  );
}

// Suche über eine (lazy geladene) Liste mit Namen (auch fürs Rechtsklick-Menü).
export function SearchPicker({ load, placeholder, meta, onPick }) {
  const [list, setList] = useState(null);
  const [err, setErr] = useState(null);
  const [q, setQ] = useState('');
  const loadRef = useRef(load);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try { const data = await loadRef.current(); if (!cancelled) setList(Array.isArray(data) ? data : []); }
      catch (ex) { if (!cancelled) setErr(ex?.message || String(ex)); }
    })();
    return () => { cancelled = true; };
  }, []);
  const results = useMemo(() => {
    if (!list) return [];
    const n = q.trim().toLowerCase();
    if (!n) return [];
    return list.filter((x) => x.name?.toLowerCase().includes(n)).slice(0, 30);
  }, [list, q]);
  return (
    <>
      <input autoFocus value={q} onChange={(ev) => setQ(ev.target.value)} disabled={!list} placeholder={list ? placeholder : 'Lädt…'} style={S.input} />
      {err && <div style={S.warn}>{err}</div>}
      {results.length > 0 && (
        <div style={S.results}>
          {results.map((x, i) => (
            <div key={`${x.name}__${x.source}__${i}`} style={S.result} onClick={() => onPick(x)}>
              <span style={S.ellipsis}>{x.name}</span>
              <span style={S.muted}>{meta?.(x)}{x.source ? ` · ${x.source}` : ''}</span>
            </div>
          ))}
        </div>
      )}
      {list && q.trim() && results.length === 0 && <div style={S.muted}>Keine Treffer.</div>}
    </>
  );
}

function useParty() {
  const members = useVtt((s) => s.ui.campaignMembers);
  return useMemo(() => (members || []).filter((p) => p.characterId != null), [members]);
}

const S = {
  wrap: { position: 'absolute', zIndex: 61, width: 360, maxHeight: 'calc(100vh - 170px)', display: 'flex', flexDirection: 'column', background: 'color-mix(in srgb, var(--color-bg-elevated) 97%, transparent)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-lg,10px)', boxShadow: '0 10px 34px #000a', overflow: 'hidden' },
  head: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, padding: '8px 10px', borderBottom: '1px solid var(--color-border)', cursor: 'move', userSelect: 'none', background: 'var(--color-surface)', flexShrink: 0 },
  dot: { width: 20, height: 20, borderRadius: '50%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  x: { cursor: 'pointer', color: 'var(--color-text-muted)', fontSize: 14, padding: '0 4px' },
  near: { fontSize: 10, padding: '1px 6px', borderRadius: 8, background: 'var(--color-accent)', color: 'var(--color-bg)', whiteSpace: 'nowrap' },
  body: { padding: 10, overflowY: 'auto' },
  input: { width: '100%', boxSizing: 'border-box', padding: '5px 8px', background: 'var(--color-surface)', color: 'var(--color-text)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', marginBottom: 6, fontSize: 'var(--fs-sm)' },
  inputBare: { flex: 1, minWidth: 0, padding: '3px 4px', background: 'transparent', color: 'var(--color-text)', border: 'none', borderBottom: '1px solid transparent', fontSize: 'var(--fs-sm)' },
  sel: { padding: '3px 6px', background: 'var(--color-surface)', color: 'var(--color-text)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', fontSize: 'var(--fs-sm)' },
  num: { width: 52, padding: '2px 4px', background: 'var(--color-surface)', color: 'var(--color-text)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', textAlign: 'center' },
  pickRow: { display: 'flex', flexWrap: 'wrap', gap: 4, marginBottom: 6 },
  iconBtn: { width: 28, height: 28, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', border: '1px solid var(--color-border)', borderRadius: 6, cursor: 'pointer', padding: 0 },
  swatch: { width: 20, height: 20, borderRadius: '50%', border: '1px solid #0006', cursor: 'pointer', padding: 0, outlineOffset: 1 },
  row: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 },
  check: { display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 'var(--fs-sm)', cursor: 'pointer', marginBottom: 4 },
  pinBox: { padding: 6, marginBottom: 6, borderLeft: '2px solid var(--color-accent)', background: 'var(--color-surface)', borderRadius: 4 },
  entries: { display: 'flex', flexDirection: 'column', gap: 6, margin: '8px 0' },
  noteRow: { display: 'flex', alignItems: 'center', gap: 6, padding: '2px 4px', background: 'var(--color-surface)', borderRadius: 6 },
  card: { padding: 8, background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 8 },
  cardHead: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 },
  cardType: { fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.5, color: 'var(--color-text-muted)' },
  mini: { padding: '1px 6px', background: 'transparent', color: 'var(--color-text-muted)', border: '1px solid var(--color-border)', borderRadius: 4, cursor: 'pointer', fontSize: 11 },
  actions: { display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 6, flexWrap: 'wrap', marginTop: 4 },
  act: { padding: '3px 9px', background: 'var(--color-bg-elevated)', color: 'var(--color-text)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', cursor: 'pointer', fontSize: 'var(--fs-sm)', display: 'inline-flex', alignItems: 'center' },
  actMain: { padding: '3px 11px', background: 'var(--color-accent)', color: 'var(--color-bg)', border: '1px solid var(--color-accent)', borderRadius: 'var(--radius-md)', cursor: 'pointer', fontSize: 'var(--fs-sm)', fontWeight: 600 },
  addMain: { width: '100%', padding: 6, background: 'transparent', color: 'var(--color-accent)', border: '1px dashed var(--color-accent)', borderRadius: 'var(--radius-md)', cursor: 'pointer', fontSize: 'var(--fs-sm)' },
  addGrid: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4 },
  addBtn: { padding: '5px 6px', background: 'var(--color-surface)', color: 'var(--color-text)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', cursor: 'pointer', fontSize: 'var(--fs-sm)' },
  footer: { display: 'flex', gap: 6, marginTop: 10 },
  btn: { flex: 1, padding: 6, background: 'var(--color-surface)', color: 'var(--color-text)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', cursor: 'pointer', fontSize: 'var(--fs-sm)' },
  remove: { flex: 1, padding: 6, background: 'transparent', color: 'var(--color-danger)', border: '1px solid var(--color-danger)', borderRadius: 'var(--radius-md)', cursor: 'pointer', fontSize: 'var(--fs-sm)' },
  muted: { color: 'var(--color-text-muted)', fontSize: 11 },
  warn: { color: 'var(--color-danger)', fontSize: 11, margin: '4px 0' },
  ellipsis: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 },
  itemHead: { display: 'flex', alignItems: 'baseline', gap: 6, flexWrap: 'wrap', marginBottom: 4 },
  desc: { fontSize: 11, color: 'var(--color-text-muted)', marginBottom: 6, lineHeight: 1.4 },
  results: { maxHeight: 180, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 2 },
  result: { display: 'flex', justifyContent: 'space-between', gap: 8, padding: '4px 6px', borderRadius: 4, cursor: 'pointer', background: 'var(--color-bg-elevated)', fontSize: 'var(--fs-sm)' },
  thumb: { display: 'block', maxWidth: '100%', maxHeight: 120, borderRadius: 6, marginTop: 4, objectFit: 'contain' },
};
