// FeatureEditor.jsx
//
// Strukturierter Editor für Homebrew-Class-/Subclass-/Race-Features.
// Die ausgewählten Felder werden zum entries-Text komponiert SO dass
// die existierenden Sheet-Parser (detectActionSlot, parseFeatureEffect,
// findCharges) sie automatisch erkennen — der User braucht kein
// 5etools-Magic-Wording im Kopf zu haben.
//
// Output-Shape: 5etools `classFeature`-konform — also direkt von der
// Engine konsumierbar wenn der Feature in __activeFeatures landet.

import { useState, useEffect, useMemo } from 'react'
import EntryRenderer from '../../../character-builder/components/ui/EntryRenderer'
import { loadClassList } from '../../../character-builder/lib/dataLoader'
import SpellListLink from './SpellListLink'
import { mergeEdited } from '../../lib/editMerge'
import { entriesToText, textToEntries } from './entryText'
import EditorExtras from '../EditorExtras'
import RulesText from './RulesText'

// Felder, die das Formular schreibt — alles andere am Eintrag bleibt, und
// was im Formular unberührt bleibt, wird unverändert zurückgeschrieben.
const MANAGED = ['name', 'source', 'level', 'className', 'classSource', 'entries', 'spellListIds']
// Ein eigener Absatz mit der Nutzungs-Regel steht in den Uses-Feldern.
const USES_RE = /\byou can use this feature\b|\bregain (?:all )?expended uses\b/i

const ACTION_OPTS = [
  { v: 'passive',  l: 'Passiv (kein Action-Cost)' },
  { v: 'action',   l: 'Action' },
  { v: 'bonus',    l: 'Bonus Action' },
  { v: 'reaction', l: 'Reaction' },
]
const REST_OPTS = [
  { v: 'none',  l: 'Unbegrenzt (kein Limit)' },
  { v: 'short', l: 'pro Short Rest' },
  { v: 'long',  l: 'pro Long Rest' },
  { v: 'day',   l: 'pro Day' },
  { v: 'combat',l: 'pro Combat' },
  { v: 'turn',  l: 'pro Turn' },
  { v: 'round', l: 'pro Round' },
]
const USES_BASIS = [
  { v: 'fixed',     l: 'Feste Anzahl' },
  { v: 'profBonus', l: 'gleich Proficiency Bonus' },
  { v: 'cha',       l: 'gleich CHA Mod' },
  { v: 'wis',       l: 'gleich WIS Mod' },
  { v: 'int',       l: 'gleich INT Mod' },
]
const DAMAGE_TYPES = [
  '', 'acid', 'bludgeoning', 'cold', 'fire', 'force', 'lightning',
  'necrotic', 'piercing', 'poison', 'psychic', 'radiant', 'slashing', 'thunder',
]
// Fallback bis die echten Klassendaten geladen sind — danach kommt die
// Liste datengetrieben aus loadClassList (beide Editionen, Union).
const CLASS_OPTS_FALLBACK = [
  '', 'Barbarian','Bard','Cleric','Druid','Fighter','Monk','Paladin',
  'Ranger','Rogue','Sorcerer','Warlock','Wizard','Artificer',
]

const ACTION_PREFIX = {
  action:   'As an action, ',
  bonus:    'As a bonus action, ',
  reaction: 'As a reaction, ',
}

