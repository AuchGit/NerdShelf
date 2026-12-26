// components/sheet/FeaturesTab.jsx
// Species / background / class skills / feats — reference display.

import { useState, useEffect, useMemo } from 'react'
import EntryRenderer from '../ui/EntryRenderer'
import FiveEToolsLink from '../ui/FiveEToolsLink'
import CrossEditionPill from '../ui/CrossEditionPill'
import { Section, TraitPill, CardColorPicker } from './SheetKit'
import { getColorMarker, setColorMarker, colorStripeStyle } from '../../lib/cardColors'
import { getCustomNote, setCustomNote } from '../../lib/customNotes'
import { DEFAULT_PILL_COLORS } from '../../lib/pillColors'
import { S } from './sheetStyles'
import { formatToolName, formatSkillName, STANDARD_LANGUAGES, STANDARD_TOOLS } from '../../lib/sheetUtils'
import { parseFeatureChoices } from '../../lib/choiceParser'
import { listAvailableVariants, setVariantEnabled } from '../../lib/optionalFeatureVariants'
import { favoriteKey } from '../../lib/favorites'
import { FavoriteToggle } from './OverviewTab'
import { parseFeatureEffect } from '../../lib/featureEffectParser'
import { DAMAGE_TYPE_COLOR } from '../../lib/spellEffectParser'
import { listHomebrew } from '../../../homebrew/lib/homebrewStore'
import { assignedSpellLists, setSpellListAssigned, SPELL_LIST_CARRIER_KINDS } from '../../lib/characterSpellLists'

// Homebrew-Spell-Listen: zeigt alle vorhandenen Listen mit Checkbox für die
// DIREKTE Zuordnung an diesen Charakter, und markiert die Listen, die
// ohnehin schon über Rasse / Background / Klasse / Talent / Feature / Item gelten.
function HomebrewSpellListSection({ character, updateCharacter }) {
  const [lists, setLists] = useState(null)
  const [carriers, setCarriers] = useState(null)
  useEffect(() => {
    let cancelled = false
    Promise.all(SPELL_LIST_CARRIER_KINDS.map(k => listHomebrew(k).catch(() => []))).then((all) => {
      if (cancelled) return
      const byKind = {}
      SPELL_LIST_CARRIER_KINDS.forEach((k, i) => { byKind[k] = all[i] || [] })
      setLists(byKind.spelllists)
      setCarriers(byKind)
    })
    return () => { cancelled = true }
  }, [])

  const directIds = useMemo(
    () => new Set((character?.homebrewSpellLists || []).map(String)),
    [character?.homebrewSpellLists],
  )
  // Alles was gilt — inklusive der über Träger-Einträge vererbten Listen.
  const activeIds = useMemo(() => {
    if (!carriers) return new Set()
    return new Set(assignedSpellLists(character, carriers).map(l => String(l?._localMeta?.id)))
  }, [character, carriers])

  if (!lists || lists.length === 0) return null
  return (
    <Section title="Homebrew-Spell-Listen">
      <p style={{ fontSize: 11, color: 'var(--color-text-muted)', margin: '0 0 8px' }}>
        Erweitern die wählbaren Zauber: vorbereitende Zauberwirker finden sie im
        Vorbereiten-Dialog, lernende beim Level-Up. Listen, die an Rasse,
        Background, Klasse, Subklasse, Talent, Feature oder einem ausgerüsteten
        Item hängen, gelten automatisch — hier kannst du zusätzlich von Hand zuordnen.
      </p>
      {lists.map(l => {
        const id = String(l?._localMeta?.id || '')
        if (!id) return null
        const direct = directIds.has(id)
        const inherited = activeIds.has(id) && !direct
        return (
          <label key={id}
            style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4, fontSize: 12, cursor: 'pointer' }}
            title={inherited ? 'Gilt bereits über einen Homebrew-Eintrag' : undefined}>
            <input type="checkbox" checked={direct || inherited} disabled={inherited}
              onChange={(e) => updateCharacter('homebrewSpellLists', setSpellListAssigned(character, id, e.target.checked))} />
            <span style={{ fontWeight: 700, color: (direct || inherited) ? 'var(--color-accent)' : 'var(--color-text-muted)' }}>
              {l.name}
            </span>
            <span style={{ fontSize: 10, color: 'var(--color-text-muted)' }}>
              {(l.spells || []).length} Zauber
              {Array.isArray(l.classes) && l.classes.length ? ` · nur ${l.classes.join(', ')}` : ''}
              {inherited ? ' · über Homebrew-Eintrag' : ''}
            </span>
          </label>
        )
      })}
    </Section>
  )
}

function getFeatBonusSummary(character) {
  const result = []
  for (const feat of (character.feats || [])) {
    // "Origin" badge in the list = either the race-granted feat (5e
    // Variant Human style, stored as _isOriginFeat) OR the 5.5e
    // background feat (stored via chosenAt.source === 'background'
    // by Step5Background). Both are taken at character creation and
    // are conceptually the same slot.
    const isOrigin = !!feat._isOriginFeat || feat.chosenAt?.source === 'background'
    const entry = { name: feat.featId, source: feat.source, isOrigin, bonuses: [], spells: [] }
    for (const [key, val] of Object.entries(feat.abilityBonus || {})) {
      if (val) entry.bonuses.push(`+${val} ${key.toUpperCase()}`)
    }
    for (const [key, val] of Object.entries(feat.choices?.abilityBonus || {})) {
      if (val) entry.bonuses.push(`+${val} ${key.toUpperCase()}`)
    }
    const spells = feat.choices?.spells || []
    if (spells.length > 0) {
      entry.spells = spells.map(s => typeof s === 'string' ? s : s?.name).filter(Boolean)
    }
    result.push(entry)
  }
  return result
}

