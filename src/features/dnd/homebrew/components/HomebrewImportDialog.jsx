// Homebrew importieren — ein Fenster für alles: Datei reinziehen oder wählen,
// Text einfügen oder Dateien übernehmen, die Claude geschickt hat. Das Format wird erkannt (NerdShelf-Homebrew .nsbrew,
// 5etools-Homebrew, Foundry-VTT-Export, Statblock- oder Item-Text), die Einträge
// erscheinen als Liste mit Häkchen und landen nach „Übernehmen" im eigenen
// Homebrew — gleiche Namen + Quelle werden aktualisiert statt verdoppelt.
import { useEffect, useMemo, useRef, useState } from 'react'
import { Modal, Button } from '../../../../shared/ui'
import { convertHomebrewInput, applyBaseItems } from '../lib/convert'
import { importHomebrewEntries } from '../lib/homebrewImport'
import { listOwnHomebrew } from '../lib/homebrewStore'
import { KIND_LABELS } from '../lib/homebrewFile'
import { untagText } from '../lib/statblockTags'
import { loadBaseItems } from '../../character-builder/lib/dataLoader'
import { claudeAvailable, useClaudeInbox, readClaudeInbox, markClaudeInboxDone } from '../../../../shared/claude/claudeBridge'
import { useClaudeImages, waitsForImages } from '../../../../shared/claude/claudeImages'

const SIZE_NAMES = { T: 'Tiny', S: 'Small', M: 'Medium', L: 'Large', H: 'Huge', G: 'Gargantuan' }
const ITEM_TYPE_NAMES = { M: 'Nahkampfwaffe', R: 'Fernkampfwaffe', LA: 'Leichte Rüstung', MA: 'Mittlere Rüstung', HA: 'Schwere Rüstung',
  S: 'Schild', P: 'Trank', SC: 'Schriftrolle', RG: 'Ring', RD: 'Rute', WD: 'Zauberstab', ST: 'Stab', W: 'Wundersamer Gegenstand',
  G: 'Ausrüstung', $: 'Schatz', A: 'Munition', T: 'Werkzeug' }
const ROLL_LISTS = ['action', 'bonus', 'reaction', 'legendary', 'trait']

// Wie sameEntry in homebrewImport: Subklassen/Features zusätzlich je Klasse (und Stufe).
const keyOf = (kind, e) => [kind, e.name, e.source,
  kind === 'subclasses' || kind === 'features' ? e.className : '',
  kind === 'features' ? Number(e.level || 1) : ''].map((v) => String(v ?? '').toLowerCase()).join('|')
const FEAT_CATEGORIES = { O: 'Origin', G: 'General', FS: 'Fighting Style', EB: 'Epic Boon' }
const count = (n, one, many) => (n ? `${n} ${n === 1 ? one : many}` : '')

function tryConvert(input) {
  try { return { ok: convertHomebrewInput(input) } } catch (e) { return { error: e?.problems || [e?.message || String(e)] } }
}

