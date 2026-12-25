// Kompendium (nur Spielleitung). Reiter Monster, Items, Spells, Handouts und
// Regeln — jeweils mit Suche, Filtern, Kategorien, Favoriten und Vorschau
// (CompendiumBrowser). Monster setzt man auf die Karte (Knopf oder Ziehen),
// Items und Spells gibt man einem Spieler-Charakter: ein zusätzlicher
// Inventar-/Zauber-Eintrag über applyOwnCharacter, nicht-destruktiv.
import { useEffect, useState } from 'react';
import { useVtt } from '../state/useVtt';
import { createTokenFromStatblock } from '../state/actions';
import { applyOwnCharacter } from '../sync/characterBinding';
import { loadCreatureList, loadItemIndex, loadItemTypeNames, loadRules, loadSpellList } from '../../character-builder/lib/dataLoader';
import { applyImport, parseFiveEUrl, lookupEntry, lookupEntryLive, enrichLegendaryGroup } from '../../character-builder/lib/fiveeImporter';
import { listHomebrew, invalidateHomebrewCache } from '../../homebrew/lib/homebrewStore';
import HomebrewImportDialog from '../../homebrew/components/HomebrewImportDialog';
import CompendiumBrowser from './compendium/CompendiumBrowser';
import { entryKey, flattenRules } from '../lib/compendium';
import { pushRecent } from '../lib/compendiumPrefs';
import { toast } from '../lib/toast';

const TABS = [['monster', 'Monster'], ['items', 'Items'], ['spells', 'Spells'], ['handouts', 'Handouts'], ['rules', 'Regeln']];

export default function DataPanel({ edition = '5e' }) {
  const [tab, setTab] = useState('monster');
  // Nach einem Homebrew-Import die Listen neu laden (Remount per key).
  const [rev, setRev] = useState(0);
  const [importOpen, setImportOpen] = useState(false);
  return (
    <>
      <div style={S.tabs}>
        {TABS.map(([id, label]) => (
          <button key={id} onClick={() => setTab(id)} style={{ ...S.tab, ...(tab === id ? S.tabOn : null) }}>{label}</button>
        ))}
      </div>
      <button type="button" style={S.hbBtn} onClick={() => setImportOpen(true)}
        title="NPCs, Items, Zauber und Handouts in dein Homebrew übernehmen: Homebrew-Datei, Foundry-VTT-Export oder Statblock-Text — danach hier und in Markern auswählbar">
        Homebrew importieren
      </button>
      <HomebrewImportDialog open={importOpen} edition={edition} onClose={() => setImportOpen(false)}
        onImported={(res) => { setRev((r) => r + 1); toast(res.text, res.failed.length ? 'warning' : 'success'); }} />
      <CompendiumTab key={`${tab}${rev}`} kind={tab} edition={edition} />
    </>
  );
}

// Lädt die Einträge eines Reiters und hängt die passenden Aktionen an.
function CompendiumTab({ kind, edition }) {
  const [list, setList] = useState(null);
  const [typeNames, setTypeNames] = useState(null);
  const [err, setErr] = useState(null);
  const [target, setTarget] = useState('');
  const [msg, setMsg] = useState(null);
  const members = useVtt((s) => (s.ui.campaignMembers || []).filter((m) => m.characterId != null));
  const chars = useVtt((s) => s.ui.characters || {});

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      if (kind === 'monster') return loadCreatureList(edition);
      if (kind === 'items') {
        const [items, names] = await Promise.all([loadItemIndex(edition), loadItemTypeNames(edition)]);
        if (!cancelled) setTypeNames(names);
        return items;
      }
      if (kind === 'spells') return loadSpellList(edition);
      if (kind === 'handouts') { invalidateHomebrewCache('handouts'); return listHomebrew('handouts'); }
      if (kind === 'rules') return flattenRules(await loadRules(edition));
      return [];
    };
    load().then(
      (data) => { if (!cancelled) setList(Array.isArray(data) ? data.filter((e) => e && e.name) : []); },
      (e) => { if (!cancelled) setErr(e?.message || String(e)); },
    );
    return () => { cancelled = true; };
  }, [kind, edition]);

  // ── Geben (Items/Spells) ──
  const singular = kind === 'items' ? 'item' : 'spell';
  const targetId = target || members[0]?.characterId || '';
  const targetCharId = () => {
    if (targetId == null || targetId === '') return null;
    return typeof targetId === 'string' ? (Number(targetId) || targetId) : targetId;
  };
  const whoName = (charId) => chars[charId]?.data?.info?.name
    || members.find((m) => String(m.characterId) === String(charId))?.name || 'Spieler';
  // Echt geben — dieselbe Übernahme wie beim 5e.tools-Import (Spell →
  // bekannt/wirkbar, Item → Inventar). Doppelte (Name + Quelle) werden erkannt.
  const give = (entry, foundEdition = edition, crossEdition = false) => {
    const charId = targetCharId();
    if (charId == null) { setMsg({ text: 'Kein Spieler ausgewählt.', tone: 'err' }); return; }
    const res = applyImport((mut) => applyOwnCharacter(charId, mut),
      { type: singular, entry, source: entry.source, foundEdition, crossEdition });
    if (res?.ok) { setMsg({ text: `„${entry.name}" an ${whoName(charId)} gegeben.`, tone: 'ok' }); pushRecent(kind, entryKey(entry)); }
    else if (res?.reason === 'duplicate') setMsg({ text: `„${entry.name}" hat ${whoName(charId)} schon.`, tone: 'muted' });
    else setMsg({ text: `Konnte „${entry.name}" nicht geben (${res?.reason || 'Fehler'}).`, tone: 'err' });
  };

  const msgColor = msg?.tone === 'err' ? 'var(--color-danger)' : msg?.tone === 'muted' ? 'var(--color-text-muted)' : 'var(--color-accent)';
  const renderGive = (kind === 'items' || kind === 'spells') ? (entry) => (
    <div style={S.give}>
      {members.length === 0
        ? <span style={S.muted}>Keine Spieler-Charaktere in der Campaign.</span>
        : (
          <>
            <select value={targetId} onChange={(e) => setTarget(e.target.value)} style={{ ...S.input, flex: 1 }} title="An wen">
              {members.map((m) => <option key={m.characterId} value={m.characterId}>{m.name || `Charakter ${m.characterId}`}</option>)}
            </select>
            <button type="button" style={S.giveBtn} onClick={() => give(entry)}>Geben</button>
          </>
        )}
      {msg && <div style={{ width: '100%', fontSize: 12, color: msgColor }}>{msg.text}</div>}
    </div>
  ) : null;

  const footer = (kind === 'monster' || kind === 'items' || kind === 'spells')
    ? <FiveEToolsImport kind={kind} edition={edition} onFound={kind === 'monster' ? null : give} canGive={targetCharId() != null} />
    : null;

  return (
    <CompendiumBrowser kind={kind} list={list} error={err} edition={edition} typeNames={typeNames}
      renderGive={renderGive} footer={footer} />
  );
}

