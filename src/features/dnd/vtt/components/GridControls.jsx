// DM grid + fog controls for the active map. All edits go through setGrid /
// updateMap and sync to every client.
import { useState } from 'react';
import { patchActiveGrid, updateMap, setLightMode, setTool, clearDarkness, startGridCalibration } from '../state/actions';
import { useVtt } from '../state/useVtt';
import { GRID_STYLES, FULL_WALL_FT, FEET_PER_CELL } from '../lib/constants';
import { fitGridToMap, cellX, cellY } from '../lib/geometry';

// Pixelwerte mit bis zu 2 Nachkommastellen anzeigen (Ausrichtung am Bild
// liefert Bruchteile, z. B. 70,4 px pro Feld).
const fmtPx = (v) => (Math.round((+v || 0) * 100) / 100).toLocaleString('de-DE');
// Versatz in [0, Feldgröße) halten — das Raster beginnt sonst erst nach einer Lücke.
const wrapOff = (v, cell) => (cell > 0 ? Math.round((((v % cell) + cell) % cell) * 1000) / 1000 : 0);

export default function GridControls({ map }) {
  const tool = useVtt((s) => s.ui.tool);
  const lightMode = useVtt((s) => s.ui.lightMode);
  const activeLevel = useVtt((s) => s.ui.activeLevel);
  const darkCount = (map.darkness || []).length;
  // Ist die aktive Ebene ein Stockwerk mit EIGENER Karte, wird DEREN Grid
  // eingestellt (sonst das Grid der Basiskarte). So hat jede Ebene ihr Grid.
  const floorLvl = (map.levels || []).find((l) => l.id === activeLevel && l.imageUrl);
  const g = floorLvl?.grid || map.grid;
  const patch = (p) => patchActiveGrid(map.id, p);
  // Maße der aktuell bearbeiteten Fläche (Stockwerk-Bild kann eigene haben).
  map = floorLvl ? { ...map, width: floorLvl.width || map.width, height: floorLvl.height || map.height, grid: g } : map;
  // Eingabe-Methode (lokal): Default abgeleitet — snap-Maps sind Slider-Maps.
  const [gridMode, setGridMode] = useState(g.snapMapToGrid ? 'slider' : 'slider');

  // When "Karte auf volle Felder" is on, derive size/offset so an integer
  // number of cells covers the map exactly; the slider then tunes cell count.
  const onSize = (size) => {
    if (g.snapMapToGrid) {
      const fit = fitGridToMap(map.width, map.height, size);
      patch({ size: fit.size, sizeX: fit.sizeX, sizeY: fit.sizeY, offsetX: fit.offsetX, offsetY: fit.offsetY, cols: fit.cols, rows: fit.rows });
    } else {
      // Größe ziehen = quadratische Felder (rechteckige aus der Ausrichtung am Bild verwerfen).
      patch({ size, sizeX: null, sizeY: null });
    }
  };

  // Snap-Modus: Feldzahl (Spalten) direkt setzen → exakte Passung pro Achse.
  const onCols = (cols) => {
    const c = Math.max(1, Math.round(cols));
    const sizeX = map.width / c;
    const rows = Math.max(1, Math.round(map.height / sizeX));
    const sizeY = map.height / rows;
    patch({ snapMapToGrid: true, size: (sizeX + sizeY) / 2, sizeX, sizeY, offsetX: 0, offsetY: 0, cols: c, rows });
  };

  const toggleSnap = (on) => {
    if (on) {
      const fit = fitGridToMap(map.width, map.height, g.size);
      patch({ snapMapToGrid: true, size: fit.size, sizeX: fit.sizeX, sizeY: fit.sizeY, offsetX: fit.offsetX, offsetY: fit.offsetY, cols: fit.cols, rows: fit.rows });
    } else {
      // Zurück auf quadratisch: per-Achsen-Größen entfernen.
      patch({ snapMapToGrid: false, sizeX: null, sizeY: null });
    }
  };

  const cells = g.snapMapToGrid && g.cols
    ? `${g.cols} × ${g.rows} Felder`
    : `${Math.round(map.width / cellX(g))} × ${Math.round(map.height / cellY(g))} Felder`;
  const rectCells = !g.snapMapToGrid && g.sizeX && g.sizeY && Math.abs(g.sizeX - g.sizeY) > 0.001;
  const calibActive = tool === 'gridCalib';
  // Slider-Obergrenze an der Map-Größe orientieren: große (hochauflösende)
  // Maps brauchen entsprechend große Zellen — ein fixes 200px-Maximum machte
  // Grid-Vergrößern und „auf volle Felder snappen" dort unbenutzbar.
  const sliderMax = Math.max(240, Math.round(Math.max(map.width, map.height) / 4));

  // 'dpi' ist exaktes Eintippen — Snap (das die Größe rundet) passt dazu nicht,
  // also beim Wechsel auf dpi ausschalten.
  const pickMode = (m) => { setGridMode(m); if (m === 'dpi' && g.snapMapToGrid) toggleSnap(false); };
  const mode = gridMode;

  // Umgebungslicht + Sonne: Sonnenrichtung wird als „von wo das Licht kommt"
  // angezeigt (gespeichert ist die Schattenrichtung = +180°).
  const baseline = map.lightBaseline || 'bright';
  const noSun = baseline === 'dark';
  const sunFrom = Math.round(((map.worldShadowDir ?? 135) + 180) % 360);
  const shadowLen = map.worldShadowLen > 0 ? Math.round(map.worldShadowLen) : 0;

  return (
    <>
      <Row label="Am Kartenbild ausrichten">
        <button style={{ ...S.modeBtn, width: '100%', ...(calibActive ? S.modeActive : null) }}
          title="Rechteck über einen Bereich mit bekannter Feldzahl ziehen (z. B. ein Schachbrett auf der Karte) — das Raster wird daraus exakt berechnet, auch mit Bruchteilen von Pixeln."
          onClick={() => (calibActive ? setTool('select') : startGridCalibration())}>
          {calibActive ? 'Ausrichten aktiv — Leiste unten' : 'Referenzbereich auf der Karte markieren'}
        </button>
      </Row>

      <Row label="Grid einstellen mit">
        <select value={mode} onChange={(e) => pickMode(e.target.value)} style={S.select}>
          <option value="slider">Schieberegler (Größe ziehen)</option>
          <option value="dpi">Genau eintippen (px/Feld · Feldzahl)</option>
        </select>
      </Row>

      {mode === 'slider' && (
        <>
          {g.snapMapToGrid ? (
            // Snap AN: der Regler stellt die FELDZAHL (Spalten) in ganzen
            // Schritten ein — jeder Schritt passt exakt (size = Breite/Spalten),
            // keine halben Felder. So ist der Effekt eindeutig sichtbar.
            <Row label={`Feldzahl: ${g.cols || Math.round(map.width / g.size)} × ${g.rows || Math.round(map.height / g.size)} Felder`}>
              <input type="range" min="3" max={Math.max(6, Math.min(120, Math.round(map.width / 24)))}
                value={g.cols || Math.round(map.width / g.size)}
                onChange={(e) => onCols(+e.target.value)} style={{ width: '100%' }} />
            </Row>
          ) : (
            <Row label={`Größe (${fmtPx(g.size)} px) · ${cells}`}>
              <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                <input type="range" min="20" max={sliderMax} value={Math.min(sliderMax, Math.round(g.size))} onChange={(e) => onSize(+e.target.value)} style={{ flex: 1 }} />
                <button style={S.fine} title="0,1 px kleiner" onClick={() => onSize(Math.max(8, Math.round((g.size - 0.1) * 100) / 100))}>−</button>
                <button style={S.fine} title="0,1 px größer" onClick={() => onSize(Math.round((g.size + 0.1) * 100) / 100)}>+</button>
              </div>
            </Row>
          )}
          <label style={S.check} title="An: nur Zellgrößen, die die Karte EXAKT in ganze Felder teilen — keine halben Felder am Rand (Zellen minimal rechteckig). Der Regler stellt dann die Feldzahl ein.">
            <input type="checkbox" checked={!!g.snapMapToGrid} onChange={(e) => toggleSnap(e.target.checked)} />
            Auf volle Felder snappen (keine halben Felder am Rand)
          </label>
        </>
      )}

      {mode === 'dpi' && (
        // Exakte Kalibrierung: px/Feld ODER Feldzahl eintippen (Enter bestätigt).
        // dpi bezieht sich auf das ORIGINALbild — via origWidth auf die
        // komprimierte Map umgerechnet.
        <Row label="Genau kalibrieren (z. B. 44×32 · 72 dpi)">
          {(() => {
            const origScale = g.origWidth ? map.width / g.origWidth : 1;
            return (
              <div style={{ display: 'flex', gap: 6 }}>
                <CommitNum label="px/Feld (dpi)" value={Math.round((g.size / origScale) * 100) / 100} min={8} max={4000}
                  onCommit={(v) => onSize(v * origScale)} />
                <CommitNum label="Felder breit" value={Math.max(1, Math.round(map.width / g.size))} min={1} max={500}
                  onCommit={(n) => onSize(map.width / n)} />
                <CommitNum label="Felder hoch" value={Math.max(1, Math.round(map.height / g.size))} min={1} max={500}
                  onCommit={(n) => onSize(map.height / n)} />
              </div>
            );
          })()}
          <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
            <CommitNum label="Versatz X (px)" value={Math.round((g.offsetX || 0) * 100) / 100} min={-4000} max={4000}
              onCommit={(v) => patch({ offsetX: wrapOff(v, cellX(g)) })} />
            <CommitNum label="Versatz Y (px)" value={Math.round((g.offsetY || 0) * 100) / 100} min={-4000} max={4000}
              onCommit={(v) => patch({ offsetY: wrapOff(v, cellY(g)) })} />
          </div>
          <p style={{ fontSize: 11, color: 'var(--color-text-muted)', margin: '3px 0 0' }}>
            Eingabe mit Enter bestätigen. „72 dpi" = 72 px/Feld, bezogen auf die Originaldatei{g.origWidth && Math.round(map.width / g.origWidth * 100) !== 100 ? ' (wird automatisch auf die komprimierte Map umgerechnet)' : ''}.
          </p>
        </Row>
      )}

      {mode === 'slider' && !g.snapMapToGrid && (
        <Row label={`Offset X/Y (${fmtPx(g.offsetX)}, ${fmtPx(g.offsetY)})`}>
          <div style={{ display: 'flex', gap: 6 }}>
            <input type="range" min="0" max={Math.ceil(cellX(g))} step="0.5" value={g.offsetX} onChange={(e) => patch({ offsetX: +e.target.value })} style={{ flex: 1 }} />
            <input type="range" min="0" max={Math.ceil(cellY(g))} step="0.5" value={g.offsetY} onChange={(e) => patch({ offsetY: +e.target.value })} style={{ flex: 1 }} />
          </div>
        </Row>
      )}

      {rectCells && (
        <p style={{ fontSize: 11, color: 'var(--color-text-muted)', margin: '-2px 0 8px' }}>
          Rechteckige Felder aus der Ausrichtung am Bild: {fmtPx(g.sizeX)} × {fmtPx(g.sizeY)} px. Größe ändern macht sie wieder quadratisch.
        </p>
      )}

      <Row label="Stil">
        <select value={g.style} onChange={(e) => patch({ style: e.target.value })} style={S.select}>
          {Object.entries(GRID_STYLES).map(([id, st]) => <option key={id} value={id}>{st.label}</option>)}
        </select>
      </Row>

      <Row label={`Dicke (${g.thickness}px)`}>
        <input type="range" min="1" max="6" step="0.5" value={g.thickness} onChange={(e) => patch({ thickness: +e.target.value })} style={{ width: '100%' }} />
      </Row>

      <Row label={`Deckkraft (${Math.round(g.opacity * 100)}%)`}>
        <input type="range" min="0" max="1" step="0.05" value={g.opacity} onChange={(e) => patch({ opacity: +e.target.value })} style={{ width: '100%' }} />
      </Row>

      <Row label="Farbe">
        <input type="color" value={g.color} onChange={(e) => patch({ color: e.target.value })} style={{ width: 40, height: 28, background: 'none', border: 'none' }} />
      </Row>

      <div style={{ borderTop: '1px solid var(--color-border)', margin: '10px 0 8px' }} />
      <div style={{ fontWeight: 600, marginBottom: 6 }}>Beleuchtung</div>
      <label style={S.check}>
        <input
          type="checkbox"
          checked={map.lightingEnabled !== false}
          onChange={(e) => updateMap(map.id, { lightingEnabled: e.target.checked })}
        />
        Dynamisches Licht (Fackeln/Laternen + Schatten)
      </label>
      <p style={{ fontSize: 11, color: 'var(--color-text-muted)', margin: '2px 0 6px' }}>
        Kontrast &amp; Weichheit stellst du in der Leiste des Licht-Werkzeugs ein.
      </p>
      <Row label="Umgebungslicht (Grundlicht)">
        <select value={baseline} onChange={(e) => updateMap(map.id, { lightBaseline: e.target.value })} style={S.select}
          title="Wie hell die Karte ohne Lichtquellen ist — draußen bei Tag hell, in der Dämmerung dämmrig, nachts oder unter der Erde dunkel.">
          <option value="bright">Hell (Tag)</option>
          <option value="dim">Dämmrig</option>
          <option value="dark">Dunkel (Nacht, Höhle)</option>
        </select>
      </Row>
      <label style={S.check} title="Geschlossene Wand-Loops sind innen dunkel. Tageslicht fällt nur durch offene, milchige oder farbige Fenster und offene Türen auf der Sonnenseite herein.">
        <input type="checkbox" checked={!!map.enclosedDark} onChange={(e) => updateMap(map.id, { enclosedDark: e.target.checked })} />
        Räume dunkel (Licht nur durch Fenster und offene Türen)
      </label>
      <Row label={`Dunkelflächen${darkCount ? ` (${darkCount})` : ''}`}>
        <div style={{ display: 'flex', gap: 6 }}>
          <button
            style={{ ...S.modeBtn, ...(tool === 'light' && lightMode === 'darkness' ? S.modeActive : null) }}
            onClick={() => (tool === 'light' && lightMode === 'darkness' ? setTool('select') : setLightMode('darkness'))}
          >
            {tool === 'light' && lightMode === 'darkness' ? '■ Pinsel aktiv' : '■ Dunkel malen'}
          </button>
          {darkCount > 0 && <button style={S.reset} onClick={() => clearDarkness()}>Alle löschen</button>}
        </div>
        <p style={{ fontSize: 11, color: 'var(--color-text-muted)', margin: '4px 0 0' }}>Mit dem Pinsel malen (wie Fog); wird nur dort hell, wo ein Licht hinreicht. Pinsel/Radierer im Licht-Tool unten.</p>
      </Row>

      <Row label={`Sonnenrichtung: Licht von ${compassFrom(sunFrom)} (${sunFrom}°)`}>
        <input type="range" min="0" max="360" step="5" value={sunFrom} disabled={noSun}
          onChange={(e) => updateMap(map.id, { worldShadowDir: (+e.target.value + 180) % 360 })} style={{ width: '100%' }} />
        <p style={{ fontSize: 11, color: 'var(--color-text-muted)', margin: '2px 0 0' }}>
          {noSun
            ? 'Bei Umgebungslicht „Dunkel" gibt es keine Sonne. Die Richtung wirkt bei „Hell" und „Dämmrig".'
            : 'Bestimmt, durch welche Fenster und offenen Türen das Tageslicht hereinfällt („Räume dunkel") und wohin der Welt-Schatten fällt.'}
        </p>
      </Row>
      <label style={{ ...S.check, opacity: noSun ? 0.5 : 1 }} title="Wände werfen einen Schatten in Sonnenrichtung — automatisch genau eine Lichtstufe dunkler als das Umgebungslicht (hell → dämmrig, dämmrig → dunkel). Platzierte Lichter erhellen den Schatten normal.">
        <input
          type="checkbox"
          disabled={noSun}
          checked={(map.worldShadowStrength ?? 0) > 0}
          onChange={(e) => updateMap(map.id, { worldShadowStrength: e.target.checked ? 1 : 0 })}
        />
        Welt-Schatten (eine Stufe dunkler als Umgebungslicht)
      </label>
      {!noSun && (map.worldShadowStrength ?? 0) > 0 && (
        <Row label={`Schattenlänge: ${shadowLen > 0 ? `${shadowLen} ft bei ${FULL_WALL_FT}-ft-Wand · Person ${Math.round((shadowLen * FEET_PER_CELL) / FULL_WALL_FT)} ft` : 'bis zum Kartenrand'}`}>
          <input type="range" min={SHADOW_LEN_MIN} max={SHADOW_LEN_MAX + 5} step="5"
            value={shadowLen > 0 ? Math.min(shadowLen, SHADOW_LEN_MAX) : SHADOW_LEN_MAX + 5}
            onChange={(e) => { const v = +e.target.value; updateMap(map.id, { worldShadowLen: v > SHADOW_LEN_MAX ? 0 : v }); }}
            style={{ width: '100%' }}
            title={`Kurz = Sonne hoch am Himmel (Mittag), lang = tief stehende Sonne. Gilt für eine volle Wand (${FULL_WALL_FT} ft); Wände mit eigener Höhe (Wand-Editor → Erweitert) werfen anteilig kürzere oder längere Schatten — ein Feld ist ${FEET_PER_CELL} ft, etwa eine Person. Ganz rechts reicht jeder Schatten bis zum Kartenrand.`} />
        </Row>
      )}
    </>
  );
}

