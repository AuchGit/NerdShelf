// OptionalFeatureEditor.jsx
//
// Eigenes OPTIONALES FEATURE (5etools-`optionalfeature`): Eldritch
// Invocation, Maneuver, Kampfstil, Metamagic, Infusion … loadOptionalFeatureList
// mischt es zu den offiziellen — es erscheint in derselben Auswahl wie
// diese (z. B. Warlock-Invocations beim Level-Up), über die Art (featureType).
//
// Welche Arten es gibt, kommt aus den offiziellen Daten. Felder, die das
// Formular nicht kennt (pact, spell, additionalSpells …), bleiben erhalten.

import { useEffect, useMemo, useState } from 'react'
import { Section, Field, ek } from './editorKit'
import EntryRenderer from '../../../character-builder/components/ui/EntryRenderer'
import { loadOptionalFeatureList, loadClassList } from '../../../character-builder/lib/dataLoader'
import SpellListLink from './SpellListLink'
import EditorExtras from '../EditorExtras'
import RulesText from './RulesText'

// Beschriftungen bekannter Arten; welche es gibt, kommt aus den Daten.
const TYPE_LABELS = {
  EI: 'Eldritch Invocation', PB: 'Pact Boon', 'MV:B': 'Maneuver (Battle Master)', MM: 'Metamagic',
  'FS:F': 'Fighting Style (Fighter)', 'FS:R': 'Fighting Style (Ranger)', 'FS:P': 'Fighting Style (Paladin)',
  'FS:B': 'Fighting Style (Bard)', AI: 'Artificer Infusion', AS: 'Arcane Shot', ED: 'Elemental Discipline',
  RN: 'Rune (Rune Knight)', RP: 'Rune',
}
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

function readPrereq(list) {
  const first = (Array.isArray(list) ? list : [])[0] || {}
  const lv = first.level
  return {
    level: typeof lv === 'number' ? lv : (lv?.level || 0),
    className: typeof lv === 'object' ? (lv?.class?.name || '') : '',
    other: first.otherSummary?.entry || first.other || '',
  }
}
function buildPrereq(p, orig) {
  const [first, ...more] = Array.isArray(orig) ? orig : []
  const { level, other, otherSummary, ...rest } = first || {}
  void level; void other; void otherSummary
  const o = { ...rest }
  if (Number(p.level) > 0) o.level = p.className ? { level: Number(p.level), class: { name: p.className } } : Number(p.level)
  if (p.other.trim()) o.other = p.other.trim()
  return Object.keys(o).length ? [o, ...more] : (more.length ? more : null)
}

