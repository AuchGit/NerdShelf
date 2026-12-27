// Map library. DM imports maps (compressed → WebP), activates one for the table
// (synced to all), and toggles which maps appear in the players' navigation.
// Players get a navigation list of the DM-exposed maps — the active map is
// always pinned at the top — and can browse them locally.
import { useRef, useState } from 'react';
import { Button } from '../../../../shared/ui';
import SharedMapsPanel from './DemoMapsPanel';
import { useVtt, useIsDM } from '../state/useVtt';
import { addMap, setActiveMap, setViewedMap, viewMapLocally, setMapPlayerVisible, addWalls, addLights, removeMap, updateMap } from '../state/actions';
import { importMapImage } from '../lib/mapImage';
import { parseUvtt } from '../lib/uvtt';
import { isNsMap, parseZiel } from '../lib/nsMap';
import { importNsMap, replaceNsMap } from '../lib/nsMapImport';
import { handMapToClaude } from '../lib/claudeMaps';
import { getState } from '../state/store';
import { toast } from '../lib/toast';
import { uploadMapImage, uploadMapToRelay, saveMapOriginalLocal } from '../lib/mapStorage';
import { getConnectionMode, getRelayUrl } from '../lib/vttPrefs';
import { persistMapDurable } from '../lib/persistMap';
import { claudeAvailable, useClaudeInbox, readClaudeInbox, markClaudeInboxDone } from '../../../../shared/claude/claudeBridge';
import { useContextMenu } from './useContextMenu';

