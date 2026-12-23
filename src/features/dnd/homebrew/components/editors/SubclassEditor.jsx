// SubclassEditor.jsx
//
// Eigene SUBKLASSE für eine offizielle oder eigene Klasse (z. B. ein neuer
// Martial Archetype für den Fighter). Der dataLoader hängt sie an die
// gewählte Klasse — sie erscheint bei Erstellung und Level-Up neben den
// offiziellen Subklassen, ihre Features werden auf ihrer Stufe aktiv.
//
// Felder, die das Formular nicht kennt (additionalSpells,
// optionalfeatureProgression …), bleiben beim Speichern erhalten.

import { useEffect, useMemo, useState } from 'react'
import { Section, Field, ek } from './editorKit'
import EntryRenderer from '../../../character-builder/components/ui/EntryRenderer'
import { loadClassList } from '../../../character-builder/lib/dataLoader'
import { blankHomebrewSubclass } from '../../lib/homebrewClass'
import { entriesToText, textToEntries } from './entryText'
import SpellListLink from './SpellListLink'

const ABILITIES = [
  { v: 'str', l: 'STR' }, { v: 'dex', l: 'DEX' }, { v: 'con', l: 'CON' },
  { v: 'int', l: 'INT' }, { v: 'wis', l: 'WIS' }, { v: 'cha', l: 'CHA' },
]
const CASTER_PROGS = [
  { v: '', l: 'Keine eigene Zauberei (Klasse entscheidet)' },
  { v: '1/3', l: 'Drittel (wie Eldritch Knight)' },
  { v: 'half', l: 'Halb' },
  { v: 'full', l: 'Voll' },
  { v: 'pact', l: 'Pact Magic' },
]
const FEATURE_HINT = 'Regeltext. Formulierungen wie "as a bonus action" oder '
  + '"a number of times equal to your proficiency bonus" erkennt das Sheet automatisch.'

function initDraft(entry) {
  const e = entry?.name ? entry : blankHomebrewSubclass(entry?.source || 'HB')
  return {
    name: e.name || '',
    source: e.source || 'HB',
    shortName: e.shortName && e.shortName !== e.name ? e.shortName : '',
    className: e.className || '',
    entries: e.entries || [],
    features: (e.features || []).map(f => ({ name: f.name || '', level: f.level || 3, entries: f.entries || [] })),
    casterProgression: e.casterProgression || '',
    spellcastingAbility: e.spellcastingAbility || 'int',
    spellListIds: Array.isArray(e.spellListIds) ? e.spellListIds : [],
  }
}