// Entwurf → entries[]: Beschreibung (alle Absätze; Listen/Tabellen als
// JSON), Action-Präfix und Schaden im ersten Absatz, Nutzungs-Satz am Ende.
function buildEntries({ description, actionType, damageDice, damageType, usesCount, usesBasis, restType, usesInText }) {
  const parts = textToEntries(description)
  const flat = parts.filter(p => typeof p === 'string').join(' ')
  const prefix = ACTION_PREFIX[actionType] || ''
  let firstIdx = parts.findIndex(p => typeof p === 'string')
  if (firstIdx < 0 && (prefix || damageDice)) { parts.unshift(''); firstIdx = 0 }
  if (firstIdx >= 0) {
    let main = parts[firstIdx]
    const phrase = prefix.replace(/,\s*$/, '').toLowerCase()
    if (prefix && !flat.toLowerCase().includes(phrase)) {
      main = prefix + (main.charAt(0).toLowerCase() + main.slice(1))
    }
    if (damageDice && !/damage/i.test(flat)) {
      const typeSuffix = damageType ? ` ${damageType}` : ''
      const dmgPhrase = `you deal an extra {@damage ${damageDice}}${typeSuffix} damage`
      main = main.trim()
        ? main + (main.trim().endsWith('.') ? ' ' : '. ') + dmgPhrase + '.'
        : dmgPhrase.charAt(0).toUpperCase() + dmgPhrase.slice(1) + '.'
    }
    parts[firstIdx] = main
  }
  if (!usesInText && usesBasis !== 'none' && restType !== 'none') {
    const restWord = (REST_OPTS.find(o => o.v === restType)?.l.replace('pro ', '') || 'long rest').toLowerCase()
    if (usesBasis === 'fixed') {
      const n = parseInt(usesCount, 10) || 1
      parts.push(`You can use this feature ${n} time${n > 1 ? 's' : ''}, and you regain expended uses when you finish a ${restWord}.`)
    } else if (usesBasis === 'profBonus') {
      parts.push(`You can use this feature a number of times equal to your proficiency bonus, and you regain expended uses when you finish a ${restWord}.`)
    } else {
      parts.push(`You can use this feature a number of times equal to your ${usesBasis.toUpperCase()} modifier (minimum once), and you regain expended uses when you finish a ${restWord}.`)
    }
  }
  return parts.filter(p => p !== '')
}

// Gespeicherter Eintrag → Formular-Entwurf.
function initFeatureDraft(entry) {
  const all = Array.isArray(entry?.entries) ? entry.entries : []
  const flat = all.filter(e => typeof e === 'string').join(' ')
  let actionType = 'passive'
  if (/\bas a bonus action\b/i.test(flat)) actionType = 'bonus'
  else if (/\bas a reaction\b/i.test(flat)) actionType = 'reaction'
  else if (/\bas an action\b/i.test(flat)) actionType = 'action'
  const dmgM = flat.match(/\{@damage\s+([^|}]+)\}\s*(\w+)?/i) || flat.match(/(\d+d\d+(?:\s*\+\s*\d+)?)\s+(\w+)?\s*damage/i)
  const damageDice = dmgM ? dmgM[1].trim().replace(/\s+/g, '') : ''
  const damageType = dmgM && DAMAGE_TYPES.includes((dmgM[2] || '').toLowerCase()) ? dmgM[2].toLowerCase() : ''
  let usesBasis = 'none', restType = 'none', usesCount = 1
  if (/equal to your proficiency bonus/i.test(flat)) usesBasis = 'profBonus'
  else {
    const abM = flat.match(/equal to your (cha|wis|int|charisma|wisdom|intelligence) modifier/i)
    if (abM) usesBasis = abM[1].slice(0, 3).toLowerCase()
  }
  const cnt = flat.match(/\b(\d+)\s+times?\b/i)
  if (usesBasis === 'none' && cnt) { usesBasis = 'fixed'; usesCount = parseInt(cnt[1], 10) }
  if (/\bshort rest\b/i.test(flat)) restType = 'short'
  else if (/\blong rest\b/i.test(flat)) restType = 'long'
  else if (/\bper combat\b/i.test(flat)) restType = 'combat'
  else if (/\bper day\b/i.test(flat)) restType = 'day'
  if (usesBasis !== 'none' && restType === 'none') restType = 'long'
  // Ein eigener Nutzungs-Absatz wandert in die Uses-Felder; steht die Regel
  // mitten im Text, bleibt sie dort und wird nicht doppelt angehängt.
  const usesIdx = all.findIndex(e => typeof e === 'string' && USES_RE.test(e))
  const body = usesIdx >= 0 ? all.filter((_, i) => i !== usesIdx) : [...all]
  // Action-Präfix am Anfang des ersten Absatzes kommt beim Speichern zurück.
  const firstIdx = body.findIndex(e => typeof e === 'string')
  if (firstIdx >= 0) {
    for (const p of Object.values(ACTION_PREFIX)) {
      if (body[firstIdx].toLowerCase().startsWith(p.toLowerCase())) {
        const rest = body[firstIdx].slice(p.length)
        body[firstIdx] = rest.charAt(0).toUpperCase() + rest.slice(1)
        break
      }
    }
  }
  return {
    name: entry?.name || '',
    source: entry?.source || 'HB',
    level: entry?.level ?? 1,
    classId: entry?.className || '',
    actionType,
    damageDice,
    damageType,
    usesCount,
    usesBasis,
    restType,
    usesInText: usesBasis !== 'none' && usesIdx < 0,
    description: entriesToText(body),
    spellListIds: Array.isArray(entry?.spellListIds) ? entry.spellListIds : [],
    _localMeta: entry?._localMeta || {},
  }
}

