// Foundry-style right-click menu on a token: toggle conditions (shown in token
// corners) and change HP by typing a number + Enter (negative = damage).
// Die Spielleitung kann von hier auch Items geben, Würfe anfordern, das Token
// in den Kampf nehmen und NPCs verdoppeln.
// Permissions: the token owner or the DM.
import { useEffect, useRef, useState } from 'react';
import { useVtt, useIsDM, useSession } from '../state/useVtt';
import { toggleCondition, applyHpDelta, updateToken, removeToken, selectToken, setHoverToken, addToken, addToCombat, setInitiative, setRollRequest, giveItem, focusToken } from '../state/actions';
import { getState } from '../state/store';
import { SearchPicker } from './MarkerPanel';
import { loadItemIndex } from '../../character-builder/lib/dataLoader';
import { ABILITY_KEYS } from '../../character-builder/lib/sheetUtils';
import { toast } from '../lib/toast';
import { CONDITIONS, DEFAULT_LIGHT, DISPOSITIONS } from '../lib/constants';
import { useLightPresets } from '../lib/presets';
import { openSheetPopout } from '../../character-builder/lib/sheetPopout';
import { uploadHandoutImage } from '../lib/mapStorage';
import Icon from './Icon';

const clone = (x) => JSON.parse(JSON.stringify(x));
const itemMeta = (x) => String(x.rarity && x.rarity !== 'none' ? x.rarity : (x.type || '')).split('|')[0];