// Einen einzelnen Eintrag direkt über seine 5e.tools-Adresse holen: Monster
// werden gesetzt, Items/Spells dem gewählten Spieler gegeben.
function FiveEToolsImport({ kind, edition, onFound, canGive }) {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const type = kind === 'monster' ? 'monster' : kind === 'items' ? 'item' : 'spell';
  const label = kind === 'monster' ? 'Bestiary' : kind === 'items' ? 'Item' : 'Spell';

  const run = async () => {
    const parsed = parseFiveEUrl(url);
    if (!parsed || parsed.type !== type) { setMsg({ text: `Keine gültige 5e.tools-${label}-Adresse.`, tone: 'err' }); return; }
    if (onFound && !canGive) { setMsg({ text: 'Erst einen Spieler wählen.', tone: 'err' }); return; }
    setBusy(true); setMsg({ text: 'Suche…', tone: 'muted' });
    try {
      let r = await lookupEntry({ ...parsed, currentEdition: edition });
      if (!r.found) r = await lookupEntryLive({ ...parsed, currentEdition: edition });
      if (!r.found) { setMsg({ text: 'Nicht gefunden.', tone: 'err' }); return; }
      if (onFound) { onFound(r.entry, r.foundEdition, r.crossEdition); setMsg(null); }
      else {
        await enrichLegendaryGroup(r.entry); // Lair Actions / Regionale Effekte nachladen
        createTokenFromStatblock(r.entry);
        setMsg({ text: `${r.entry.name}: Feld auf der Karte anklicken.`, tone: 'ok' });
      }
      setUrl('');
    } catch (e) { setMsg({ text: e.message || String(e), tone: 'err' }); }
    finally { setBusy(false); }
  };

  if (!open) return <button type="button" style={S.link} onClick={() => setOpen(true)}>Über 5e.tools-Adresse holen…</button>;
  const msgColor = msg?.tone === 'err' ? 'var(--color-danger)' : msg?.tone === 'ok' ? 'var(--color-accent)' : 'var(--color-text-muted)';
  return (
    <div style={{ marginTop: 4 }}>
      <div style={{ display: 'flex', gap: 4 }}>
        <input value={url} onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') run(); }}
          placeholder={`5e.tools-${label}-Adresse…`} style={{ ...S.input, flex: 1 }} />
        <button onClick={run} disabled={busy || !url.trim()} style={S.giveBtn} title={onFound ? 'Holen und dem gewählten Spieler geben' : 'Holen und auf die Karte setzen'}>Holen</button>
      </div>
      {msg && <div style={{ fontSize: 12, color: msgColor, marginTop: 4 }}>{msg.text}</div>}
    </div>
  );
}

const S = {
  tabs: { display: 'flex', gap: 3, marginBottom: 8, flexWrap: 'wrap' },
  hbBtn: { width: '100%', marginBottom: 8, padding: '4px 6px', fontSize: 11, background: 'transparent', color: 'var(--color-text-muted)', border: '1px dashed var(--color-border)', borderRadius: 'var(--radius-md)', cursor: 'pointer' },
  tab: { flex: 1, padding: '5px 4px', fontSize: 11, fontWeight: 600, background: 'var(--color-surface)', color: 'var(--color-text-muted)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', cursor: 'pointer' },
  tabOn: { background: 'var(--color-accent)', color: 'var(--color-accent-contrast)', border: '1px solid var(--color-accent)' },
  input: { width: '100%', boxSizing: 'border-box', padding: '5px 8px', background: 'var(--color-surface)', color: 'var(--color-text)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', fontSize: 'var(--fs-sm)' },
  give: { display: 'flex', gap: 4, alignItems: 'center', flexWrap: 'wrap' },
  giveBtn: { flexShrink: 0, padding: '4px 10px', fontSize: 12, fontWeight: 600, background: 'var(--color-accent)', color: 'var(--color-accent-contrast)', border: 'none', borderRadius: 'var(--radius-md)', cursor: 'pointer' },
  link: { alignSelf: 'flex-start', marginTop: 4, background: 'none', border: 'none', padding: 0, color: 'var(--color-text-muted)', fontSize: 11, cursor: 'pointer', textDecoration: 'underline' },
  muted: { color: 'var(--color-text-muted)', fontSize: 'var(--fs-sm)' },
};