// Formular-Entwurf → Eintrag (rein).
function buildFeature(draft, entry) {
  return {
    name: draft.name.trim() || 'Unbenannt',
    source: draft.source.trim() || 'HB',
    level: parseInt(draft.level, 10) || 1,
    ...(draft.classId ? { className: draft.classId } : {}),
    // classSource nur behalten, solange die Klasse dieselbe bleibt.
    ...(draft.classId && draft.classId === entry?.className && entry?.classSource ? { classSource: entry.classSource } : {}),
    entries: buildEntries(draft),
    ...(draft.spellListIds?.length ? { spellListIds: draft.spellListIds } : {}),
    _localMeta: draft._localMeta,
  }
}

export default function FeatureEditor({ entry, onSave, onCancel }) {
  const init = useMemo(() => initFeatureDraft(entry), [entry])
  const [draft, setDraft] = useState(init)

  const set = (k, v) => setDraft(d => ({ ...d, [k]: v }))
  // Klassen datengetrieben (Union 5e + 5.5e); '' = klassenfrei bleibt vorn.
  const [classOpts, setClassOpts] = useState(CLASS_OPTS_FALLBACK)
  useEffect(() => {
    let cancelled = false
    Promise.all([loadClassList('5e').catch(() => []), loadClassList('5.5e').catch(() => [])])
      .then(([a, b]) => {
        if (cancelled) return
        const names = [...new Set([...(a || []), ...(b || [])].map(c => c?.name).filter(Boolean))].sort()
        if (names.length) setClassOpts(['', ...names])
      })
    return () => { cancelled = true }
  }, [])
  // Uses-Basis gewählt, aber noch kein Reset-Zeitpunkt → Long Rest als
  // sinnvoller Default (vorher wurde die Uses-Klausel stumm verworfen).
  // Wer die Uses-Felder ändert, bekommt den erzeugten Nutzungs-Satz.
  const setUses = (k, v) => setDraft(d => ({ ...d, [k]: v, usesInText: false }))
  const setUsesBasis = (v) => setDraft(d => ({
    ...d, usesBasis: v, usesInText: false,
    restType: (v !== 'none' && d.restType === 'none') ? 'long' : d.restType,
  }))

  // Fertiger Eintrag — für Prüfliste, Spiel-Vorschau und Speichern.
  const built = mergeEdited(entry, buildFeature(draft, entry), buildFeature(init, entry), MANAGED)
  function commit() {
    if (!String(draft.name || '').trim()) {
      alert('Bitte einen Feature-Namen eingeben.')
      return
    }
    onSave(built)
  }

  const previewEntries = buildEntries(draft)

  return (
    <div style={ed.wrap}>
      <div style={ed.headerRow}>
        <input value={draft.name} onChange={e => set('name', e.target.value)}
          placeholder="Feature-Name" style={{ ...ed.input, flex: 1, fontSize: 18, fontWeight: 700 }} />
        <input value={draft.source} onChange={e => set('source', e.target.value)}
          placeholder="Source" style={{ ...ed.input, width: 160 }} />
      </div>

      <div style={ed.grid}>
        <Field label="Level (Klassen-Stufe)">
          <input type="number" min="1" max="20" value={draft.level}
            onChange={e => set('level', parseInt(e.target.value, 10) || 1)} style={ed.input} />
        </Field>
        <Field label="Klasse (optional)">
          <select value={draft.classId} onChange={e => set('classId', e.target.value)} style={ed.input}>
            {classOpts.map(c => <option key={c} value={c}>{c || '(klassenfrei — gilt für den ganzen Charakter)'}</option>)}
          </select>
        </Field>
        <Field label="Action-Cost">
          <select value={draft.actionType} onChange={e => set('actionType', e.target.value)} style={ed.input}>
            {ACTION_OPTS.map(o => <option key={o.v} value={o.v}>{o.l}</option>)}
          </select>
        </Field>
      </div>

      <div style={ed.grid}>
        <Field label="Damage (Würfel)">
          <input value={draft.damageDice} onChange={e => set('damageDice', e.target.value)}
            placeholder="z.B. 1d6 oder 2d8 + 4" style={ed.input} />
        </Field>
        <Field label="Damage-Typ">
          <select value={draft.damageType} onChange={e => set('damageType', e.target.value)} style={ed.input}>
            {DAMAGE_TYPES.map(t => <option key={t} value={t}>{t || '(keiner)'}</option>)}
          </select>
        </Field>
      </div>

      <div style={ed.grid}>
        <Field label="Uses — Basis">
          <select value={draft.usesBasis} onChange={e => setUsesBasis(e.target.value)} style={ed.input}>
            <option value="none">— kein Use-Limit —</option>
            {USES_BASIS.map(o => <option key={o.v} value={o.v}>{o.l}</option>)}
          </select>
        </Field>
        {draft.usesBasis === 'fixed' && (
          <Field label="Anzahl Uses">
            <input type="number" min="1" value={draft.usesCount}
              onChange={e => setUses('usesCount', parseInt(e.target.value, 10) || 1)} style={ed.input} />
          </Field>
        )}
        {draft.usesBasis !== 'none' && (
          <Field label="Reset">
            <select value={draft.restType} onChange={e => setUses('restType', e.target.value)} style={ed.input}>
              {REST_OPTS.map(o => <option key={o.v} value={o.v}>{o.l}</option>)}
            </select>
          </Field>
        )}
      </div>

      <Field label="Beschreibung (Effekt)">
        <RulesText value={draft.description} onChange={v => set('description', v)}
          rows={6} placeholder="Beschreibe, was das Feature macht. Absätze mit Leerzeile trennen. Action-Präfix und Nutzungs-Satz hängt das Programm aus den Feldern oben an."
          style={{ ...ed.input, width: '100%', resize: 'vertical', fontFamily: 'inherit' }} />
      </Field>

      <SpellListLink value={draft.spellListIds}
        onChange={(v) => set('spellListIds', v)}
        whatHasIt="dieses Feature" />

      <div style={ed.preview}>
        <div style={ed.label}>Vorschau (so wird's gespeichert + im Sheet gerendert)</div>
        <div style={{
          padding: '10px 14px',
          background: 'var(--bg-elevated)',
          border: '1px solid var(--border-subtle)', borderRadius: 8,
        }}>
          <div style={{ fontWeight: 700, color: 'var(--accent)', marginBottom: 4 }}>
            {draft.name || '(unbenannt)'}
            <span style={{ marginLeft: 8, fontSize: 11, color: 'var(--text-dim)' }}>
              {draft.classId} · L{draft.level} · {draft.source}
            </span>
          </div>
          {previewEntries.length > 0 && <EntryRenderer entries={previewEntries} />}
        </div>
      </div>

      <EditorExtras kind="features" entry={built} />
      <div style={ed.footer}>
        <button type="button" onClick={onCancel} style={ed.cancelBtn}>Abbrechen</button>
        <button type="button" onClick={commit} style={ed.saveBtn}>Speichern</button>
      </div>
    </div>
  )
}

function Field({ label, children }) {
  return (
    <div>
      <div style={ed.label}>{label}</div>
      {children}
    </div>
  )
}

const ed = {
  wrap: { padding: 20, borderRadius: 12, background: 'var(--bg-elevated)', border: '1px solid var(--border)', marginBottom: 16 },
  headerRow: { display: 'flex', gap: 8, marginBottom: 16 },
  grid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12, marginBottom: 16 },
  label: { fontSize: 11, fontWeight: 700, color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 4 },
  input: { width: '100%', padding: '8px 10px', fontSize: 13, background: 'var(--bg-inset)', color: 'var(--text-primary)', border: '1px solid var(--border)', borderRadius: 6, fontFamily: 'inherit' },
  preview: { marginBottom: 16 },
  footer: { display: 'flex', gap: 8, justifyContent: 'flex-end' },
  cancelBtn: { padding: '8px 16px', borderRadius: 8, border: '1px solid var(--border)', background: 'transparent', color: 'var(--text-secondary)', cursor: 'pointer', fontFamily: 'inherit', fontSize: 13 },
  saveBtn: { padding: '8px 20px', borderRadius: 8, border: '2px solid var(--accent)', background: 'var(--accent)', color: 'var(--bg-base, #111)', cursor: 'pointer', fontFamily: 'inherit', fontSize: 13, fontWeight: 700 },
}