export default function SubclassEditor({ entry, onSave, onCancel }) {
  const [draft, setDraft] = useState(() => initDraft(entry))
  const set = (k, v) => setDraft(d => ({ ...d, [k]: v }))

  // Klassen datengetrieben aus beiden Editionen (inkl. eigener Klassen).
  const [classes, setClasses] = useState([])
  useEffect(() => {
    let cancelled = false
    Promise.all([loadClassList('5e').catch(() => []), loadClassList('5.5e').catch(() => [])])
      .then(([a, b]) => {
        if (cancelled) return
        const byName = new Map()
        for (const c of [...(a || []), ...(b || [])]) if (c?.name && !byName.has(c.name)) byName.set(c.name, c)
        setClasses([...byName.values()].sort((x, y) => x.name.localeCompare(y.name)))
      })
    return () => { cancelled = true }
  }, [])
  const cls = useMemo(() => classes.find(c => c.name === draft.className) || null, [classes, draft.className])
  const subLevel = cls?.subclassLevel || 3

  const addFeature = () => set('features', [...draft.features, { name: '', level: subLevel, entries: [''] }])
  const patchFeature = (i, patch) => set('features', draft.features.map((f, x) => (x === i ? { ...f, ...patch } : f)))
  const removeFeature = (i) => set('features', draft.features.filter((_, x) => x !== i))

  function commit() {
    if (!draft.name.trim()) { alert('Bitte einen Namen für die Subklasse eingeben.'); return }
    if (!draft.className) { alert('Bitte die Klasse wählen, zu der die Subklasse gehört.'); return }
    const { _localMeta, ...orig } = entry || {}
    const out = {
      ...orig,
      name: draft.name.trim(),
      source: draft.source.trim() || 'HB',
      shortName: draft.shortName.trim() || draft.name.trim(),
      className: draft.className,
      entries: draft.entries,
      features: draft.features
        .filter(f => String(f.name || '').trim())
        .map(f => ({ name: f.name.trim(), level: parseInt(f.level, 10) || 1, entries: f.entries || [] }))
        .sort((a, b) => a.level - b.level),
      _localMeta: _localMeta || {},
    }
    if (cls?.source && !out.classSource) out.classSource = cls.source
    if (draft.casterProgression) {
      out.casterProgression = draft.casterProgression
      out.spellcastingAbility = draft.spellcastingAbility || 'int'
    } else {
      delete out.casterProgression
      delete out.spellcastingAbility
    }
    if (draft.spellListIds.length) out.spellListIds = draft.spellListIds
    else delete out.spellListIds
    onSave(out)
  }

  return (
    <div style={ek.wrap}>
      <div style={{ display: 'flex', gap: 8, marginBottom: 18 }}>
        <input value={draft.name} onChange={e => set('name', e.target.value)}
          placeholder="Name der Subklasse (z.B. Way of the Ashen Fist)"
          style={{ ...ek.input, flex: 1, fontSize: 18, fontWeight: 700 }} />
        <input value={draft.source} onChange={e => set('source', e.target.value)}
          placeholder="Source" style={{ ...ek.input, width: 160 }} />
      </div>

      <Section title="Zugehörigkeit" accent="#4dd0e1"
        subtitle="Die Subklasse erscheint bei dieser Klasse neben den offiziellen — bei Erstellung und Level-Up">
        <div style={ek.grid}>
          <Field label="Klasse">
            <select value={draft.className} onChange={e => set('className', e.target.value)} style={ek.input}>
              <option value="">— wählen —</option>
              {classes.map(c => <option key={c.name} value={c.name}>{c.name}{c._isHomebrew ? ' (Homebrew)' : ''}</option>)}
              {draft.className && !cls && <option value={draft.className}>{draft.className}</option>}
            </select>
          </Field>
          <Field label="Kurzname" hint="Optional — wie 'Champion' statt 'Martial Archetype: Champion'">
            <input value={draft.shortName} onChange={e => set('shortName', e.target.value)}
              placeholder={draft.name || 'wie der Name'} style={ek.input} />
          </Field>
        </div>
        {cls && (
          <div style={{ fontSize: 11, color: '#9aa3b4' }}>
            {cls.subclassTitle || 'Subclass'} — wählbar ab Stufe {subLevel}.
          </div>
        )}
      </Section>

      <Section title={`Features (${draft.features.length})`} accent="#ff9533"
        subtitle="Werden auf ihrer Stufe automatisch aktiv — Sheet und VTT lesen die Mechanik aus dem Text"
        actions={<button type="button" onClick={addFeature} style={ek.primaryMini}>+ Feature</button>}>
        {draft.features.length === 0 ? (
          <div style={ek.empty}>Noch keine Features.</div>
        ) : draft.features.map((f, i) => (
          <div key={i} style={{ ...ek.card, marginBottom: 8 }}>
            <div style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
              <input value={f.name} onChange={e => patchFeature(i, { name: e.target.value })}
                placeholder="Feature-Name" style={{ ...ek.input, flex: 1 }} />
              <input type="number" min="1" max="20" value={f.level}
                onChange={e => patchFeature(i, { level: e.target.value })}
                title="Stufe" style={{ ...ek.input, width: 70 }} />
              <button type="button" onClick={() => removeFeature(i)} style={ek.iconBtn} title="Entfernen">×</button>
            </div>
            <textarea value={entriesToText(f.entries)} rows={3}
              onChange={e => patchFeature(i, { entries: textToEntries(e.target.value) })}
              placeholder={FEATURE_HINT} style={{ ...ek.input, resize: 'vertical' }} />
          </div>
        ))}
      </Section>

      <Section title="Zauberwirken" accent="#b07afe"
        subtitle="Nur für Subklassen, die einer sonst zauberlosen Klasse Zauber geben">
        <div style={ek.grid}>
          <Field label="Progression">
            <select value={draft.casterProgression} onChange={e => set('casterProgression', e.target.value)} style={ek.input}>
              {CASTER_PROGS.map(o => <option key={o.v} value={o.v}>{o.l}</option>)}
            </select>
          </Field>
          {draft.casterProgression && (
            <Field label="Zauber-Attribut">
              <select value={draft.spellcastingAbility} onChange={e => set('spellcastingAbility', e.target.value)} style={ek.input}>
                {ABILITIES.map(a => <option key={a.v} value={a.v}>{a.l}</option>)}
              </select>
            </Field>
          )}
        </div>
      </Section>

      <SpellListLink value={draft.spellListIds}
        onChange={(v) => set('spellListIds', v)}
        whatHasIt="diese Subklasse" />

      <Section title="Beschreibung" accent="#9aa3b4">
        <textarea value={entriesToText(draft.entries)} rows={4}
          onChange={e => set('entries', textToEntries(e.target.value))}
          placeholder="Was zeichnet die Subklasse aus?" style={{ ...ek.input, resize: 'vertical' }} />
      </Section>

      {draft.features.some(f => f.name) && (
        <Section title="Vorschau" accent="#9aa3b4">
          {draft.features.filter(f => f.name)
            .sort((a, b) => (a.level || 1) - (b.level || 1)).map((f, i) => (
              <div key={i} style={{ marginBottom: 8 }}>
                <div style={{ fontWeight: 700, color: '#7aa2f7', fontSize: 13 }}>
                  {f.name}
                  <span style={{ fontSize: 11, color: '#6b7386', fontWeight: 400 }}> · Stufe {f.level}</span>
                </div>
                <EntryRenderer entries={f.entries || []} />
              </div>
            ))}
        </Section>
      )}

      <div style={ek.footer}>
        <button type="button" onClick={onCancel} style={ek.cancelBtn}>Abbrechen</button>
        <button type="button" onClick={commit} style={ek.saveBtn}>Speichern</button>
      </div>
    </div>
  )
}