// Schattenlänge in ft; ganz rechts am Regler = bis zum Kartenrand (gespeichert als 0).
const SHADOW_LEN_MIN = 5;
const SHADOW_LEN_MAX = 120;
const COMPASS = ['Osten', 'Südosten', 'Süden', 'Südwesten', 'Westen', 'Nordwesten', 'Norden', 'Nordosten'];
// Bildschirmwinkel (0° = rechts/Osten, 90° = unten/Süden) → Himmelsrichtung.
const compassFrom = (deg) => COMPASS[Math.round((((deg % 360) + 360) % 360) / 45) % 8];

// Number input that keeps a local DRAFT while typing and only commits a
// clamped value on Enter/blur — so multi-digit values ("72") can actually be
// typed without the min-clamp rewriting them mid-keystroke.
function CommitNum({ label, value, min, max, onCommit }) {
  const [draft, setDraft] = useState(String(value));
  const [focused, setFocused] = useState(false);
  // Follow external changes while not editing (render-time state adjustment —
  // the React-sanctioned alternative to a setState-in-effect).
  const [lastValue, setLastValue] = useState(value);
  if (value !== lastValue) {
    setLastValue(value);
    if (!focused) setDraft(String(value));
  }
  const commit = () => {
    const n = parseFloat(draft);
    if (Number.isFinite(n)) onCommit(Math.max(min, Math.min(max, n)));
    else setDraft(String(value));
  };
  return (
    <label style={S.numLbl}>{label}
      <input type="number" min={min} max={max} step="any" value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => { setFocused(false); commit(); }}
        onKeyDown={(e) => { if (e.key === 'Enter') { commit(); e.target.blur(); } }}
        style={S.numIn} />
    </label>
  );
}