export default function OptionalFeatureEditor({ entry, onSave, onCancel }) {
  const init = useMemo(() => ({
    name: entry?.name || '',
    source: entry?.source || 'HB',
    featureType: Array.isArray(entry?.featureType) ? entry.featureType : (entry?.featureType ? [entry.featureType] : []),
    prereq: readPrereq(entry?.prerequisite),
    entries: entry?.entries || [],
    spellListIds: Array.isArray(entry?.spellListIds) ? entry.spellListIds : [],
  }), [entry])
  const [draft, setDraft] = useState(init)
  const set = (k, v) => setDraft(d => ({ ...d, [k]: v }))
  const setPrereq = (patch) => setDraft(d => ({ ...d, prereq: { ...d.prereq, ...patch } }))

  const [types, setTypes] = useState(Object.keys(TYPE_LABELS))
  const [classNames, setClassNames] = useState([])
  useEffect(() => {
    let cancelled = false
    Promise.all([
      loadOptionalFeatureList('5e').catch(() => []), loadOptionalFeatureList('5.5e').catch(() => []),
      loadClassList('5e').catch(() => []), loadClassList('5.5e').catch(() => []),
    ]).then(([a, b, c, d]) => {
      if (cancelled) return
      // Nur Arten offizieller Einträge (Playtest-Kürzel „…-UA" weglassen).
      const found = [...new Set([...(a || []), ...(b || [])].filter(f => !f._localMeta)
        .flatMap(f => f.featureType || []).filter(t => !/-UA/i.test(t)))]
        .sort((x, y) => (TYPE_LABELS[x] || x).localeCompare(TYPE_LABELS[y] || y))
      if (found.length) setTypes(found)
      setClassNames([...new Set([...(c || []), ...(d || [])].map(x => x?.name).filter(Boolean))].sort())
    })
    return () => { cancelled = true }
  }, [])

  const toggleType = (t) => set('featureType', draft.featureType.includes(t)
    ? draft.featureType.filter(x => x !== t) : [...draft.featureType, t])

  function buildOptionalFeature() {
    const { _localMeta, ...orig } = entry || {}
    const out = {
      ...orig,
      name: draft.name.trim(),
      source: draft.source.trim() || 'HB',
      featureType: draft.featureType,
      entries: draft.entries,
      _localMeta: _localMeta || {},
    }
    if (!same(draft.prereq, init.prereq)) {
      const p = buildPrereq(draft.prereq, orig.prerequisite)
      if (p) out.prerequisite = p
      else delete out.prerequisite
    }
    if (draft.spellListIds.length) out.spellListIds = draft.spellListIds
    else delete out.spellListIds
    return out
  }

  // Fertiger Eintrag — für Prüfliste, Spiel-Vorschau und Speichern.
  const built = buildOptionalFeature()
  function commit() {
    if (!draft.name.trim()) { alert('Bitte einen Namen eingeben.'); return }
    if (!draft.featureType.length) { alert('Bitte die Art wählen (Invocation, Maneuver, Kampfstil …).'); return }
    onSave(built)
  }

  const p = draft.prereq
  return (
    <div style={ek.wrap}>
      <div style={{ display: 'flex', gap: 8, marginBottom: 18 }}>
        <input value={draft.name} onChange={e => set('name', e.target.value)}
          placeholder="Name (z.B. Eldritch Lance)" style={{ ...ek.input, flex: 1, fontSize: 18, fontWeight: 700 }} />
        <input value={draft.source} onChange={e => set('source', e.target.value)}
          placeholder="Source" style={{ ...ek.input, width: 160 }} />
      </div>

      <Section title="Art" accent="#7aa2f7"
        subtitle="Bestimmt, in welcher Auswahl das Feature auftaucht — z.B. bei den Invocations des Warlocks">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
          {types.map(t => (
            <button key={t} type="button" onClick={() => toggleType(t)}
              style={draft.featureType.includes(t) ? ek.chipOn : ek.chip}>{TYPE_LABELS[t] || t}</button>
          ))}
          {draft.featureType.filter(t => !types.includes(t)).map(t => (
            <button key={t} type="button" onClick={() => toggleType(t)} style={ek.chipOn}>{t} ×</button>
          ))}
        </div>
      </Section>

      <Section title="Voraussetzungen" accent="#e0af68">
        <div style={ek.grid}>
          <Field label="Ab Stufe">
            <input type="number" min="0" max="20" value={p.level}
              onChange={e => setPrereq({ level: parseInt(e.target.value, 10) || 0 })} style={ek.input} />
          </Field>
          <Field label="Stufe in Klasse" hint="Leer = Charakterstufe">
            <select value={p.className} onChange={e => setPrereq({ className: e.target.value })} style={ek.input}>
              <option value="">— Charakterstufe —</option>
              {classNames.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
          </Field>
        </div>
        <Field label="Sonstiges">
          <input value={p.other} onChange={e => setPrereq({ other: e.target.value })}
            placeholder="z.B. Pact of the Blade" style={ek.input} />
        </Field>
      </Section>

      <Section title="Regeltext" accent="#ff9533"
        subtitle="Formulierungen wie offizielle Einträge — das Sheet liest Aktionen, Ressourcen und Boni aus dem Text">
        <RulesText entries={draft.entries} rows={6}
          onEntries={v => set('entries', v)}
          placeholder="Absätze durch eine Leerzeile trennen." style={{ ...ek.input, resize: 'vertical' }} />
        {draft.entries.length > 0 && <div style={{ marginTop: 8 }}><EntryRenderer entries={draft.entries} /></div>}
      </Section>

      <SpellListLink value={draft.spellListIds}
        onChange={(v) => set('spellListIds', v)}
        whatHasIt="dieses Feature gewählt" />

      <EditorExtras kind="optionalfeatures" entry={built} />
      <div style={ek.footer}>
        <button type="button" onClick={onCancel} style={ek.cancelBtn}>Abbrechen</button>
        <button type="button" onClick={commit} style={ek.saveBtn}>Speichern</button>
      </div>
    </div>
  )
}