export default function MapManager() {
  const isDM = useIsDM();
  const maps = useVtt((s) => Object.values(s.maps));
  const activeMapId = useVtt((s) => s.activeMapId);
  const viewedMapId = useVtt((s) => s.ui.viewedMapId);
  const campaignId = useVtt((s) => s.session.campaignId);
  const readOnly = useVtt((s) => !!s.session.readOnly);
  const fileRef = useRef(null);
  const uvttRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [menu, openMenu] = useContextMenu();
  const [err, setErr] = useState(null);
  const [progress, setProgress] = useState(null);
  // Karten, die Claude in den Eingang gelegt hat (nur Desktop-App). Dateien mit
  // Ziel „diese Kampagne" übernimmt der Spieltisch von selbst (claudeMaps.js).
  const claudeMaps = useClaudeInbox('.nsmap').filter((f) => f.ziel?.kampagne !== campaignId);

  const onPick = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true); setErr(null);
    try {
      // Kompression (langsamster Schritt: WebP-Encode) und Original-Speichern
      // laufen PARALLEL — der Original-Name hasht die Originaldatei selbst,
      // damit er nicht auf das Kompressions-Ergebnis warten muss.
      const [{ blob, hash, width, height, origWidth, origHeight, bytes }, imageFullName] = await Promise.all([
        importMapImage(file),
        (async () => {
          const buf = await file.arrayBuffer();
          const digest = await crypto.subtle.digest('SHA-256', buf);
          const ohash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
          const ext = (file.name.split('.').pop() || 'png').toLowerCase();
          // ALWAYS keep the UNTOUCHED original in the relay's local maps dir
          // (desktop) so a direct connection later serves it full-res.
          return saveMapOriginalLocal(`${ohash}.${ext}`, file);
        })(),
      ]);
      const { imagePath, imageUrl } = await uploadMapImage(campaignId, blob, hash).catch((e4) => {
        throw new Error('Online-Upload fehlgeschlagen: ' + (e4?.message || e4));
      });
      // If we're already hosting, also PUT it now so an in-progress session gets
      // it immediately (otherwise it's there for the next host start).
      if (imageFullName && getConnectionMode() === 'relay' && getRelayUrl()) {
        try { await uploadMapToRelay(getRelayUrl(), imageFullName, file); } catch (e3) { console.warn('[vtt] relay map PUT failed', e3?.message); }
      }
      // origWidth/origHeight travel inside the grid jsonb (no schema change):
      // the calibration UI needs them so "72 dpi" typed from the ORIGINAL's
      // resolution converts onto the compressed map correctly.
      const id = addMap({ name: file.name.replace(/\.[^.]+$/, ''), imageUrl, imageFullName, imagePath, width, height, grid: { origWidth, origHeight } });
      setActiveMap(id);
      await persistMapDurable(id, campaignId); // garantiert in Supabase, überlebt Schließen/Relay-Only
      console.log(`[vtt] map uploaded: ${width}×${height}, ${(bytes / 1024).toFixed(0)} KB${imageFullName ? ' (+ full-res original kept for direct connection)' : ''}`);
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setBusy(false);
    }
  };

  // .nsmap einspielen (Datei oder Eingang von Claude). true = importiert.
  const runNsMapImport = async (data) => {
    try {
      // Überarbeitete Fassung einer Karte dieser Kampagne (Export „An Claude")?
      // Dann anbieten, die vorhandene Karte zu ersetzen statt eine neue anzulegen.
      const ziel = parseZiel(data.ziel);
      const target = ziel?.karte && (!ziel.kampagne || ziel.kampagne === campaignId) ? getState().maps[ziel.karte] : null;
      const replace = !!target && window.confirm(`Diese Datei ist eine Fassung der Karte „${target.name}".\n\nOK: Karte ersetzen (Wände, Lichter, Ebenen und Marker kommen neu; Tokens, aufgedeckter Nebel und Journal bleiben).\nAbbrechen: als neue Karte anlegen.`);
      const { warnings, counts } = replace
        ? await replaceNsMap(data, campaignId, target.id, setProgress)
        : await importNsMap(data, campaignId, setProgress);
      toast(`Karte ${replace ? 'ersetzt' : 'importiert'}: ${counts.levels} Ebene(n), ${counts.walls} Wandstücke, ${counts.lights} Lichter, ${counts.transitions} Übergangsfelder${counts.markers ? `, ${counts.markers} DM-Marker` : ''}${counts.tokens ? `, ${counts.tokens} Figuren aufgestellt` : ''}${counts.homebrew ? `, ${counts.homebrew} Homebrew-Einträge` : ''}.`, 'success');
      if (warnings.length) {
        console.warn('[vtt] nsmap warnings', warnings);
        setErr(`Importiert, mit ${warnings.length} Hinweis(en):\n${warnings.slice(0, 5).join('\n')}${warnings.length > 5 ? '\n…' : ''}`);
      }
      return true;
    } catch (e2) {
      setErr('Import fehlgeschlagen:\n' + e2.message);
      return false;
    } finally {
      setBusy(false); setProgress(null);
    }
  };

  // Karte für Claude bereitlegen (Datei + Vorschaubilder im Claude-Ordner) und
  // einen Auftrag zum Einfügen in die Zwischenablage legen.
  const giveToClaude = async (m) => {
    setBusy(true); setErr(null); setProgress('Bereite für Claude vor…');
    try {
      const res = await handMapToClaude(m.id);
      const failed = res.bilder.filter((b) => b.fehler);
      toast(res.copied
        ? `„${m.name}" liegt für Claude bereit. Der Auftrag ist kopiert: in Claude einfügen und dazuschreiben, was sich ändern soll.`
        : `„${m.name}" liegt für Claude bereit. Sag Claude: „Bearbeite die Karte ${m.name}" und was sich ändern soll.`, 'success');
      if (failed.length) setErr(`Vorschau nicht erstellt: ${failed.map((b) => `${b.ebene} (${b.fehler})`).join(', ')}`);
    } catch (e2) {
      setErr(`Bereitlegen für Claude fehlgeschlagen: ${e2?.message || e2}`);
    } finally {
      setBusy(false); setProgress(null);
    }
  };

  const importFromClaude = async (name) => {
    setBusy(true); setErr(null);
    let data;
    try { data = JSON.parse(await readClaudeInbox(name)); }
    catch (e2) { setErr(`${name} konnte nicht gelesen werden: ${e2?.message || e2}`); setBusy(false); return; }
    if (!isNsMap(data)) { setErr(`${name} ist keine NerdShelf-Kartendatei.`); setBusy(false); return; }
    if (await runNsMapImport(data)) await markClaudeInboxDone(name);
  };

  const onPickUvtt = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true); setErr(null);
    let data;
    try { data = JSON.parse(await file.text()); }
    catch { setErr('Kartendatei konnte nicht gelesen werden (kein gültiges JSON).'); setBusy(false); return; }
    // NerdShelf-Kartendatei: komplettes Setup inkl. Ebenen, Fenster, Übergänge.
    if (isNsMap(data)) {
      await runNsMapImport(data);
      return;
    }
    try {
      const { name, blob, hash, width, height, gridSize, walls, lights } = await parseUvtt(file, data);
      const { imagePath, imageUrl } = await uploadMapImage(campaignId, blob, hash);
      const id = addMap({ name, imageUrl, imagePath, width, height, grid: { size: gridSize } });
      setActiveMap(id);
      await persistMapDurable(id, campaignId);
      const n = addWalls(id, walls);
      const nl = lights?.length ? addLights(id, lights) : 0;
      console.log(`[vtt] UVTT imported: ${width}×${height}, grid ${Math.round(gridSize)}px, ${n} wall segments, ${nl} lights`);
    } catch (e2) {
      setErr('UVTT-Import fehlgeschlagen: ' + e2.message);
    } finally {
      setBusy(false);
    }
  };

  // ---- Abgeschlossene Kampagne: alle Karten ansehen (lokal, ändert nichts) ----
  if (readOnly) {
    return (
      <>
        {maps.length === 0 && <p style={S.muted}>Diese Kampagne hat keine Karten.</p>}
        <p style={S.muted}>Abgeschlossen: Du kannst jede Karte ansehen. Am Tisch ändert sich dadurch nichts.</p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {[...maps].sort((a, b) => String(a.name).localeCompare(String(b.name), 'de')).map((m) => (
            <button key={m.id} onClick={() => viewMapLocally(m.id)}
              style={{ ...S.item, ...(m.id === activeMapId ? S.itemActive : null) }}>
              <span style={S.name}>{m.name}</span>
              {m.id === activeMapId && <span style={{ fontSize: 11 }}>● angezeigt</span>}
            </button>
          ))}
        </div>
      </>
    );
  }

  // ---- Player navigation: active first, then other exposed maps ----
  if (!isDM) {
    const nav = maps
      .filter((m) => m.id === activeMapId || m.playerVisible)
      .sort((a, b) => (a.id === activeMapId ? -1 : b.id === activeMapId ? 1 : 0));
    const current = viewedMapId || activeMapId;
    return (
      <>
        {nav.length === 0 && <p style={S.muted}>Der DM hat noch keine Map geöffnet.</p>}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {nav.map((m) => (
            <button key={m.id}
              onClick={() => setViewedMap(m.id === activeMapId ? null : m.id)}
              style={{ ...S.item, ...(m.id === current ? S.itemActive : null) }}>
              <span style={S.name}>{m.name}</span>
              {m.id === activeMapId && <span style={{ fontSize: 11 }}>● aktiv</span>}
            </button>
          ))}
        </div>
      </>
    );
  }

  return (
    <>
      <input ref={fileRef} type="file" accept="image/*" hidden onChange={onPick} />
      <input ref={uvttRef} type="file" accept=".nsmap,.uvtt,.dd2vtt,.df2vtt,.json,application/json" hidden onChange={onPickUvtt} />
      <div style={{ display: 'flex', gap: 6 }}>
        <Button size="sm" fullWidth disabled={busy} onClick={() => fileRef.current?.click()}>
          {busy ? (progress || 'Importiere… (große Bilder brauchen einen Moment)') : '+ Bild-Map'}
        </Button>
        <Button size="sm" variant="secondary" fullWidth disabled={busy} onClick={() => uvttRef.current?.click()}
          title="NerdShelf-Kartendatei (.nsmap) mit komplettem Setup — Ebenen, Wände, Türen, Fenster, Lichter, Treppen/Leitern/Portale — oder Universal VTT (.uvtt/.dd2vtt)">
          + Kartendatei
        </Button>
      </div>
      {claudeAvailable() && claudeMaps.length > 0 && (
        <div style={S.claude}>
          <div style={{ fontSize: 12, fontWeight: 600 }}>Von Claude</div>
          {claudeMaps.map((f) => (
            <div key={f.name} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ ...S.name, flex: 1, minWidth: 0, fontSize: 12 }} title={f.name}>
                {f.name.replace(/\.nsmap$/i, '')}
                {f.ziel?.kampagneName && <span style={{ color: 'var(--color-text-muted)' }}> (für {f.ziel.kampagneName})</span>}
              </span>
              <Button size="sm" disabled={busy} onClick={() => importFromClaude(f.name)}
                title="Karte mit allen Ebenen, Wänden, Lichtern und Markern in diese Kampagne übernehmen">Importieren</Button>
            </div>
          ))}
        </div>
      )}
      {err && <p style={{ color: 'var(--color-danger)', fontSize: 'var(--fs-sm)', whiteSpace: 'pre-line' }}>{err}</p>}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 8 }}>
        {maps.length === 0 && <p style={S.muted}>Noch keine Maps.</p>}
        {menu}
        {[...maps].sort((a, b) => (a.id === activeMapId ? -1 : b.id === activeMapId ? 1 : 0)).map((m) => {
          const active = m.id === activeMapId;
          return (
            <div key={m.id} style={{ ...S.item, ...(active ? S.itemActive : null) }}
              onContextMenu={(e) => openMenu(e, [
                !active && { label: 'Für alle aktivieren', onClick: () => setActiveMap(m.id) },
                { label: m.playerVisible ? 'Für Spieler verbergen' : 'Für Spieler einblenden', onClick: () => setMapPlayerVisible(m.id, !m.playerVisible) },
                { label: 'Umbenennen…', onClick: () => { const n = window.prompt('Map umbenennen:', m.name); if (n && n.trim()) updateMap(m.id, { name: n.trim() }); } },
                claudeAvailable() && !busy && { label: 'An Claude geben', onClick: () => giveToClaude(m) },
                { divider: true },
                { label: 'Map löschen', danger: true, onClick: () => { if (window.confirm(`Map „${m.name}" löschen? Tokens/Wände/Lichter dieser Map gehen verloren.`)) removeMap(m.id); } },
              ], m.name)}>
              <img
                src="/Assets/map/active.svg" alt="●"
                title={active ? 'Aktiv für alle' : 'Für alle aktivieren'}
                onClick={() => setActiveMap(m.id)}
                style={{ ...S.icon, opacity: active ? 1 : 0.4 }}
              />
              {/* the whole name is clickable to activate (robust) */}
              <button onClick={() => setActiveMap(m.id)} style={S.nameBtn} title={active ? 'Aktiv' : 'Für alle aktivieren'}>
                <span style={S.name}>{m.name}</span>
                {active && <span style={{ fontSize: 11, color: 'var(--color-accent)' }}>● aktiv</span>}
              </button>
              {claudeAvailable() && (
                <span
                  title="An Claude geben: Karte und Vorschaubilder in den Claude-Ordner legen und einen Auftrag kopieren. Die überarbeitete Fassung ersetzt diese Karte automatisch (Tokens, Nebel und Journal bleiben)."
                  onClick={() => { if (!busy) giveToClaude(m); }}
                  style={S.rename}
                >An Claude</span>
              )}
              <span
                title="Map umbenennen (für alle)"
                onClick={() => { const n = window.prompt('Map umbenennen:', m.name); if (n && n.trim()) updateMap(m.id, { name: n.trim() }); }}
                style={S.rename}
              >✎</span>
              <img
                src="/Assets/map/invisible.svg" alt="👁"
                title={m.playerVisible ? 'Für Spieler sichtbar — verbergen' : 'Für Spieler verborgen — einblenden'}
                onClick={() => setMapPlayerVisible(m.id, !m.playerVisible)}
                style={{ ...S.icon, opacity: m.playerVisible ? 0.4 : 1 }}
              />
              <span
                title="Map löschen"
                onClick={() => { if (window.confirm(`Map „${m.name}" löschen? Tokens/Wände/Lichter dieser Map gehen verloren.`)) removeMap(m.id); }}
                style={S.del}
              >✕</span>
            </div>
          );
        })}
      </div>
      <p style={S.muted}>Linkes Symbol = für alle aktivieren. Rechtes Symbol hell = für Spieler verborgen (klicken zum Ein-/Ausblenden). Aktive Map sehen Spieler immer.</p>
      <SharedMapsPanel />
    </>
  );
}

const S = {
  muted: { color: 'var(--color-text-muted)', fontSize: 'var(--fs-sm)', margin: '4px 0' },
  item: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, padding: '4px 8px', background: 'var(--color-surface)', color: 'var(--color-text)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', fontSize: 'var(--fs-sm)' },
  itemActive: { border: '1px solid var(--color-accent)', color: 'var(--color-accent)' },
  nameBtn: { flex: 1, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, background: 'none', border: 'none', color: 'inherit', font: 'inherit', cursor: 'pointer', textAlign: 'left', padding: 0, minWidth: 0 },
  name: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  icon: { cursor: 'pointer', width: 18, height: 18, flexShrink: 0 },
  del: { cursor: 'pointer', color: 'var(--color-text-muted)', flexShrink: 0, padding: '0 2px', fontSize: 12 },
  rename: { cursor: 'pointer', color: 'var(--color-text-muted)', flexShrink: 0, padding: '0 2px', fontSize: 12 },
  claude: { display: 'flex', flexDirection: 'column', gap: 4, marginTop: 8, padding: '6px 8px', border: '1px solid var(--color-accent)', borderRadius: 'var(--radius-md)', background: 'var(--color-bg-sunken)' },
};
