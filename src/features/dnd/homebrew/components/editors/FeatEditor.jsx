// FeatEditor.jsx
//
// Eigenes TALENT (5etools-`feat`-Aufbau). loadFeatList mischt es zu den
// offiziellen Talenten — wählbar überall, wo der Character Builder Talente
// anbietet (ASI-Stufen, Volk, Hintergrund, Custom), und auf dem Bogen aktiv.
//
// Felder, die das Formular nicht kennt (additionalSpells,
// skillProficiencies …), bleiben beim Speichern erhalten; unveränderte
// Voraussetzungen und Attributserhöhungen werden original zurückgeschrieben.

import { useEffect, useMemo, useState } from 'react'
import { Section, Field, ek } from './editorKit'
import EntryRenderer from '../../../character-builder/components/ui/EntryRenderer'
import { loadFeatList } from '../../../character-builder/lib/dataLoader'
import SpellListLink from './SpellListLink'
import EditorExtras from '../EditorExtras'
import RulesText from './RulesText'

const ABILITIES = ['str', 'dex', 'con', 'int', 'wis', 'cha']
// Beschriftungen bekannter Kategorien; welche es gibt, kommt aus den Daten.
const CATEGORY_LABELS = {
  O: 'Origin', G: 'General', FS: 'Fighting Style', 'FS:P': 'Fighting Style (Paladin)',
  'FS:R': 'Fighting Style (Ranger)', EB: 'Epic Boon', D: 'Dragonmark',
}
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

// Voraussetzungen lesen: Stufe, Attribut-Minimum (eines von mehreren), Freitext.
function readPrereq(list) {
  const arr = Array.isArray(list) ? list : []
  const first = arr[0] || {}
  const abil = {}
  for (const p of arr) {
    for (const a of (p.ability || [])) {
      for (const [k, v] of Object.entries(a || {})) if (ABILITIES.includes(k)) abil[k] = v
    }
  }
  const min = Object.values(abil)[0] || 13
  const level = typeof first.level === 'number' ? first.level : (first.level?.level || 0)
  return { level, abilities: Object.keys(abil), abilityMin: min, other: first.other || '' }
}
function buildPrereq(p, orig) {
  const { level, ability, other, ...rest } = (Array.isArray(orig) && orig[0]) || {}
  void level; void ability; void other
  const o = { ...rest }
  if (Number(p.level) > 0) o.level = Number(p.level)
  if (p.abilities.length) o.ability = p.abilities.map(k => ({ [k]: Number(p.abilityMin) || 13 }))
  if (p.other.trim()) o.other = p.other.trim()
  return Object.keys(o).length ? [o] : null
}

// Attributserhöhung: keine / fest (+n auf ein Attribut) / Wahl aus mehreren.
function readAbility(list) {
  const a = (Array.isArray(list) ? list : [])[0]
  if (!a) return { mode: 'none', fixed: 'str', from: [], amount: 1 }
  if (a.choose) return { mode: 'choose', fixed: 'str', from: a.choose.from || [], amount: a.choose.amount || 1 }
  const [k, v] = Object.entries(a).find(([key]) => ABILITIES.includes(key)) || ['str', 1]
  return { mode: 'fixed', fixed: k, from: [], amount: v || 1 }
}
function buildAbility(a) {
  const amount = Number(a.amount) || 1
  if (a.mode === 'fixed') return [{ [a.fixed]: amount }]
  if (a.mode === 'choose' && a.from.length) return [{ choose: { from: a.from, ...(amount !== 1 ? { amount } : {}) } }]
  return null
}