export default function TokenContextMenu({ tokenId, x, y, onClose, edition = '5e' }) {
  const token = useVtt((s) => s.tokens[tokenId]);
  const isDM = useIsDM();
  const session = useSession();
  const members = useVtt((s) => s.ui.campaignMembers || []);
  const [hpInput, setHpInput] = useState('');
  const [lightFt, setLightFt] = useState('');
  const [auraFt, setAuraFt] = useState('');
  const [auraColor, setAuraColor] = useState('#6c8cff');
  const [tab, setTab] = useState('main');
  const [uploading, setUploading] = useState(false);
  // Spielleitung: Item geben / Wurf anfordern (klappt im Menü auf)
  const [giving, setGiving] = useState(false);
  const [asking, setAsking] = useState(null); // { ability, kind, dc }
  const initiative = useVtt((s) => s.initiative);
  const readOnly = useVtt((s) => !!s.session.readOnly);
  const selectedTokenId = useVtt((s) => s.ui.selectedTokenId);
  const lightPresets = useLightPresets();
  const ref = useRef(null);
  const fileRef = useRef(null);
  // Draggable position — leicht NEBEN dem Cursor öffnen (nicht direkt darunter),
  // damit man sieht, wo man geklickt hat.
  const [pos, setPos] = useState({ x: x + 18, y: y + 12 });
  const dragRef = useRef(null);

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Drag the menu by its header.
  useEffect(() => {
    const move = (e) => {
      if (!dragRef.current) return;
      setPos({ x: e.clientX - dragRef.current.dx, y: e.clientY - dragRef.current.dy });
    };
    const up = () => { dragRef.current = null; };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    return () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
  }, []);
  const startDrag = (e) => { dragRef.current = { dx: e.clientX - pos.x, dy: e.clientY - pos.y }; };

  // Hovering the menu highlights its token on the map (coupling); clear on unmount.
  useEffect(() => () => setHoverToken(null), []);

  if (!token) return null;
  const mayEdit = isDM || (token.kind === 'player' && token.ownerId === session.userId);
  if (!mayEdit) return null;

  const applyHp = () => {
    const delta = parseInt(hpInput, 10);
    if (!Number.isNaN(delta)) applyHpDelta(tokenId, delta, token);
    setHpInput('');
  };

  const addAura = () => {
    const n = parseInt(auraFt, 10);
    if (Number.isNaN(n) || n <= 0) return;
    updateToken(tokenId, { auras: [...(token.auras || []), { id: 'aura_' + Math.random().toString(36).slice(2, 8), radiusFt: n, color: auraColor }] });
    setAuraFt('');
  };
  const removeAura = (id) => updateToken(tokenId, { auras: (token.auras || []).filter((a) => a.id !== id) });

  // DM grants/revokes player control of a token. 'all' = every player. When the
  // result is exactly ONE specific player, the token adopts that player's colour
  // automatically (so followers/pets read as belonging to them).
  const toggleController = (who) => {
    const cur = token.controllers || [];
    const next = cur.includes(who) ? cur.filter((x) => x !== who) : [...cur, who];
    const patch = { controllers: next };
    const single = next.filter((x) => x !== 'all');
    if (!next.includes('all') && single.length === 1) {
      const m = members.find((mm) => mm.userId === single[0]);
      if (m?.color) patch.color = m.color;
    }
    updateToken(tokenId, patch);
  };

  // DM grants/revokes a single player's sight of this invisible token.
  const toggleVisibleTo = (uid) => {
    if (!uid) return;
    const cur = token.visibleTo || [];
    const next = cur.includes(uid) ? cur.filter((x) => x !== uid) : [...cur, uid];
    updateToken(tokenId, { visibleTo: next });
  };

  // Custom light radius (ft). 0 / empty turns the light off; otherwise dim =
  // entered value, bright = half. Keeps the current color if one is set.
  const applyLightFt = () => {
    const dimFt = parseInt(lightFt, 10);
    if (Number.isNaN(dimFt) || dimFt <= 0) { updateToken(tokenId, { light: null }); }
    else updateToken(tokenId, { light: { brightFt: Math.round(dimFt / 2), dimFt, color: token.light?.color || DEFAULT_LIGHT.color } });
    setLightFt('');
  };

  // Upload a custom portrait for this token (e.g. an NPC with no image, or to
  // replace a broken 5etools URL). Reuses the vtt-maps bucket handout path.
  const uploadImage = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !session.campaignId) return;
    setUploading(true);
    try {
      const { imageUrl } = await uploadHandoutImage(session.campaignId, file);
      updateToken(tokenId, { imageUrl });
    } catch (err) {
      console.error('Token-Bild Upload fehlgeschlagen', err);
    } finally {
      setUploading(false);
    }
  };

  // Open the character sheet popout next to the VTT (Foundry-style overlay).
  // The owner gets their editable sheet; the GM opens the read-only GM sheet.
  const openSheet = () => {
    const route = isDM && token.ownerId !== session.userId
      ? `#/campaign/${session.campaignId}/character/${token.characterId}`
      : undefined;
    openSheetPopout(token.characterId, { route });
    onClose();
  };

  // ---- Spielleitung: schnelle Aktionen ----
  const charName = token.characterId != null ? (members.find((m) => String(m.characterId) === String(token.characterId))?.name || token.name) : token.name;
  const inFight = !!(initiative?.order || []).some((o) => o.tokenId === tokenId);
  const toggleFight = () => {
    const init = getState().initiative;
    if (!inFight) { addToCombat([tokenId], getState().tokens); return; }
    const order = (init?.order || []).filter((o) => o.tokenId !== tokenId);
    const at = (init?.order || []).findIndex((o) => o.tokenId === tokenId);
    let activeIndex = init?.activeIndex || 0;
    if (at >= 0 && at < activeIndex) activeIndex -= 1;
    if (activeIndex >= order.length) activeIndex = 0;
    setInitiative({ ...init, order, activeIndex });
  };
  const copyNpc = () => {
    const s = getState();
    const map = s.maps[token.mapId];
    const step = (map?.grid?.sizeX || map?.grid?.size || 70) * (token.sizeCells || 1);
    // eslint-disable-next-line no-unused-vars
    const { id: _id, ...rest } = token;
    const id = addToken({ ...clone(rest), x: token.x + step, y: token.y, hp: token.hpMax ?? token.hp, conditions: [], auras: [] });
    if (id) selectToken(id);
  };
  const give = (item) => {
    giveItem(clone(item), [token.characterId]);
    toast(`„${item.name}" an ${charName} gegeben — landet im Inventar, sobald ${charName} am Tisch ist.`, 'success');
    setGiving(false);
  };
  const sendRoll = () => {
    if (!asking) return;
    setRollRequest({ id: 'req_' + Math.random().toString(36).slice(2, 8), characterIds: [token.characterId], ability: asking.ability, kind: asking.kind, skill: null, dc: parseInt(asking.dc, 10) || null, ts: Date.now() });
    toast(`Wurf bei ${charName} angefordert, Ergebnis im Roll-Log.`, 'info');
    setAsking(null);
  };

  // keep menu on-screen (it scrolls if taller than the viewport)
  const left = Math.min(pos.x, window.innerWidth - 260);
  const top = Math.max(8, Math.min(pos.y, window.innerHeight - 140));
  const isSelected = selectedTokenId === tokenId;

  const tabs = [
    { id: 'main', label: 'Aktionen' },
    { id: 'cond', label: 'Conditions' },
    ...(isDM ? [{ id: 'dm', label: 'DM' }] : []),
  ];
  const activeTab = tabs.some((t) => t.id === tab) ? tab : 'main';

  return (
    <div ref={ref} style={{ ...S.menu, left, top, ...(isSelected ? S.menuSelected : null) }}
      onClick={(e) => { e.stopPropagation(); selectToken(tokenId); }}
      onMouseEnter={() => setHoverToken(tokenId)} onMouseLeave={() => setHoverToken(null)}>
      <div style={S.header} onMouseDown={startDrag} title="Ziehen zum Verschieben">
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', cursor: 'grab' }}>{token.name}</span>
        <span style={{ cursor: 'pointer', color: 'var(--color-text-muted)' }} onClick={(e) => { e.stopPropagation(); onClose(); }}>✕</span>
      </div>
      <div style={S.tabs}>
        {tabs.map((t) => (
          <button key={t.id} onClick={() => setTab(t.id)} style={{ ...S.tab, ...(activeTab === t.id ? S.tabActive : null) }}>{t.label}</button>
        ))}
      </div>

      {activeTab === 'main' && (
        <>
          {token.characterId != null && (
            <button style={S.sheet} onClick={openSheet}><Icon src="/Assets/vtt/sheet.svg" emoji="📋" size={14} /> Sheet öffnen</button>
          )}
          {isDM && !readOnly && (
            <div style={S.quick}>
              {token.characterId != null && <button style={{ ...S.qBtn, ...(giving ? S.lightOn : null) }} onClick={() => { setGiving((v) => !v); setAsking(null); }} title="Direkt ins Inventar dieses Charakters">Item geben…</button>}
              {token.characterId != null && <button style={{ ...S.qBtn, ...(asking ? S.lightOn : null) }} onClick={() => { setAsking((a) => (a ? null : { ability: 'dex', kind: 'check', dc: '' })); setGiving(false); }}>Wurf anfordern…</button>}
              <button style={S.qBtn} onClick={toggleFight}>{inFight ? 'Aus dem Kampf' : 'In den Kampf'}</button>
              {token.characterId == null && <button style={S.qBtn} onClick={copyNpc} title="Gleiches Token ein Feld daneben (volle HP)">Kopie daneben</button>}
              <button style={S.qBtn} onClick={() => focusToken(tokenId)}>Hinschauen</button>
            </div>
          )}
          {isDM && !readOnly && giving && (
            <div style={S.section}>
              <div style={S.label}>Item für {charName}</div>
              <SearchPicker load={() => loadItemIndex(edition)} placeholder="Item suchen (auch Homebrew)…" meta={itemMeta} onPick={give} />
              <div style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>Landet im Inventar, sobald der Spieler am Tisch ist.</div>
            </div>
          )}
          {isDM && !readOnly && asking && (
            <div style={S.section}>
              <div style={S.label}>Wurf von {charName}</div>
              <div style={{ display: 'flex', gap: 3, flexWrap: 'wrap', marginBottom: 4 }}>
                {ABILITY_KEYS.map((k) => (
                  <button key={k} onClick={() => setAsking({ ...asking, ability: k })} style={{ ...S.lightBtn, padding: '4px 6px', ...(asking.ability === k ? S.lightOn : null) }}>{k.toUpperCase()}</button>
                ))}
              </div>
              <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                {[['check', 'Check'], ['save', 'Save']].map(([v, l]) => (
                  <button key={v} onClick={() => setAsking({ ...asking, kind: v })} style={{ ...S.size, ...(asking.kind === v ? S.sizeActive : null) }}>{l}</button>
                ))}
                <input type="number" min="1" placeholder="DC" value={asking.dc} onChange={(e) => setAsking({ ...asking, dc: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') sendRoll(); }} style={{ ...S.hpInput, width: 56, flex: 'none' }} />
                <button style={S.apply} onClick={sendRoll} title="Anfordern">↵</button>
              </div>
            </div>
          )}
          <input ref={fileRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={uploadImage} />
          <button style={S.sheet} disabled={uploading} onClick={() => fileRef.current?.click()}>
            🖼 {uploading ? 'Lädt…' : (token.imageUrl ? 'Bild ersetzen' : 'Bild hochladen')}
          </button>
          {token.hp != null && (
            <div style={S.section}>
              <div style={S.label}>HP: {token.hp}{token.hpMax ? ` / ${token.hpMax}` : ''}</div>
              <div style={{ display: 'flex', gap: 6 }}>
                <input autoFocus type="number" placeholder="+5 / -7" value={hpInput}
                  onChange={(e) => setHpInput(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') applyHp(); }} style={S.hpInput} />
                <button style={S.apply} onClick={applyHp}>↵</button>
              </div>
            </div>
          )}
          <div style={S.section}>
            <div style={S.label}>Licht{token.light && !token.light.preset ? ` (${token.light.dimFt} ft)` : ''}</div>
            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
              <button style={{ ...S.lightBtn, ...(!token.light ? S.lightOn : null) }} onClick={() => updateToken(tokenId, { light: null })}>Aus</button>
              {lightPresets.map((p) => (
                <button key={p.id} style={{ ...S.lightBtn, ...(token.light?.preset === p.id ? S.lightOn : null) }}
                  onClick={() => updateToken(tokenId, { light: { preset: p.id, brightFt: p.brightFt, dimFt: p.dimFt, color: p.color, icon: p.icon || null } })} title={`${p.brightFt}/${p.dimFt} ft`}>
                  {p.icon ? <Icon src={p.icon} emoji="🔦" size={14} /> : null} {p.label}
                </button>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
              <input type="number" min="0" placeholder="eigene ft" value={lightFt}
                onChange={(e) => setLightFt(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') applyLightFt(); }} style={S.hpInput} />
              <button style={S.apply} onClick={applyLightFt} title="Eigene Reichweite setzen">↵</button>
            </div>
          </div>
          <div style={S.section}>
            <div style={S.label}>Umkreis (ft)</div>
            <div style={{ display: 'flex', gap: 6 }}>
              <input type="number" min="1" placeholder="ft" value={auraFt} onChange={(e) => setAuraFt(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') addAura(); }} style={S.hpInput} />
              <input type="color" value={auraColor} onChange={(e) => setAuraColor(e.target.value)} title="Farbe" style={{ width: 30, height: 28, border: 'none', background: 'none', cursor: 'pointer', padding: 0 }} />
              <button style={S.apply} onClick={addAura} title="Umkreis hinzufügen">+</button>
            </div>
            {(token.auras || []).map((a) => (
              <div key={a.id} style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4, fontSize: 'var(--fs-sm)' }}>
                <span style={{ width: 10, height: 10, borderRadius: '50%', background: a.color, flexShrink: 0 }} />
                <span style={{ flex: 1 }}>{a.radiusFt} ft</span>
                <span style={{ cursor: 'pointer', color: 'var(--color-text-muted)' }} onClick={() => removeAura(a.id)}>✕</span>
              </div>
            ))}
          </div>
        </>
      )}

      {activeTab === 'cond' && (
        <>
          <div style={S.section}>
            <div style={S.condGrid}>
              {CONDITIONS.map((c) => {
                const on = token.conditions.includes(c.id);
                return (
                  <button key={c.id} title={c.label} onClick={() => toggleCondition(tokenId, c.id, token)}
                    style={{ ...S.cond, ...(on ? { background: c.color, border: `1px solid ${c.color}`, color: '#fff' } : null) }}>
                    <img src={c.icon} alt={c.label} style={{ width: 26, height: 26 }} />
                  </button>
                );
              })}
            </div>
          </div>
          {isDM && token.conditions.includes('invisible') && (
            <div style={S.section}>
              <div style={S.label}>Unsichtbar — sichtbar für</div>
              {members.length === 0 ? (
                <div style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>Keine Spieler in der Campaign.</div>
              ) : members.map((m) => {
                const on = (token.visibleTo || []).includes(m.userId);
                return (
                  <label key={m.userId || m.characterId} style={S.visRow}>
                    <input type="checkbox" checked={on} disabled={!m.userId} onChange={() => toggleVisibleTo(m.userId)} />
                    <span>{m.name}</span>
                  </label>
                );
              })}
            </div>
          )}
        </>
      )}

      {activeTab === 'dm' && isDM && (
        <>
          <div style={S.section}>
            <div style={S.label}>Disposition (Ringfarbe)</div>
            <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
              {DISPOSITIONS.map((d) => (
                <button key={d.id} title={d.label} onClick={() => updateToken(tokenId, { color: d.color })}
                  style={{ ...S.disp, background: d.color, outline: token.color === d.color ? '2px solid #fff' : 'none' }} />
              ))}
              <input type="color" value={token.color || '#888888'} onChange={(e) => updateToken(tokenId, { color: e.target.value })}
                title="Eigene Farbe" style={{ width: 28, height: 24, background: 'none', border: 'none', cursor: 'pointer', padding: 0, marginLeft: 'auto' }} />
            </div>
          </div>
          <div style={S.section}>
            <div style={S.label}>Größe</div>
            <div style={{ display: 'flex', gap: 4 }}>
              {[1, 2, 3].map((sz) => (
                <button key={sz} onClick={() => updateToken(tokenId, { sizeCells: sz })}
                  style={{ ...S.size, ...(token.sizeCells === sz ? S.sizeActive : null) }}>{sz}×{sz}</button>
              ))}
            </div>
            {token.ownerId && (
              <button style={S.sheet} title="Erkundete Bereiche (Memory/Fog) dieses Spielers zurücksetzen"
                onClick={() => { updateToken(tokenId, { sightResetAt: Date.now() }); onClose(); }}>
                👁 Sicht zurücksetzen
              </button>
            )}
          </div>
          <div style={S.section}>
            <div style={S.label} title="Blut-Overlay für dieses Token: Auto folgt der Karteneinstellung.">🩸 Blut-Overlay</div>
            <div style={{ display: 'flex', gap: 4 }}>
              {[{ v: null, l: 'Auto' }, { v: 'on', l: 'An' }, { v: 'off', l: 'Aus' }].map((o) => (
                <button key={o.l} onClick={() => updateToken(tokenId, { bloodied: o.v })}
                  style={{ ...S.size, ...((token.bloodied ?? null) === o.v ? S.sizeActive : null) }}>{o.l}</button>
              ))}
            </div>
          </div>
          <div style={S.section}>
            <div style={S.label} title="Beim Kampfstart: Auto = automatisch im 3D-Tray würfeln; Selbst = du gibst die Initiative selbst ein/würfelst.">Initiative</div>
            <div style={{ display: 'flex', gap: 4 }}>
              {[{ v: 'auto', l: 'Auto würfeln' }, { v: 'manual', l: 'Selbst' }].map((o) => (
                <button key={o.v} onClick={() => updateToken(tokenId, { combat: { ...(token.combat || {}), initMode: o.v } })}
                  style={{ ...S.size, ...((token.combat?.initMode || 'auto') === o.v ? S.sizeActive : null) }}>{o.l}</button>
              ))}
            </div>
          </div>
          <div style={S.section}>
            <div style={S.label}>Kontrolle (Spieler dürfen dieses Token steuern & durch es sehen)</div>
            <label style={S.visRow}>
              <input type="checkbox" checked={(token.controllers || []).includes('all')} onChange={() => toggleController('all')} />
              <span>Alle Spieler</span>
            </label>
            {members.filter((m) => m.userId).map((m) => (
              <label key={m.userId} style={S.visRow}>
                <input type="checkbox" checked={(token.controllers || []).includes(m.userId)} onChange={() => toggleController(m.userId)} />
                <span>{m.name}</span>
              </label>
            ))}
          </div>
          <div style={S.section}>
            <div style={S.label} title="Bei „einsehbaren“ Loop-Wänden: Innen = Wände begrenzen normal; Außen = man sieht hinein. Wechselt automatisch beim Durchqueren.">Loop-Position</div>
            <div style={{ display: 'flex', gap: 4 }}>
              {[{ v: null, l: 'Auto' }, { v: true, l: 'Innen' }, { v: false, l: 'Außen' }].map((o) => (
                <button key={o.l} onClick={() => updateToken(tokenId, { inside: o.v })}
                  style={{ ...S.size, ...((token.inside ?? null) === o.v ? S.sizeActive : null) }}>{o.l}</button>
              ))}
            </div>
            <button style={S.remove} onClick={() => { removeToken(tokenId); onClose(); }}>Token entfernen</button>
          </div>
        </>
      )}
    </div>
  );
}

const S = {
  menu: { position: 'fixed', width: 260, background: 'var(--color-bg-elevated)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-lg)', boxShadow: '0 8px 30px #000a', zIndex: 1000, padding: 10 },
  menuSelected: { border: '1px solid var(--color-accent)', boxShadow: '0 8px 30px #000a, 0 0 0 1px var(--color-accent), 0 0 14px -3px var(--color-accent)' },
  header: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, fontWeight: 700, marginBottom: 8 },
  tabs: { display: 'flex', gap: 4, marginBottom: 8 },
  tab: { flex: 1, padding: '4px 6px', fontSize: 11, fontWeight: 600, background: 'var(--color-surface)', color: 'var(--color-text-muted)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', cursor: 'pointer' },
  tabActive: { background: 'var(--color-accent)', color: 'var(--color-accent-contrast)', border: '1px solid var(--color-accent)' },
  sheet: { width: '100%', marginBottom: 4, padding: '6px', background: 'var(--color-surface)', color: 'var(--color-text)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', cursor: 'pointer', fontSize: 'var(--fs-sm)' },
  visRow: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 'var(--fs-sm)', padding: '2px 0', cursor: 'pointer' },
  disp: { width: 26, height: 22, borderRadius: 'var(--radius-md)', border: '1px solid #0008', cursor: 'pointer' },
  section: { borderTop: '1px solid var(--color-border)', paddingTop: 8, marginTop: 8 },
  label: { fontSize: 'var(--fs-sm)', color: 'var(--color-text-muted)', marginBottom: 6 },
  hpInput: { flex: 1, padding: '6px 8px', background: 'var(--color-surface)', color: 'var(--color-text)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)' },
  apply: { padding: '0 12px', background: 'var(--color-accent)', color: 'var(--color-accent-contrast)', border: 'none', borderRadius: 'var(--radius-md)', cursor: 'pointer', fontWeight: 700 },
  lightBtn: { display: 'inline-flex', alignItems: 'center', gap: 4, padding: '5px 8px', background: 'var(--color-surface)', color: 'var(--color-text)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', cursor: 'pointer', fontSize: 'var(--fs-sm)' },
  lightOn: { border: '1px solid var(--color-accent)', background: 'color-mix(in srgb, var(--color-accent) 18%, transparent)', color: 'var(--color-accent)' },
  condGrid: { display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 4 },
  cond: { aspectRatio: '1', display: 'grid', placeItems: 'center', background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', cursor: 'pointer' },
  size: { flex: 1, padding: '5px 0', background: 'var(--color-surface)', color: 'var(--color-text)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', cursor: 'pointer', fontSize: 'var(--fs-sm)' },
  sizeActive: { background: 'var(--color-accent)', color: 'var(--color-accent-contrast)', border: '1px solid var(--color-accent)' },
  quick: { display: 'flex', flexWrap: 'wrap', gap: 4, marginBottom: 6 },
  qBtn: { padding: '4px 8px', background: 'var(--color-surface)', color: 'var(--color-text)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', cursor: 'pointer', fontSize: 'var(--fs-sm)' },
  remove: { width: '100%', marginTop: 8, padding: '6px', background: 'transparent', color: 'var(--color-danger)', border: '1px solid var(--color-danger)', borderRadius: 'var(--radius-md)', cursor: 'pointer', fontSize: 'var(--fs-sm)' },
};