function summary(kind, e) {
  if (kind === 'creatures') {
    const type = typeof e.type === 'string' ? e.type : e.type?.type
    const ac = Array.isArray(e.ac) ? (typeof e.ac[0] === 'number' ? e.ac[0] : e.ac[0]?.ac) : null
    const rolls = ROLL_LISTS.flatMap((k) => e[k] || []).filter((t) => /\{@(hit|damage|dc) /.test(JSON.stringify(t.entries || ''))).length
    const spells = (e.spellcasting || []).length
    return [
      [SIZE_NAMES[e.size?.[0]], type].filter(Boolean).join(' '),
      e.cr != null && `CR ${e.cr?.cr ?? e.cr}`, ac != null && `AC ${ac}`, e.hp?.average != null && `HP ${e.hp.average}`,
      rolls && `${rolls} würfelbar`, spells && 'Zauber',
    ].filter(Boolean).join(' · ')
  }
  if (kind === 'items') return [ITEM_TYPE_NAMES[e.type] || e.type, e.rarity && e.rarity !== 'none' && e.rarity, e.dmg1, e.ac && `AC ${e.ac}`, e.reqAttune && 'Einstimmung'].filter(Boolean).join(' · ')
  if (kind === 'spells') return [e.level === 0 ? 'Cantrip' : `Level ${e.level}`, Array.isArray(e.classes) && e.classes.join(', ')].filter(Boolean).join(' · ')
  if (kind === 'classes') return [`d${e.hd?.faces || 8}`, count((e.classFeatures || []).length, 'Feature', 'Features'),
    count((e.subclasses || []).length, 'Subklasse', 'Subklassen'), e.casterProgression && 'Zauberwirker'].filter(Boolean).join(' · ')
  if (kind === 'subclasses') return [`für ${e.className}`, count((e.features || []).length, 'Feature', 'Features')].filter(Boolean).join(' · ')
  if (kind === 'features') return [e.className || 'ohne Klasse', `Stufe ${e.level || 1}`].join(' · ')
  if (kind === 'feats') return [FEAT_CATEGORIES[e.category] || e.category, e.ability?.length && 'Attributserhöhung'].filter(Boolean).join(' · ')
  if (kind === 'optionalfeatures') return (e.featureType || []).join(', ')
  if (kind === 'spelllists') return count((e.spells || []).length, 'Zauber', 'Zauber')
  if (kind === 'handouts') return [e.body && 'Text', e.image && 'Bild', e.language, 'geheim, bis du es zeigst'].filter(Boolean).join(' · ')
  return ''
}

// Erste Angriffs-Zeile lesbar, damit man sieht, was erkannt wurde.
function previewLine(kind, e) {
  if (kind !== 'creatures') return null
  for (const k of ['action', 'bonus', 'trait']) {
    const t = (e[k] || []).find((x) => typeof x.entries?.[0] === 'string')
    if (t) return `${untagText(t.name)}. ${untagText(t.entries[0])}`
  }
  return null
}

export default function HomebrewImportDialog({ open, onClose, onImported, edition = '5e', fromClaude = false }) {
  const [text, setText] = useState('')
  const [files, setFiles] = useState([]) // [{ name, res, claude? }] — claude: Dateiname im Eingang
  const [off, setOff] = useState(() => new Set()) // abgewählte Einträge
  const [source, setSource] = useState('')
  const [existing, setExisting] = useState(null)
  const [busy, setBusy] = useState(null)
  const [drag, setDrag] = useState(false)
  const fileRef = useRef(null)
  const claudeFiles = useClaudeInbox('.nsbrew')
  useClaudeImages() // neu zeichnen, wenn bestellte Bilder fertig sind
  const claudeOpen = claudeFiles.filter((c) => !files.some((f) => f.claude === c.name))

  const textRes = useMemo(() => (text.trim() ? tryConvert(text) : null), [text])
  const sources = useMemo(() => [
    ...files.map((f) => ({ origin: f.name, res: f.res })),
    ...(textRes ? [{ origin: 'Text', res: textRes }] : []),
  ], [files, textRes])
  const items = useMemo(() => sources.flatMap((s, si) => (s.res.ok?.entries || []).map((x, i) => ({ ...x, key: `${si}:${i}`, origin: s.origin, label: s.res.ok.label }))), [sources])
  const needsSource = items.some((x) => !x.entry.source)
  const warnings = sources.flatMap((s) => (s.res.ok?.warnings || []).map((w) => (sources.length > 1 ? `${s.origin}: ${w}` : w)))
  const errors = sources.filter((s) => s.res.error).map((s) => ({ origin: s.origin, problems: s.res.error }))
  const chosen = items.filter((x) => !off.has(x.key))

  // Was es schon gibt (→ wird aktualisiert statt neu angelegt).
  useEffect(() => {
    if (!open) return
    let alive = true
    Promise.all(Object.keys(KIND_LABELS).map((k) => listOwnHomebrew(k).then((l) => l.map((e) => keyOf(k, e))).catch(() => [])))
      .then((all) => { if (alive) setExisting(new Set(all.flat())) })
    return () => { alive = false }
  }, [open])

  const reset = () => { setText(''); setFiles([]); setOff(new Set()); setSource(''); setBusy(null) }
  const close = () => { if (busy) return; reset(); onClose?.() }

  async function addClaude(list) {
    const read = await Promise.all(list.map(async (c) => {
      try { return { name: c.name, claude: c.name, res: tryConvert(await readClaudeInbox(c.name)) } } catch (e) {
        return { name: c.name, claude: c.name, res: { error: [e?.message || String(e)] } }
      }
    }))
    setFiles((prev) => [...prev.filter((f) => !read.some((r) => r.claude === f.claude)), ...read])
    setOff(new Set())
  }

  // Aus dem Hinweis „Von Claude" geöffnet: alles von Claude gleich übernehmen.
  const autoAdded = useRef(false)
  useEffect(() => {
    if (!open) { autoAdded.current = false; return }
    if (fromClaude && !autoAdded.current && claudeOpen.length) {
      autoAdded.current = true
      addClaude(claudeOpen)
    }
  }, [open, fromClaude, claudeOpen.length]) // eslint-disable-line react-hooks/exhaustive-deps

  async function addFiles(list) {
    const arr = [...(list || [])]
    if (!arr.length) return
    const read = await Promise.all(arr.map(async (f) => ({ name: f.name, res: tryConvert(await f.text()) })))
    setFiles((prev) => [...prev, ...read])
    setOff(new Set())
  }

  async function doImport() {
    if (!chosen.length) return
    setBusy('Bereite vor…')
    try {
      const src = source.trim().toUpperCase().replace(/\s+/g, '') || 'HB'
      const entries = chosen.map(({ kind, entry }) => ({ kind, entry: { ...entry, source: entry.source || src } }))
      let hints = []
      if (entries.some((e) => e.entry._base)) hints = applyBaseItems(entries, await loadBaseItems(edition).catch(() => []))
      const res = await importHomebrewEntries({ entries }, { onProgress: setBusy })
      // Dateien von Claude sind erledigt (landen in Eingang\erledigt).
      if (res.created || res.updated) await Promise.all(files.filter((f) => f.claude && f.res.ok).map((f) => markClaudeInboxDone(f.claude)))
      const parts = []
      if (res.created) parts.push(`${res.created} neu`)
      if (res.updated) parts.push(`${res.updated} aktualisiert`)
      const lines = [`Homebrew importiert: ${parts.join(', ') || 'nichts'}.`]
      if (res.failed.length) {
        // Gleiche Ursache (z. B. fehlendes Datenbank-Update) nur einmal nennen.
        const why = [...new Set(res.failed.map((f) => f.replace(/^[^:]*: /, '')))]
        lines.push(`Fehlgeschlagen (${res.failed.length}): ${why.slice(0, 3).join(' ')}`)
      }
      const notes = [...hints, ...res.warnings]
      if (notes.length) lines.push(notes.slice(0, 4).join(' '))
      reset()
      onImported?.({ ...res, text: lines.join('\n') })
      onClose?.()
    } catch (e) {
      setBusy(null)
      alert('Import fehlgeschlagen: ' + (e?.message || e))
    }
  }

  const toggle = (key) => setOff((s) => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n })

  return (
    <Modal open={open} onClose={close} title="Homebrew importieren" width={720}
      footer={<>
        <Button variant="secondary" onClick={close} disabled={!!busy}>Abbrechen</Button>
        <Button onClick={doImport} disabled={!!busy || !chosen.length}>{busy || `Übernehmen${chosen.length ? ` (${chosen.length})` : ''}`}</Button>
      </>}>
      {claudeAvailable() && claudeOpen.length > 0 && (
        <div style={S.claude}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <b>Von Claude</b>
            {claudeOpen.length > 1 && <Button size="sm" variant="secondary" onClick={() => addClaude(claudeOpen)}>Alle übernehmen</Button>}
          </div>
          {claudeOpen.map((c) => (
            <div key={c.name} style={S.claudeRow}>
              <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.name}</span>
              <span style={S.muted}>
                {waitsForImages(c) ? 'Bilder in Arbeit' : new Date(c.modified).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}
              </span>
              <Button size="sm" onClick={() => addClaude([c])}>Übernehmen</Button>
            </div>
          ))}
        </div>
      )}

      <div
        onDragOver={(e) => { e.preventDefault(); setDrag(true) }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); addFiles(e.dataTransfer?.files) }}
        style={{ ...S.drop, ...(drag ? S.dropOn : null) }}>
        <div style={{ fontWeight: 600 }}>Datei hierher ziehen</div>
        <div style={S.muted}>NerdShelf-Homebrew (.nsbrew), 5etools-Homebrew (.json), Foundry-VTT-Export (Actor oder Item, auch Kompendium-Datei)</div>
        <input ref={fileRef} type="file" multiple hidden accept=".nsbrew,.json,.db,.txt,.md,application/json,text/plain"
          onChange={(e) => { addFiles(e.target.files); e.target.value = '' }} />
        <Button size="sm" variant="secondary" onClick={() => fileRef.current?.click()} style={{ marginTop: 8 }}>Datei wählen…</Button>
      </div>

      <textarea value={text} onChange={(e) => { setText(e.target.value); setOff(new Set()) }} rows={6} style={S.text}
        placeholder={'…oder Statblock bzw. Item als Text einfügen (aus PDF, Website, D&D Beyond, Homebrewery):\n\nGoblin\nSmall humanoid (goblinoid), neutral evil\nArmor Class 15 (leather armor, shield)\nHit Points 7 (2d6)\n…'} />

      {files.length > 0 && (
        <div style={S.fileRow}>
          {files.map((f, i) => (
            <span key={i} style={S.chip}>{f.claude ? `Von Claude: ${f.name}` : f.name}
              <button type="button" style={S.chipX} title="Entfernen" onClick={() => { setFiles((p) => p.filter((_, j) => j !== i)); setOff(new Set()) }}>✕</button>
            </span>
          ))}
        </div>
      )}

      {errors.map((er, i) => (
        <div key={i} style={S.error}>
          <b>{er.origin}:</b> {er.problems[0]}
          {er.problems.length > 1 && <div style={S.muted}>{er.problems.slice(1, 4).join(' ')}</div>}
        </div>
      ))}

      {items.length > 0 && (
        <>
          <div style={S.head}>
            <span>{items.length} {items.length === 1 ? 'Eintrag' : 'Einträge'} erkannt · {[...new Set(items.map((x) => x.label))].join(', ')}</span>
            <button type="button" style={S.link} onClick={() => setOff(chosen.length ? new Set(items.map((x) => x.key)) : new Set())}>
              {chosen.length ? 'Keine' : 'Alle'}
            </button>
          </div>
          <div style={S.list}>
            {items.map((x) => {
              const exists = existing?.has(keyOf(x.kind, { ...x.entry, source: x.entry.source || (source.trim().toUpperCase() || 'HB') }))
              const prev = previewLine(x.kind, x.entry)
              return (
                <label key={x.key} style={S.row}>
                  <input type="checkbox" checked={!off.has(x.key)} onChange={() => toggle(x.key)} style={{ marginTop: 3 }} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
                      <b>{x.entry.name}</b>
                      <span style={S.kind}>{KIND_LABELS[x.kind] || x.kind}</span>
                      {exists && <span style={S.update}>aktualisiert</span>}
                    </div>
                    <div style={S.muted}>{summary(x.kind, x.entry)}</div>
                    {prev && <div style={S.preview}>{prev}</div>}
                  </div>
                </label>
              )
            })}
          </div>
          {needsSource && (
            <label style={S.sourceRow}>
              <span>Quelle</span>
              <input value={source} onChange={(e) => setSource(e.target.value)} placeholder="HB" style={S.input} maxLength={24} />
              <span style={S.muted}>Kürzel für dein Abenteuer, z. B. FOLTERKELLER. Gleiche Quelle + Name = späterer Import aktualisiert.</span>
            </label>
          )}
          {warnings.length > 0 && (
            <details style={S.warn}>
              <summary>{warnings.length} {warnings.length === 1 ? 'Hinweis' : 'Hinweise'}</summary>
              <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>{warnings.slice(0, 30).map((w, i) => <li key={i}>{w}</li>)}</ul>
            </details>
          )}
        </>
      )}
    </Modal>
  )
}