function Row({ label, children }) {
  return (
    <div style={{ marginBottom: 8 }}>
      <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--color-text-muted)', marginBottom: 3 }}>{label}</div>
      {children}
    </div>
  );
}

const S = {
  check: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 'var(--fs-sm)', margin: '6px 0' },
  fine: { width: 26, padding: '2px 0', background: 'var(--color-surface)', color: 'var(--color-text)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', cursor: 'pointer', fontSize: 'var(--fs-sm)' },
  numLbl: { flex: 1, display: 'flex', flexDirection: 'column', gap: 2, fontSize: 11, color: 'var(--color-text-muted)' },
  numIn: { width: '100%', boxSizing: 'border-box', padding: '4px 6px', background: 'var(--color-surface)', color: 'var(--color-text)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)' },
  select: { width: '100%', padding: '5px 8px', background: 'var(--color-surface)', color: 'var(--color-text)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)' },
  reset: { width: '100%', marginTop: 6, padding: '5px 8px', background: 'var(--color-surface)', color: 'var(--color-text)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', cursor: 'pointer', fontSize: 'var(--fs-sm)' },
  modeBtn: { flex: 1, padding: '5px 8px', background: 'var(--color-surface)', color: 'var(--color-text)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', cursor: 'pointer', fontSize: 'var(--fs-sm)' },
  modeActive: { background: 'var(--color-accent)', color: 'var(--color-accent-contrast)', border: '1px solid var(--color-accent)' },
};