const SIZE_LABELS = { M: 'Medium', S: 'Small', L: 'Large', T: 'Tiny', H: 'Huge' }

export default function FeaturesTab({ character, computed, updateCharacter, applyCharacter, expanded, setExpanded }) {
  const featBonuses = getFeatBonusSummary(character)
  const [featDataMap, setFeatDataMap] = useState({})
  const [expandedFeat, setExpandedFeat] = useState(null)
  // ExpandedSet wird vom Parent geliefert (CharacterSheetPage hält den
  // Set damit er Tab-Switches überlebt). Fallback auf lokalen State
  // wenn die Props mal nicht gesetzt sind (z.B. anderer Aufrufer in
  // der GM-Session-Ansicht).
  const [localExpanded, setLocalExpanded] = useState(() => new Set())
  // Nur eine echte Menge übernehmen — alles andere würde beim Aufklappen abstürzen.
  const expandedSet = expanded instanceof Set ? expanded : localExpanded
  const toggleExpand = (key) => {
    const next = new Set(expandedSet)
    if (next.has(key)) next.delete(key); else next.add(key)
    if (setExpanded && expanded instanceof Set) setExpanded(next); else setLocalExpanded(next)
  }

  // Unresolved subclass-feature choices. CharacterSheetPage attaches
  // `character.__activeFeatures` = [{name, entries, classId, …}]; we
  // run each through parseFeatureChoices and surface any that the
  // player hasn't decided yet. The picker writes to
  // `cls.featureChoices[featureName]` which computeProficiencies
  // applies on the next compute pass.
  //
  // Expertise pickers have dynamic options (the character's current
  // skill proficiencies) so we resolve them here against the current
  // skill set; everything else uses the static `options` list the
  // parser returned.
  // RAW-konforme Eligibility-Sets: Skills/Languages/Tools die der
  // Charakter HAT — diese müssen je nach Choice-Type entweder Voraus-
  // setzung (Expertise) ODER Ausschluss (Languages/Tools die man schon
  // hat darf man nicht nochmal wählen) sein.
  // Quelle: computed.proficiencies (vom rulesEngine, voll aggregiert).
  const proficiencyState = useMemo(() => {
    const profs = computed?.proficiencies || {}
    const skillMap = profs.skills || {}   // { 'stealth': 'proficient' | 'expertise' }
    return {
      proficientSkills:  Object.entries(skillMap).filter(([, v]) => v === 'proficient' || v === 'expertise').map(([k]) => k),
      expertiseSkills:   new Set(Object.entries(skillMap).filter(([, v]) => v === 'expertise').map(([k]) => k)),
      languages:         new Set((profs.languages || []).map(l => String(l).toLowerCase())),
      tools:             new Set(Object.keys(profs.tools || {}).map(k => String(k).toLowerCase())),
    }
  }, [computed])

  // Eligible für expertise: nur Skills die proficient sind UND noch
  // NICHT expertise (RAW: "with which you lack Expertise").
  const eligibleExpertiseSkills = useMemo(() => {
    return proficiencyState.proficientSkills.filter(s => !proficiencyState.expertiseSkills.has(s))
  }, [proficiencyState])

  // Backwards-compat: einige Use-Sites benutzen noch den alten Namen.
  const proficientSkillsByClass = eligibleExpertiseSkills

  // Resolved-state map keyed by the choice descriptor's id so the
  // same-named feature at different class levels (Bard Expertise
  // L3 + L10, Rogue Expertise L1 + L6) doesn't share a slot. Storage
  // path on the character is `cls.featureChoices[choice.id]`.
  const unresolvedChoices = useMemo(() => {
    const list = []
    const features = character?.__activeFeatures || []
    for (const f of features) {
      const choices = parseFeatureChoices(f)
      if (choices.length === 0) continue
      const cls = (character.classes || []).find(c => c.classId === f.classId)
      const stored = cls?.featureChoices || {}
      for (const ch of choices) {
        const current = stored[ch.id]
        // Multi-select Pick-Types: expertise, languageProficiency, toolProficiency
        // → fertig wenn array-length >= count
        // Single-select: skillProficiency, savingThrowProficiency → fertig wenn .value gesetzt
        const isMulti = ch.type === 'expertise'
          || ch.type === 'languageProficiency'
          || ch.type === 'toolProficiency'
        if (isMulti) {
          if (current?.id === ch.id && Array.isArray(current.value)
              && current.value.length >= ch.count) continue
        } else {
          if (current?.id === ch.id && current.value != null) continue
        }
        list.push({ classId: f.classId, featureName: f.name, level: f.level, choice: ch, current: current || null })
      }
    }
    return list
  }, [character])

  function setFeatureChoice(classId, choiceDescriptor, value) {
    const idx = (character.classes || []).findIndex(c => c.classId === classId)
    if (idx < 0) return
    updateCharacter(`classes.${idx}.featureChoices.${choiceDescriptor.id}`, {
      id: choiceDescriptor.id,
      type: choiceDescriptor.type,
      value,
    })
  }

  function toggleExpertise(classId, choiceDescriptor, skill, currentArr) {
    const cur = Array.isArray(currentArr) ? [...currentArr] : []
    const has = cur.includes(skill)
    if (has) {
      const next = cur.filter(s => s !== skill)
      setFeatureChoice(classId, choiceDescriptor, next)
      return
    }
    if (cur.length >= choiceDescriptor.count) return
    setFeatureChoice(classId, choiceDescriptor, [...cur, skill])
  }

  // Multi-Select Toggle für language/tool — gleiche Logik wie expertise
  // aber ohne die "must already be proficient"-Constraint.
  function toggleMulti(classId, choiceDescriptor, value, currentArr) {
    const cur = Array.isArray(currentArr) ? [...currentArr] : []
    const has = cur.includes(value)
    if (has) {
      setFeatureChoice(classId, choiceDescriptor, cur.filter(v => v !== value))
      return
    }
    if (cur.length >= choiceDescriptor.count) return
    setFeatureChoice(classId, choiceDescriptor, [...cur, value])
  }

  useEffect(() => {
    let cancelled = false
    async function load() {
      const { loadFeatList } = await import('../../lib/dataLoader')
      const feats = await loadFeatList(character.meta?.edition || '5e')
      if (cancelled) return
      const map = {}
      for (const f of feats) map[f.name] = f
      setFeatDataMap(map)
    }
    load()
    return () => { cancelled = true }
  }, [character.meta?.edition])

  // Pull the active background's `entries` so we can render its
  // feature text inline. 5e backgrounds have a named feature
  // (Soldier → Military Rank, Acolyte → Shelter of the Faithful);
  // 5.5e backgrounds replaced that with an Origin Feat — both end up
  // here as collapsible cards driven by whatever the data file
  // declares.
  const [bgEntries, setBgEntries] = useState(null)
  useEffect(() => {
    let cancelled = false
    async function load() {
      const id = character.background?.backgroundId
      if (!id) { setBgEntries(null); return }
      const { loadBackgroundList } = await import('../../lib/dataLoader')
      const list = await loadBackgroundList(character.meta?.edition || '5e')
      if (cancelled) return
      const match = list.find(b => b.id === id || b.name === id.split('__')[0])
      setBgEntries(match?.entries || null)
    }
    load()
    return () => { cancelled = true }
  }, [character.meta?.edition, character.background?.backgroundId])

  const raceName = character.species.raceId?.split('__')[0] || '—'
  const subraceName = character.species.subraceId?.split('__')[0] || ''
  const bgId = character.background.backgroundId?.split('__')[0] || '—'
  const cls = character.classes[0]

  return (
    <div className="dnd-sheet-tab-body" style={S.tabBody}>
      {/* ── Open class/subclass feature choices ──
          Fey Wanderer's "pick a skill", Gloom Stalker's "Iron Mind",
          and every similar 5.5e pattern. The picker surfaces here so
          a character whose subclass got selected before the picker
          existed can resolve their missing choices without going
          back through level-up. */}
      {updateCharacter && unresolvedChoices.length > 0 && (
        <Section title="Offene Entscheidungen">
          {unresolvedChoices.map(({ classId, featureName, level, choice, current }) => (
            <div key={`${classId}-${choice.id}`} style={S.featureCard}>
              <div style={S.featureCardHeader}>
                <div style={S.featureCardName}>
                  {featureName}{level ? ` (Lv ${level})` : ''}
                </div>
                <div style={S.featureCardSource}>{classId}</div>
              </div>
              <div style={S.featureCardBody}>
                <div style={{ color: 'var(--text-muted)', fontSize: 12, marginBottom: 6 }}>
                  {choice.label}
                </div>
                {choice.type === 'expertise' ? (
                  // Expertise picker: options come from the character's
                  // currently-proficient skills (you can only Expert
                  // something you're already Proficient in). Multi-
                  // select up to `choice.count`.
                  proficientSkillsByClass.length === 0 ? (
                    <div style={{ color: 'var(--text-dim)', fontSize: 12, fontStyle: 'italic' }}>
                      Keine Skill-Proficiencies gefunden — wähle erst Klassen-Skills.
                    </div>
                  ) : (
                    <MultiSelectChips
                      options={proficientSkillsByClass.map(s => ({ value: s, label: formatSkillName(s) }))}
                      current={Array.isArray(current?.value) ? current.value : []}
                      count={choice.count}
                      onToggle={(val, cur) => toggleExpertise(classId, choice, val, cur)}
                    />
                  )
                ) : choice.type === 'languageProficiency' ? (
                  // RAW: nur Sprachen anbieten die der Charakter NICHT
                  // bereits kennt. Eigene Picks (current.value) bleiben
                  // anklickbar zum Toggle/Abwählen.
                  (() => {
                    const curArr = Array.isArray(current?.value) ? current.value : []
                    const knownLowSet = proficiencyState.languages
                    const eligible = STANDARD_LANGUAGES.filter(l => {
                      const low = l.toLowerCase()
                      // Bereits aktuelle Pick? → behalten damit Toggle funktioniert
                      if (curArr.some(c => String(c).toLowerCase() === low)) return true
                      // Bereits anderweitig bekannt? → ausschließen
                      if (knownLowSet.has(low)) return false
                      return true
                    })
                    if (eligible.length === 0) {
                      return <div style={{ color: 'var(--text-dim)', fontSize: 12, fontStyle: 'italic' }}>
                        Du kennst bereits alle Standard-Sprachen.
                      </div>
                    }
                    return <MultiSelectChips
                      options={eligible.map(l => ({ value: l, label: l }))}
                      current={curArr}
                      count={choice.count}
                      onToggle={(val, cur) => toggleMulti(classId, choice, val, cur)}
                    />
                  })()
                ) : choice.type === 'toolProficiency' ? (
                  // RAW: nur Tools die der Char NICHT schon proficient hat.
                  (() => {
                    const curArr = Array.isArray(current?.value) ? current.value : []
                    const knownLowSet = proficiencyState.tools
                    const eligible = STANDARD_TOOLS.filter(t => {
                      const low = t.toLowerCase()
                      if (curArr.some(c => String(c).toLowerCase() === low)) return true
                      if (knownLowSet.has(low)) return false
                      return true
                    })
                    if (eligible.length === 0) {
                      return <div style={{ color: 'var(--text-dim)', fontSize: 12, fontStyle: 'italic' }}>
                        Du hast bereits alle Standard-Tools als Proficiency.
                      </div>
                    }
                    return <MultiSelectChips
                      options={eligible.map(t => ({ value: t, label: formatToolName(t) }))}
                      current={curArr}
                      count={choice.count}
                      onToggle={(val, cur) => toggleMulti(classId, choice, val, cur)}
                    />
                  })()
                ) : (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {choice.options.map(opt => {
                      const isSel = current?.value === opt.value
                      return (
                        <button key={opt.value} type="button"
                          onClick={() => setFeatureChoice(classId, choice, opt.value)}
                          style={{
                            padding: '4px 10px', borderRadius: 999, fontSize: 12,
                            cursor: 'pointer', fontFamily: 'inherit',
                            background: isSel ? 'color-mix(in srgb, var(--accent) 18%, transparent)' : 'transparent',
                            border: `1px solid ${isSel ? 'var(--accent)' : 'var(--border)'}`,
                            color: isSel ? 'var(--accent)' : 'var(--text-secondary)',
                          }}>
                          {isSel && '✓ '}{opt.label}
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
            </div>
          ))}
        </Section>
      )}

      {/* ── Species ── */}
      <Section title="Species">
        <div style={S.featureCard}>
          <div style={S.featureCardHeader}>
            <div style={S.featureCardName}>{raceName}{subraceName ? ` — ${subraceName}` : ''}</div>
            {character.species.source && <div style={S.featureCardSource}>{character.species.source}</div>}
          </div>
          <div style={S.featureCardBody}>
            <div style={S.traitGrid}>
              {character.species.speed && <TraitPill label="Speed" value={`${character.species.speed} ft.`} />}
              {character.species.size && (
                <TraitPill label="Size" value={SIZE_LABELS[character.species.size] || character.species.size} />
              )}
              {character.species.darkvision && <TraitPill label="Darkvision" value={`${character.species.darkvision} ft.`} />}
              {character.species.naturalArmor && <TraitPill label="Natural Armor" value="Yes" />}
            </div>

            {character.species.abilityScoreImprovements &&
              Object.values(character.species.abilityScoreImprovements).some(v => v !== 0) && (
              <div style={S.asiBlock}>
                <div style={S.asiLabel}>Ability bonuses:</div>
                <div style={S.asiValues}>
                  {Object.entries(character.species.abilityScoreImprovements)
                    .filter(([, v]) => v !== 0)
                    .map(([k, v]) => (
                      <span key={k} style={S.asiBadge}>{v > 0 ? '+' : ''}{v} {k.toUpperCase()}</span>
                    ))}
                </div>
              </div>
            )}

            {character.species.extraLanguages?.length > 0 && (
              <div style={S.traitLine}>
                <span style={S.traitLineLabel}>Extra languages:</span>
                <span style={S.traitLineValue}>{character.species.extraLanguages.join(', ')}</span>
              </div>
            )}

            {(character.species.raceSpells?.length > 0 || character.species.subraceSpells?.length > 0) && (
              <div style={S.traitLine}>
                <span style={S.traitLineLabel}>Species spells:</span>
                <span style={S.traitLineValue}>
                  {[...(character.species.raceSpells || []), ...(character.species.subraceSpells || [])]
                    .map(s => typeof s === 'string' ? s : s?.name).filter(Boolean).join(', ')}
                </span>
              </div>
            )}

            {/* Full race + subrace trait list, collapsible. Hydrated
                by CharacterSheetPage's loadRaceTraits — the source of
                truth that drives the synthetic note scanner too. */}
            {(character.species.__traits || []).length > 0 && (
              <div style={{ marginTop: 12 }}>
                {character.species.__traits.map(tr => {
                  const key = `sp-${tr.name}`
                  return (
                    <ExpandableEntryCard
                      key={key}
                      title={tr.name}
                      entries={tr.entries}
                      favKey={favoriteKey('trait', tr.name)}
                      character={character}
                      applyCharacter={applyCharacter}
                      edition={character.meta?.edition}
                      fiveeLink={raceName && character.species.source
                        ? { kind: 'race', name: raceName, source: character.species.source }
                        : null}
                      expandKey={key}
                      isExpanded={expandedSet.has(key)}
                      onToggle={toggleExpand}
                    />
                  )
                })}
              </div>
            )}
          </div>
        </div>
      </Section>

      {/* ── Background ── */}
      <Section title="Background">
        <div style={S.featureCard}>
          <div style={S.featureCardHeader}>
            <div style={S.featureCardName}>{bgId}</div>
            {character.background.source && <div style={S.featureCardSource}>{character.background.source}</div>}
          </div>
          <div style={S.featureCardBody}>
            {character.background.skillProficiencies?.length > 0 && (
              <div style={S.traitLine}>
                <span style={S.traitLineLabel}>Skills:</span>
                <span style={S.traitLineValue}>
                  {character.background.skillProficiencies.map(s => formatSkillName(s)).join(', ')}
                </span>
              </div>
            )}
            {character.background.toolProficiencies?.length > 0 && (
              <div style={S.traitLine}>
                <span style={S.traitLineLabel}>Tools:</span>
                <span style={S.traitLineValue}>
                  {character.background.toolProficiencies.map(formatToolName).join(', ')}
                </span>
              </div>
            )}
            {character.background.languages?.length > 0 && (
              <div style={S.traitLine}>
                <span style={S.traitLineLabel}>Languages:</span>
                <span style={S.traitLineValue}>{character.background.languages.join(', ')}</span>
              </div>
            )}
            {character.background.feat && (
              <div style={S.traitLine}>
                <span style={S.traitLineLabel}>Origin feat:</span>
                <span style={{ ...S.traitLineValue, color: 'var(--accent-purple)' }}>
                  {character.background.feat.name || character.background.feat}
                </span>
              </div>
            )}
            {character.background.abilityScoreImprovements &&
              Object.values(character.background.abilityScoreImprovements).some(v => v !== 0) && (
              <div style={S.asiBlock}>
                <div style={S.asiLabel}>Ability bonuses (background):</div>
                <div style={S.asiValues}>
                  {Object.entries(character.background.abilityScoreImprovements)
                    .filter(([, v]) => v !== 0)
                    .map(([k, v]) => (
                      <span key={k} style={{ ...S.asiBadge, background: 'var(--bg-hover)', borderColor: 'var(--accent-purple)', color: 'var(--accent-purple)' }}>
                        {v > 0 ? '+' : ''}{v} {k.toUpperCase()}
                      </span>
                    ))}
                </div>
              </div>
            )}

            {/* Background feature blocks — 5etools nests them as
                `{ name, type: 'entries', entries: […] }` items inside
                the top-level `entries` array, e.g. Soldier's "Feature:
                Military Rank". 5.5e backgrounds skip these in favour
                of the Origin Feat (rendered in the Feats section). */}
            {Array.isArray(bgEntries) && (() => {
              const features = bgEntries.filter(e =>
                e && typeof e === 'object' && e.type === 'entries' && e.name && Array.isArray(e.entries)
              )
              if (features.length === 0) return null
              return (
                <div style={{ marginTop: 12 }}>
                  {features.map((feat, i) => {
                    const cleanName = feat.name.replace(/^Feature:\s*/i, '')
                    const key = `bg-${feat.name}-${i}`
                    return (
                      <ExpandableEntryCard
                        key={key}
                        title={cleanName}
                        entries={feat.entries}
                        favKey={favoriteKey('feature', `Background:${cleanName}:`)}
                        character={character}
                        applyCharacter={applyCharacter}
                        edition={character.meta?.edition}
                        fiveeLink={bgId && character.background.source
                          ? { kind: 'background', name: bgId, source: character.background.source }
                          : null}
                        expandKey={key}
                        isExpanded={expandedSet.has(key)}
                        onToggle={toggleExpand}
                      />
                    )
                  })}
                </div>
              )
            })()}
          </div>
        </div>
      </Section>

      {/* ── Class skills ── */}
      {cls && (
        <Section title={`Class Choices (${cls.classId})`}>
          {cls.levelChoices?.[1]?.skillProficiencies?.length > 0 && (
            <div style={S.traitLine}>
              <span style={S.traitLineLabel}>Chosen skills:</span>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
                {cls.levelChoices[1].skillProficiencies.map((skill, i) => (
                  <span key={i} style={S.skillBadge}>{formatSkillName(skill)}</span>
                ))}
              </div>
            </div>
          )}
        </Section>
      )}

      {/* ── Klassen-Feature-Wahlen (Favored Enemy / Favored Terrain, 2014-
          Ranger): der Level-Up speichert sie flach auf der Klasse — hier
          werden sie sichtbar (über ALLE Klassen, Multiclass-sicher). */}
      {(character.classes || []).some(c => (c.favoredEnemies?.length || 0) + (c.favoredTerrains?.length || 0) > 0) && (
        <Section title="Klassen-Wahlen">
          {(character.classes || []).map(c => {
            const fe = c.favoredEnemies || []
            const ft = c.favoredTerrains || []
            if (!fe.length && !ft.length) return null
            return (
              <div key={c.classId} style={S.traitLine}>
                <span style={S.traitLineLabel}>{c.classId}:</span>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
                  {fe.map((v, i) => <span key={`fe${i}`} style={S.skillBadge} title="Favored Enemy">Erzfeind: {v}</span>)}
                  {ft.map((v, i) => <span key={`ft${i}`} style={S.skillBadge} title="Favored Terrain">Gelände: {v}</span>)}
                </div>
              </div>
            )
          })}
        </Section>
      )}

      {/* ── Optionale Klassen-Features (TCE-Varianten) ──
          IMMER wählbar (nicht nur bei Erstellung/Level-Up) — RAW sind sie
          opt-in mit DM-Erlaubnis, auch rückwirkend. Wahl landet in
          character.optionalClassFeatures; die Hydration nimmt gewählte
          Varianten in __activeFeatures auf (Sheet UND VTT). */}
      {(() => {
        const variants = listAvailableVariants(character, character?.__classDataMap || {})
        if (!variants.length) return null
        return (
          <Section title="Optionale Klassen-Features">
            <p style={{ fontSize: 11, color: 'var(--color-text-muted)', margin: '0 0 8px' }}>
              Optionale Features (u.a. Tasha's Cauldron) — jederzeit wählbar, brauchen aber die
              Erlaubnis deines DM. Sagt der Text „replaces …", ersetzt das Feature das genannte
              reguläre Feature (dieses gilt dann am Tisch nicht mehr).
            </p>
            {variants.map(v => {
              const key = `ocf-${v.classId}-${v.name}-${v.level}`
              return (
                <div key={key} style={{ display: 'flex', alignItems: 'flex-start', gap: 8, marginBottom: 6 }}>
                  <label
                    style={{ display: 'flex', alignItems: 'center', gap: 5, marginTop: 10, flexShrink: 0, cursor: 'pointer', fontSize: 11, fontWeight: 700, color: v.enabled ? 'var(--color-accent)' : 'var(--color-text-muted)' }}
                    title={v.enabled ? 'Abwählen' : 'Dieses optionale Feature wählen — mit DM-Erlaubnis'}>
                    <input type="checkbox" checked={v.enabled}
                      onChange={(e) => updateCharacter('optionalClassFeatures', setVariantEnabled(character, v.classId, v.name, e.target.checked))} />
                    {v.enabled ? 'Gewählt' : 'Wählen'}
                  </label>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <ExpandableEntryCard
                      title={v.name}
                      entries={v.entries}
                      badge={`${v.classId} · Lv ${v.level}`}
                      character={character}
                      applyCharacter={applyCharacter}
                      classId={v.classId}
                      level={v.level}
                      expandKey={key} isExpanded={expandedSet.has(key)} onToggle={toggleExpand}
                    />
                  </div>
                </div>
              )
            })}
          </Section>
        )
      })()}

      {/* ── Homebrew-Spell-Listen (direkte Zuordnung) ──
          Listen, die an einer Homebrew-Rasse / einem Background / Feature /
          Item hängen, gelten automatisch — hier vergibt man eine Liste
          zusätzlich von Hand (DM-Vergabe am Tisch). Die Zauber erscheinen
          danach im Vorbereiten-Dialog bzw. beim Lernen. */}
      <HomebrewSpellListSection character={character} updateCharacter={updateCharacter} />

      {/* ── Class & Subclass Features ── */}
      {/* Hydrated into character.__activeFeatures by CharacterSheetPage's
          collectActiveClassFeatures pass (XPHB-preferred for 5.5e). One
          collapsible card per feature so the player can read the rule
          text on demand without leaving the sheet. */}
      {(() => {
        const features = character?.__activeFeatures || []
        if (features.length === 0) return null
        const byClass = new Map()
        for (const f of features) {
          const k = f.classId || '—'
          if (!byClass.has(k)) byClass.set(k, [])
          byClass.get(k).push(f)
        }
        for (const list of byClass.values()) {
          list.sort((a, b) => (a.level || 0) - (b.level || 0) || a.name.localeCompare(b.name))
        }
        return (
          <Section title="Class Features">
            {[...byClass.entries()].map(([classId, list]) => (
              <div key={classId} style={{ marginBottom: 12 }}>
                <div style={S.featureCardSource}>{classId}</div>
                {list.map(f => {
                  const key = `cf-${classId}-${f.name}-${f.level || 0}`
                  return (
                    <ExpandableEntryCard
                      key={key}
                      title={f.name}
                      badge={f.level ? `Lv ${f.level}` : null}
                      entries={f.entries}
                      favKey={favoriteKey('feature', `${classId}:${f.name}:${f.level || ''}`)}
                      character={character}
                      applyCharacter={applyCharacter}
                      edition={character.meta?.edition}
                      fiveeLink={f.source
                        ? { kind: 'class', name: classId, source: f.source }
                        : null}
                      classId={classId}
                      level={f.level || null}
                      expandKey={key}
                      isExpanded={expandedSet.has(key)}
                      onToggle={toggleExpand}
                    />
                  )
                })}
              </div>
            ))}
          </Section>
        )
      })()}

      {/* ── Feats ── */}
      {(featBonuses.length > 0 || (character.custom?.feats || []).length > 0) && (
        <Section title="Feats">
          {featBonuses.map((feat, i) => {
            const fd = featDataMap[feat.name]
            const isExpanded = expandedFeat === feat.name
            return (
              <div key={i} style={S.featCard}>
                <div style={S.featCardHeader} onClick={() => setExpandedFeat(isExpanded ? null : feat.name)}>
                  <div style={{ ...S.featCardName, display: 'flex', alignItems: 'center', gap: 4 }}>
                    <FavoriteToggle
                      favKey={favoriteKey('feat', feat.name)}
                      character={character}
                      applyCharacter={applyCharacter}
                    />
                    {feat.isOrigin && <span style={S.originTag}>ORIGIN</span>}
                    {feat.name}
                    <CrossEditionPill character={character} kind="feat" name={feat.name} />
                    <span style={{ color: 'var(--text-dim)', fontSize: 11 }}>{isExpanded ? '▲' : '▼'}</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    {feat.source && (
                      <span onClick={(e) => e.stopPropagation()}>
                        <FiveEToolsLink kind="feat" name={feat.name} source={feat.source} edition={character.meta?.edition} compact />
                      </span>
                    )}
                    <div style={S.featCardSource}>{feat.source}</div>
                  </div>
                </div>
                {(feat.bonuses.length > 0 || feat.spells.length > 0) && (
                  <div style={S.featCardBonuses}>
                    {feat.bonuses.map((b, j) => <span key={j} style={S.featBonusBadge}>{b}</span>)}
                    {feat.spells.map((sp, j) => (
                      <span key={`sp${j}`} style={{ ...S.featBonusBadge, borderColor: 'var(--accent-blue)', color: 'var(--accent-blue)' }}>{sp}</span>
                    ))}
                  </div>
                )}
                {isExpanded && fd?.entries && (
                  <div style={{ marginTop: 10, padding: '10px 14px', background: 'var(--bg-inset)', borderRadius: 8, border: '1px solid var(--border-subtle)' }}>
                    <EntryRenderer entries={fd.entries} />
                  </div>
                )}
              </div>
            )
          })}

          {(character.custom?.feats || []).map(feat => {
            const isExpanded = expandedFeat === `custom_${feat._id}`
            const bonuses = Object.entries(feat.abilityBonus || {}).map(([a, v]) => `${a.toUpperCase()} +${v}`)
            return (
              <div key={feat._id} style={S.featCard}>
                <div style={S.featCardHeader} onClick={() => setExpandedFeat(isExpanded ? null : `custom_${feat._id}`)}>
                  <div style={S.featCardName}>
                    <span style={S.originTag}>CUSTOM</span>
                    {feat.name}
                    <CrossEditionPill character={character} kind="feat" name={feat.name} />
                    <span style={{ color: 'var(--text-dim)', fontSize: 11 }}>{isExpanded ? '▲' : '▼'}</span>
                  </div>
                  <div style={S.featCardSource}>{feat.source || 'Custom'}</div>
                </div>
                {bonuses.length > 0 && (
                  <div style={S.featCardBonuses}>
                    {bonuses.map((b, j) => <span key={j} style={S.featBonusBadge}>{b}</span>)}
                  </div>
                )}
                {isExpanded && feat.description && (
                  <div style={{ marginTop: 10, padding: '10px 14px', background: 'var(--bg-inset)', borderRadius: 8, border: '1px solid var(--border-subtle)', color: 'var(--text-secondary)', fontSize: 14, lineHeight: 1.6 }}>
                    {feat.description}
                  </div>
                )}
              </div>
            )
          })}
        </Section>
      )}
    </div>
  )
}

// Collapsible card showing a feature name and (when expanded) its
// 5etools-style entries rendered to HTML. Used for class features and
// species traits so the player can pull the rule text inline without
// jumping to an external reference.
export function ExpandableEntryCard({
  title, entries, badge, favKey, character, applyCharacter, fiveeLink, edition,
  expandKey, isExpanded, onToggle,
  classId, level,
}) {
  // Smart-Pill-Extraktion: dieselben Pills die schon in der Action-
  // Spalte gerendert werden — Trigger / Damage / Uses / Class-Level-
  // skalierte Dice — werden auch im Features-Tab als Quick-Glance-
  // Info im Card-Header gezeigt. Datengetrieben aus den entries,
  // kein Featurename hardcoded.
  const fx = parseFeatureEffect(
    { name: title, entries, classId: classId || null, level: level || null },
    character,
    Math.ceil(((character?.classes || []).reduce((s, c) => s + (c.level || 0), 0)) / 4) + 1,
    { classDataMap: character?.__classDataMap },
  )
  // Wenn der Parent expandKey + isExpanded + onToggle gibt, läuft der
  // Toggle gegen den Parent-State (überlebt Tab-Wechsel). Sonst
  // fallback auf lokalen State (z.B. wenn die Card im GM-Session-
  // Sheet ohne Parent-Set verwendet wird).
  const [localOpen, setLocalOpen] = useState(false)
  const controlled = !!expandKey && typeof onToggle === 'function'
  const open = controlled ? !!isExpanded : localOpen
  const setOpen = controlled
    ? () => onToggle(expandKey)
    : (next) => setLocalOpen(typeof next === 'function' ? next(localOpen) : next)
  const hasBody = Array.isArray(entries) && entries.length > 0
  // Color-Marker: persistiert über favKey (gleicher composite-Key
  // wie Favoriten — so kann derselbe Feature-Eintrag gleichzeitig
  // gefavt UND farbgetaggt werden).
  const markerKey = favKey || null
  const markerColor = markerKey ? getColorMarker(character, markerKey) : null
  // Custom-Note (Pill-Text + Pill-Color + optional Notes-Body).
  const note = markerKey ? getCustomNote(character, markerKey) : null
  const [viewMode, setViewMode] = useState('desc')
  const notePillColor = note?.pillColor || markerColor || 'var(--accent)'
  return (
    <div style={{ ...S.featCard, ...(colorStripeStyle(markerColor) || {}) }}>
      <div
        style={{ ...S.featCardHeader, cursor: hasBody ? 'pointer' : 'default' }}
        onClick={() => hasBody && setOpen(o => !o)}
      >
        <div style={{ ...S.featCardName, display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
          {favKey && (
            <FavoriteToggle favKey={favKey} character={character} applyCharacter={applyCharacter} />
          )}
          {title}
          {badge && (
            <span style={{ marginLeft: 8, fontSize: 11, color: 'var(--text-dim)' }}>{badge}</span>
          )}
          {/* Smart-Pills aus parseFeatureEffect — gleiche Form wie in
              der Action-Spalte (Trigger / Damage / Uses). Werden hier
              im Card-Header gezeigt damit der Spieler die wichtigsten
              Mechanik-Eckdaten lesen kann ohne aufzuklappen. */}
          {Array.isArray(fx?.pills) && fx.pills.map(p => {
            const color = p.kind === 'trigger'
              ? 'var(--accent-yellow)'
              : p.kind === 'uses'
                ? 'var(--accent-green)'
                : (p.damageType && DAMAGE_TYPE_COLOR[p.damageType]) || 'var(--accent-red)'
            return (
              <span key={`fx-${p.kind}-${p.label}`} title={p.title} style={{
                fontSize: 10, fontWeight: 700, padding: '1px 7px',
                borderRadius: 999, marginLeft: 6,
                border: `1px solid ${color}`,
                color,
                background: `color-mix(in srgb, ${color} 10%, transparent)`,
                whiteSpace: 'nowrap',
              }}>
                {p.label}
              </span>
            )
          })}
          {/* Custom-Note-Pille — vom Player gesetzter Hinweis in
              Form einer farbigen Pille im Card-Header. Persistiert
              via setCustomNote → character.customNotes[markerKey]. */}
          {note?.pillText && (
            <span style={{
              padding: '1px 6px', borderRadius: 4,
              fontSize: 10, fontWeight: 700, letterSpacing: 0.3,
              border: `1px solid ${notePillColor}`,
              color: notePillColor,
              background: `color-mix(in srgb, ${notePillColor} 14%, transparent)`,
              marginLeft: 6, whiteSpace: 'nowrap',
            }}
            title={note.pillText}>{note.pillText}</span>
          )}
          {hasBody && (
            <span style={{ color: 'var(--text-dim)', fontSize: 11, marginLeft: 6 }}>
              {open ? '▲' : '▼'}
            </span>
          )}
        </div>
      </div>
      {open && (hasBody || markerKey) && (
        <div
          style={{ marginTop: 8, padding: '10px 14px', background: 'var(--bg-inset)', borderRadius: 8, border: '1px solid var(--border-subtle)' }}
          onClick={(e) => e.stopPropagation()}
        >
          {/* Desc/Notes-Toggle. Klein und kompakt, kein Emoji — nur
              Text-Labels. Hidden wenn keine entries vorhanden sind
              (dann ist immer notes der einzige sinnvolle View). */}
          {markerKey && hasBody && (
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 6 }}>
              <div style={viewToggleWrap}>
                <button type="button"
                  onClick={() => setViewMode('desc')}
                  style={viewToggleBtn(viewMode === 'desc')}>Desc</button>
                <button type="button"
                  onClick={() => setViewMode('notes')}
                  style={viewToggleBtn(viewMode === 'notes')}>Notes</button>
              </div>
            </div>
          )}
          {viewMode === 'desc' && hasBody && <EntryRenderer entries={entries} />}
          {(viewMode === 'notes' || !hasBody) && markerKey && (
            <textarea
              value={note?.body || ''}
              placeholder="Deine Notizen zu diesem Eintrag …"
              onChange={(e) => setCustomNote(applyCharacter, markerKey, { body: e.target.value })}
              style={{
                width: '100%', minHeight: 90,
                padding: '6px 8px', fontSize: 12, lineHeight: 1.45,
                background: 'var(--bg-elevated)', color: 'var(--text-primary)',
                border: '1px solid var(--border-subtle)', borderRadius: 6,
                fontFamily: 'inherit', resize: 'vertical',
              }}
            />
          )}
          {/* Pill-Editor: kurzer Hinweis-Text + Farbe. Farbe kann
              entweder eine der Settings-Farben oder ein custom-hex
              sein (über CardColorPicker, der die TAG_COLORS-Palette
              anbietet). Drei kleine Inputs in einer Zeile. */}
          {markerKey && (
            <div style={{
              marginTop: 10, display: 'flex',
              alignItems: 'center', gap: 8, flexWrap: 'wrap',
              paddingTop: 8, borderTop: '1px dashed var(--border-subtle)',
            }}>
              <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>Pill:</span>
              <input
                type="text"
                value={note?.pillText || ''}
                placeholder="kurzer Hinweis"
                onChange={(e) => setCustomNote(applyCharacter, markerKey, { pillText: e.target.value })}
                style={{
                  flex: 1, minWidth: 100, padding: '3px 8px', fontSize: 11,
                  background: 'var(--bg-elevated)', color: 'var(--text-primary)',
                  border: '1px solid var(--border-subtle)', borderRadius: 4,
                  fontFamily: 'inherit',
                }}
              />
              <input
                type="color"
                value={note?.pillColor || markerColor || '#888888'}
                onChange={(e) => setCustomNote(applyCharacter, markerKey, { pillColor: e.target.value })}
                title="Pill-Farbe"
                style={{
                  width: 24, height: 22, padding: 0,
                  background: 'transparent',
                  border: '1px solid var(--border)', borderRadius: 4, cursor: 'pointer',
                }}
              />
              <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>Stripe:</span>
              <CardColorPicker
                color={markerColor}
                onChange={(c) => setColorMarker(applyCharacter, markerKey, c)}
                compact
              />
              {fiveeLink && (
                <span style={{ marginLeft: 'auto' }}>
                  <FiveEToolsLink {...fiveeLink} edition={edition} compact />
                </span>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// View-Toggle-Styles fuer den Desc/Notes-Switch im Expanded-Body.
// Kompakt, symbol-frei (nur Text-Labels), Settings-konsistent.
const viewToggleWrap = {
  display: 'inline-flex',
  background: 'var(--bg-elevated)',
  border: '1px solid var(--border)',
  borderRadius: 4,
  overflow: 'hidden',
}
function viewToggleBtn(active) {
  return {
    padding: '2px 8px', fontSize: 10, fontWeight: 700,
    letterSpacing: 0.3, textTransform: 'uppercase',
    background: active ? 'var(--color-surface, var(--bg-card))' : 'transparent',
    color: active ? 'var(--accent)' : 'var(--text-muted)',
    border: 'none', cursor: 'pointer', fontFamily: 'inherit',
  }
}

// Multi-Select Chip-Group für die Feature-Picker (expertise / language /
// tool). `count` = max-Anzahl gleichzeitig wählbar; bei Erreichen werden
// nicht-gewählte Chips disabled.
function MultiSelectChips({ options, current, count, onToggle }) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
      {options.map(opt => {
        const isSel = current.includes(opt.value)
        const atCap = !isSel && current.length >= count
        return (
          <button key={opt.value} type="button"
            disabled={atCap}
            onClick={() => onToggle(opt.value, current)}
            style={{
              padding: '4px 10px', borderRadius: 999, fontSize: 12,
              cursor: atCap ? 'not-allowed' : 'pointer', fontFamily: 'inherit',
              opacity: atCap ? 0.4 : 1,
              background: isSel ? 'color-mix(in srgb, var(--accent) 18%, transparent)' : 'transparent',
              border: `1px solid ${isSel ? 'var(--accent)' : 'var(--border)'}`,
              color: isSel ? 'var(--accent)' : 'var(--text-secondary)',
            }}>
            {isSel && '✓ '}{opt.label}
          </button>
        )
      })}
    </div>
  )
}