export default function FeatEditor({ entry, onSave, onCancel }) {
  const init = useMemo(() => ({
    name: entry?.name || '',
    source: entry?.source || 'HB',
    category: entry?.category || '',
    repeatable: !!entry?.repeatable,
    prereq: readPrereq(entry?.prerequisite),
    ability: readAbility(entry?.ability),
    entries: entry?.entries || [],
    spellListIds: Array.isArray(entry?.spellListIds) ? entry.spellListIds : [],
  }), [entry])
  const [draft, setDraft] = useState(init)
  const set = (k, v) => setDraft(d => ({ ...d, [k]: v }))
  const setPrereq = (patch) => setDraft(d => ({ ...d, prereq: { ...d.prereq, ...patch } }))
  const setAbility = (patch) => setDraft(d => ({ ...d, ability: { ...d.ability, ...patch } }))
  const toggleIn = (arr, v) => (arr.includes(v) ? arr.filter(x => x !== v) : [...arr, v])

  // Kategorien aus den offiziellen Daten (beide Editionen).
  const [categories, setCategories] = useState(Object.keys(CATEGORY_LABELS))
  useEffect(() => {
    let cancelled = false
    Promise.all([loadFeatList('5e').catch(() => []), loadFeatList('5.5e').catch(() => [])]).then(([a, b]) => {
      if (cancelled) return
      const found = [...new Set([...(a || []), ...(b || [])].map(f => f.category).filter(Boolean))].sort()
      if (found.length) setCategories(found)
    })
    return () => { cancelled = true }
  }, [])

  function buildFeat() {
    const { _localMeta, ...orig } = entry || {}
    const out = {
      ...orig,
      name: draft.name.trim(),
      source: draft.source.trim() || 'HB',
      entries: draft.entries,
      _localMeta: _localMeta || {},
    }
    if (draft.category) out.category = draft.category
    else delete out.category
    if (draft.repeatable) out.repeatable = true
    else delete out.repeatable
    if (!same(draft.prereq, init.prereq)) {
      const p = buildPrereq(draft.prereq, orig.prerequisite)
      if (p) out.prerequisite = p
      else delete out.prerequisite
    }
    if (!same(draft.ability, init.ability)) {
      const a = buildAbility(draft.ability)
      if (a) out.ability = a
      else delete out.ability
    }
    if (draft.spellListIds.length) out.spellListIds = draft.spellListIds
    else delete out.spellListIds
    return out
  }

  // Fertiger Eintrag — für Prüfliste, Spiel-Vorschau und Speichern.
  const built = buildFeat()
  function commit() {
    if (!draft.name.trim()) { alert('Bitte einen Namen für das Talent eingeben.'); return }
    onSave(built)
  }

  const p = draft.prereq
  const a = draft.ability
  return (
    <div style={ek.wrap}>
      <div style={{ display: 'flex', gap: 8, marginBottom: 18 }}>
        <input value={draft.name} onChange={e => set('name', e.target.value)}
          placeholder="Name des Talents" style={{ ...ek.input, flex: 1, fontSize: 18, fontWeight: 700 }} />
        <input value={draft.source} onChange={e => set('source', e.target.value)}
          placeholder="Source" style={{ ...ek.input, width: 160 }} />
      </div>

      <Section title="Einordnung" accent="#7aa2f7"
        subtitle="Die Kategorie bestimmt bei 5.5e, wo das Talent wählbar ist (Origin beim Hintergrund, General ab Stufe 4 …)">
        <div style={ek.grid}>
          <Field label="Kategorie">
            <select value={draft.category} onChange={e => set('category', e.target.value)} style={ek.input}>
              <option value="">Keine (5e-Talent)</option>
              {categories.map(c => <option key={c} value={c}>{CATEGORY_LABELS[c] || c}</option>)}
            </select>
          </Field>
          <Field label="Mehrfach wählbar">
            <label style={ek.checkRow}>
              <input type="checkbox" checked={draft.repeatable} onChange={e => set('repeatable', e.target.checked)} />
              <span>Kann mehrmals genommen werden</span>
            </label>
          </Field>
        </div>
      </Section>

      <Section title="Voraussetzungen" accent="#e0af68">
        <div style={ek.grid}>
          <Field label="Ab Charakterstufe">
            <input type="number" min="0" max="20" value={p.level}
              onChange={e => setPrereq({ level: parseInt(e.target.value, 10) || 0 })} style={ek.input} />
          </Field>
          <Field label="Mindestwert" hint="Gilt für eines der markierten Attribute">
            <input type="number" min="1" max="30" value={p.abilityMin}
              onChange={e => setPrereq({ abilityMin: parseInt(e.target.value, 10) || 13 })} style={ek.input} />
          </Field>
        </div>
        <Field label="Attribut (eines davon)">
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
            {ABILITIES.map(k => (
              <button key={k} type="button" onClick={() => setPrereq({ abilities: toggleIn(p.abilities, k) })}
                style={p.abilities.includes(k) ? ek.chipOn : ek.chip}>{k.toUpperCase()}</button>
            ))}
          </div>
        </Field>
        <Field label="Sonstiges">
          <input value={p.other} onChange={e => setPrereq({ other: e.target.value })}
            placeholder="z.B. Mitglied der Diebesgilde" style={ek.input} />
        </Field>
      </Section>

      <Section title="Attributserhöhung" accent="#9ece6a">
        <div style={{ display: 'flex', gap: 4, marginBottom: 8 }}>
          {[['none', 'Keine'], ['fixed', 'Fest'], ['choose', 'Zur Wahl']].map(([v, l]) => (
            <button key={v} type="button" onClick={() => setAbility({ mode: v })} style={a.mode === v ? ek.segOn : ek.seg}>{l}</button>
          ))}
        </div>
        {a.mode !== 'none' && (
          <div style={ek.grid}>
            {a.mode === 'fixed' && (
              <Field label="Attribut">
                <select value={a.fixed} onChange={e => setAbility({ fixed: e.target.value })} style={ek.input}>
                  {ABILITIES.map(k => <option key={k} value={k}>{k.toUpperCase()}</option>)}
                </select>
              </Field>
            )}
            <Field label="Um">
              <input type="number" min="1" max="4" value={a.amount}
                onChange={e => setAbility({ amount: parseInt(e.target.value, 10) || 1 })} style={ek.input} />
            </Field>
          </div>
        )}
        {a.mode === 'choose' && (
          <Field label="Wählbar aus">
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
              {ABILITIES.map(k => (
                <button key={k} type="button" onClick={() => setAbility({ from: toggleIn(a.from, k) })}
                  style={a.from.includes(k) ? ek.chipOn : ek.chip}>{k.toUpperCase()}</button>
              ))}
            </div>
          </Field>
        )}
      </Section>

      <Section title="Regeltext" accent="#ff9533"
        subtitle="Formulierungen wie offizielle Talente — das Sheet liest Aktionen, Ressourcen und Boni aus dem Text">
        <RulesText entries={draft.entries} rows={6}
          onEntries={v => set('entries', v)}
          placeholder="Absätze durch eine Leerzeile trennen." style={{ ...ek.input, resize: 'vertical' }} />
        {draft.entries.length > 0 && <div style={{ marginTop: 8 }}><EntryRenderer entries={draft.entries} /></div>}
      </Section>

      <SpellListLink value={draft.spellListIds}
        onChange={(v) => set('spellListIds', v)}
        whatHasIt="dieses Talent" />

      <EditorExtras kind="feats" entry={built} />
      <div style={ek.footer}>
        <button type="button" onClick={onCancel} style={ek.cancelBtn}>Abbrechen</button>
        <button type="button" onClick={commit} style={ek.saveBtn}>Speichern</button>
      </div>
    </div>
  )
}
