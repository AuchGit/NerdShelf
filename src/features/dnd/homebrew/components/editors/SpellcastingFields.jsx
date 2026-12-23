// SpellcastingFields.jsx
//
// Zauberwirken einer eigenen Klasse oder Subklasse — derselbe Bereich in
// Klassen- und Subklassen-Editor. Schreibt die 5etools-Felder
// casterProgression, spellcastingAbility, cantripProgression,
// spellsKnownProgression, preparedSpells / preparedSpellsProgression und die
// NerdShelf-Felder spellcastingType, spellListClass, spellbook. Was leer
// bleibt, übernimmt die offizielle Klasse mit derselben Progression (siehe
// spellcastingRules.homebrewSpellcastingRules) — die Tabelle zeigt diese
// Werte, damit man sieht, was gilt.

import { useEffect, useMemo, useState } from 'react'
import { Field, ek } from './editorKit'
import { loadClassList } from '../../../character-builder/lib/dataLoader'
import { SPELLCASTING_RULES, homebrewSpellcastingRules } from '../../../character-builder/lib/spellcastingRules'

const ABILITIES = ['str', 'dex', 'con', 'int', 'wis', 'cha']
const CASTER_PROGS = [
  { v: '', l: 'Kein Zauberwirker' },
  { v: 'full', l: 'Voll (Wizard, Cleric …)' },
  { v: 'half', l: 'Halb (Paladin, Ranger)' },
  { v: '1/3', l: 'Drittel (Eldritch Knight)' },
  { v: 'artificer', l: 'Artificer (aufgerundet)' },
  { v: 'pact', l: 'Pact Magic (Warlock)' },
]
const LEVELS = Array.from({ length: 20 }, (_, i) => i + 1)

function prepMode(v) {
  if (Array.isArray(v.preparedSpellsProgression)) return 'table'
  if (typeof v.preparedSpells === 'string' && v.preparedSpells.trim()) {
    return /\/\s*2/.test(v.preparedSpells) ? 'half' : 'full'
  }
  return 'default'
}

// Werte einer offiziellen Klasse in die Felder übernehmen.
function presetFrom(name, ability) {
  const r = SPELLCASTING_RULES[name]
  if (!r) return null
  const patch = {
    spellcastingType: r.type,
    cantripProgression: (r.cantripsKnown || []).some(n => n > 0) ? [...r.cantripsKnown] : undefined,
    spellsKnownProgression: r.type === 'known' ? [...(r.spellsKnown || [])] : undefined,
    preparedSpells: undefined,
    preparedSpellsProgression: undefined,
    spellbook: r.hasSpellbook ? true : undefined,
  }
  if (r.type === 'prepared') {
    if (r.preparedTable) patch.preparedSpellsProgression = [...r.preparedTable]
    else if (r.preparedFormula) {
      const half = r.preparedFormula(4, 0) <= 2
      patch.preparedSpells = half ? `<$level$> / 2 + <$${ability}_mod$>` : `<$level$> + <$${ability}_mod$>`
    }
  }
  return patch
}