const S = {
  drop: { border: '2px dashed var(--color-border-strong)', borderRadius: 'var(--radius-lg)', padding: '16px 12px', textAlign: 'center', background: 'var(--color-bg-sunken)' },
  claude: { display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 12, padding: '10px 12px', borderRadius: 'var(--radius-lg)',
    border: '1px solid var(--color-accent)', background: 'var(--color-bg-sunken)' },
  claudeRow: { display: 'flex', alignItems: 'center', gap: 10, fontSize: 'var(--fs-sm)' },
  dropOn: { borderColor: 'var(--color-accent)', background: 'var(--color-surface-hover)' },
  text: { width: '100%', marginTop: 12, boxSizing: 'border-box', resize: 'vertical', fontFamily: 'var(--font-mono, monospace)', fontSize: 12,
    background: 'var(--color-bg-sunken)', color: 'var(--color-text)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', padding: 10 },
  muted: { color: 'var(--color-text-muted)', fontSize: 'var(--fs-sm)' },
  fileRow: { display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 },
  chip: { display: 'inline-flex', alignItems: 'center', gap: 6, padding: '3px 8px', borderRadius: 999, background: 'var(--color-surface)', border: '1px solid var(--color-border)', fontSize: 'var(--fs-sm)' },
  chipX: { background: 'none', border: 'none', color: 'var(--color-text-muted)', cursor: 'pointer', padding: 0 },
  error: { marginTop: 10, padding: '8px 10px', borderRadius: 'var(--radius-md)', border: '1px solid var(--color-danger)', color: 'var(--color-text)', fontSize: 'var(--fs-sm)' },
  head: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 14, marginBottom: 6, fontWeight: 600 },
  link: { background: 'none', border: 'none', color: 'var(--color-accent)', cursor: 'pointer', fontSize: 'var(--fs-sm)' },
  list: { display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 280, overflowY: 'auto', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', padding: 6 },
  row: { display: 'flex', gap: 10, padding: '6px 8px', borderRadius: 'var(--radius-sm)', cursor: 'pointer', alignItems: 'flex-start' },
  kind: { fontSize: 11, color: 'var(--color-text-dim)', textTransform: 'uppercase', letterSpacing: 0.4 },
  update: { fontSize: 11, color: 'var(--color-warning)' },
  preview: { fontSize: 12, color: 'var(--color-text-dim)', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  sourceRow: { display: 'flex', alignItems: 'center', gap: 8, marginTop: 10, flexWrap: 'wrap' },
  input: { width: 160, padding: '5px 8px', background: 'var(--color-bg-sunken)', color: 'var(--color-text)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', textTransform: 'uppercase' },
  warn: { marginTop: 10, fontSize: 'var(--fs-sm)', color: 'var(--color-text-muted)' },
}
