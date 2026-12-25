// Filter „Abenteuer" für Listen mit Homebrew — Zustand und gefilterte Liste.
// Das Auswahlfeld dazu: components/AdventureFilter.jsx.
import { useCallback, useMemo, useState } from 'react'
import { NONE, adventuresOf, matchesAdventure, tagCounts } from './homebrewTags'

function readStored(key) {
  if (!key) return ''
  try { return localStorage.getItem(key) || '' } catch { return '' }
}

/**
 * @param list        Einträge (null = lädt noch)
 * @param storageKey  optional: Auswahl auf diesem Gerät merken
 * @returns {{ value, set, options, hasNone, filtered }}
 */
export function useAdventureFilter(list, storageKey = null) {
  const [raw, setRaw] = useState(() => readStored(storageKey))
  const options = useMemo(() => tagCounts(list, adventuresOf), [list])
  const hasNone = useMemo(() => (list || []).some((e) => adventuresOf(e).length === 0), [list])
  // Gibt es das gemerkte Abenteuer (noch) nicht, gilt „Alle".
  const value = raw && raw !== NONE && !options.some((o) => o.value.toLowerCase() === raw.toLowerCase()) ? '' : raw
  const set = useCallback((v) => {
    setRaw(v)
    if (!storageKey) return
    try { if (v) localStorage.setItem(storageKey, v); else localStorage.removeItem(storageKey) } catch { /* privat */ }
  }, [storageKey])
  const filtered = useMemo(() => (value ? (list || []).filter((e) => matchesAdventure(e, value)) : list), [list, value])
  return { value, set, options, hasNone, filtered }
}