export default function SpellcastingFields({ value, onChange, ownListName, isSubclass = false }) {
  const v = useMemo(() => value || {}, [value])
  const isCaster = !!v.casterProgression
  const ability = v.spellcastingAbility || 'int'

  // Zauberlisten: offizielle und eigene Zauberklassen (datengetrieben).
  const [listOpts, setListOpts] = useState([])
  useEffect(() => {
    let cancelled = false
    Promise.all([loadClassList('5e').catch(() => []), loadClassList('5.5e').catch(() => [])])
      .then(([a, b]) => {
        if (cancelled) return
        const names = new Set()
        for (const c of [...(a || []), ...(b || [])]) {
          if (c?.name && c.casterProgression && c.name !== ownListName) names.add(c.name)
        }
        setListOpts([...names].sort())
      })
    return () => { cancelled = true }
  }, [ownListName])

  // Was tatsächlich gilt (mit Werten der Vorlage für leere Felder).
  const eff = useMemo(() => homebrewSpellcastingRules({ ...v, name: ownListName }, ownListName), [v, ownListName])
  const known = (v.spellcastingType || eff?.type) === 'known'
  const mode = prepMode(v)

  const setArr = (key, base, idx, n) => {
    const arr = Array.from({ length: 20 }, (_, i) => Number(base?.[i]) || 0)
    arr[idx] = Math.max(0, parseInt(n, 10) || 0)
    onChange({ [key]: arr })
  }
  const setMode = (m) => {
    if (m === 'default') onChange({ preparedSpells: undefined, preparedSpellsProgression: undefined })
    else if (m === 'full') onChange({ preparedSpells: `<$level$> + <$${ability}_mod$>`, preparedSpellsProgression: undefined })
    else if (m === 'half') onChange({ preparedSpells: `<$level$> / 2 + <$${ability}_mod$>`, preparedSpellsProgression: undefined })
    else onChange({ preparedSpells: undefined, preparedSpellsProgression: LEVELS.map(l => (eff?.preparedTable?.[l - 1]) ?? Math.max(1, l + 3)) })
  }

  return (
    <div>
      <div style={ek.grid}>
        <Field label="Progression" hint="Bestimmt die Zauberplätze pro Stufe">
          <select value={v.casterProgression || ''} style={ek.input}
            onChange={e => onChange({ casterProgression: e.target.value || undefined })}>
            {CASTER_PROGS.map(o => <option key={o.v} value={o.v}>{o.l}</option>)}
          </select>
        </Field>
        {isCaster && (
          <Field label="Zauber-Attribut">
            <select value={ability} style={ek.input} onChange={e => onChange({ spellcastingAbility: e.target.value })}>
              {ABILITIES.map(a => <option key={a} value={a}>{a.toUpperCase()}</option>)}
            </select>
          </Field>
        )}
        {isCaster && (
          <Field label="Zauber wählen" hint="Vorbereiten: jeden Tag neu aus der ganzen Liste. Lernen: feste Zauber, Tausch beim Stufenaufstieg.">
            <select value={known ? 'known' : 'prepared'} style={ek.input}
              onChange={e => onChange({ spellcastingType: e.target.value })}>
              <option value="prepared">Vorbereiten (wie Cleric, Wizard)</option>
              <option value="known">Lernen (wie Bard, Sorcerer, Warlock)</option>
            </select>
          </Field>
        )}
        {isCaster && (
          <Field label="Zauberliste" hint="Aus welcher Klassenliste gewählt wird. Zusätzliche Zauber gibt eine verknüpfte Spell-Liste.">
            <select value={v.spellListClass || ''} style={ek.input}
              onChange={e => onChange({ spellListClass: e.target.value || undefined })}>
              <option value="">{isSubclass ? `Liste der Klasse (${ownListName || '?'})` : `Eigene Liste (${ownListName || 'diese Klasse'})`}</option>
              {listOpts.map(n => <option key={n} value={n}>Liste von {n}</option>)}
            </select>
          </Field>
        )}
      </div>

      {isCaster && (
        <>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', margin: '10px 0' }}>
            <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Werte übernehmen von</span>
            <select value="" style={{ ...ek.input, width: 'auto' }}
              onChange={e => { const p = presetFrom(e.target.value, ability); if (p) onChange(p) }}>
              <option value="">offizieller Klasse wählen…</option>
              {Object.keys(SPELLCASTING_RULES).map(n => <option key={n} value={n}>{n}</option>)}
            </select>
            {!known && (
              <>
                <span style={{ fontSize: 12, color: 'var(--text-secondary)', marginLeft: 8 }}>Vorbereitete Zauber</span>
                <select value={mode} style={{ ...ek.input, width: 'auto' }} onChange={e => setMode(e.target.value)}>
                  <option value="default">Standard der Progression</option>
                  <option value="full">Stufe + Attribut-Mod</option>
                  <option value="half">halbe Stufe + Attribut-Mod</option>
                  <option value="table">eigene Tabelle</option>
                </select>
                <label style={{ ...ek.checkRow, marginLeft: 8 }}>
                  <input type="checkbox" checked={!!v.spellbook}
                    onChange={e => onChange({ spellbook: e.target.checked || undefined })} />
                  <span>Zauberbuch (wie Wizard)</span>
                </label>
              </>
            )}
          </div>

          <div style={{ overflowX: 'auto' }}>
            <table style={{ borderCollapse: 'collapse', fontSize: 11 }}>
              <thead>
                <tr>
                  <th style={th}>Stufe</th>
                  {LEVELS.map(l => <th key={l} style={th}>{l}</th>)}
                </tr>
              </thead>
              <tbody>
                <Row label="Cantrips" values={eff?.cantripsKnown}
                  onCell={(i, n) => setArr('cantripProgression', eff?.cantripsKnown, i, n)} />
                {known && (
                  <Row label="Zauber bekannt" values={eff?.spellsKnown}
                    onCell={(i, n) => setArr('spellsKnownProgression', eff?.spellsKnown, i, n)} />
                )}
                {!known && mode === 'table' && (
                  <Row label="Vorbereitet" values={v.preparedSpellsProgression}
                    onCell={(i, n) => setArr('preparedSpellsProgression', v.preparedSpellsProgression, i, n)} />
                )}
              </tbody>
            </table>
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 6, lineHeight: 1.5 }}>
            Leere Felder übernimmt das Programm von der offiziellen Klasse mit derselben Progression;
            die Tabelle zeigt, was gilt. Zauber einer eigenen Liste: Zauber mit diesem Klassennamen
            (Tab „Spells") oder eine verknüpfte Spell-Liste.
          </div>
        </>
      )}
    </div>
  )
}

function Row({ label, values, onCell }) {
  return (
    <tr>
      <td style={{ ...td, textAlign: 'left', fontWeight: 700, whiteSpace: 'nowrap', paddingRight: 8 }}>{label}</td>
      {LEVELS.map((l, i) => (
        <td key={l} style={td}>
          <input type="number" min="0" value={values?.[i] ?? 0}
            onChange={e => onCell(i, e.target.value)}
            style={{ width: 34, padding: '2px 3px', fontSize: 11, textAlign: 'center', background: 'var(--bg-inset)', color: 'var(--text-primary)', border: '1px solid var(--border)', borderRadius: 4, fontFamily: 'inherit' }} />
        </td>
      ))}
    </tr>
  )
}

const th = { padding: '2px 3px', color: 'var(--text-dim)', fontWeight: 600, textAlign: 'center' }
const td = { padding: '1px 2px', textAlign: 'center' }
