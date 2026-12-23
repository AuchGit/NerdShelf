// editMerge.js
//
// Gemeinsame Speicher-Regel aller Homebrew-Editoren: Ein Formular kennt nur
// einen Teil der Felder eines Eintrags. Beim Speichern soll
//   • alles, was das Formular nicht kennt, unverändert bleiben, und
//   • jedes Feld, das der Nutzer im Formular NICHT angefasst hat, exakt so
//     zurückgeschrieben werden, wie es war (auch in Formen, die das Formular
//     selbst nie erzeugen würde — 2024-Attributswahl, Tageszauber, Tabellen …).
//
// Dafür baut ein Editor sein Ergebnis zweimal: aus dem aktuellen Entwurf
// (`built`) und aus dem Entwurf, mit dem er geöffnet wurde (`initBuilt`).
// Ein Feld, das in beiden gleich ist, hat der Nutzer nicht geändert.
//
// Rein, ohne Abhängigkeiten.

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/**
 * @param {object|null} original  der Eintrag, wie er geöffnet wurde (null = neu)
 * @param {object} built          Ergebnis aus dem aktuellen Entwurf
 * @param {object} initBuilt      Ergebnis aus dem Anfangs-Entwurf
 * @param {string[]} managed      Felder, die der Editor schreibt
 */
export function mergeEdited(original, built, initBuilt, managed) {
  const orig = original && typeof original === 'object' ? original : null
  const result = { ...(orig || {}) }
  for (const k of managed) delete result[k]
  for (const k of managed) {
    const changed = !orig || !same(built[k], initBuilt[k])
    const value = changed ? built[k] : orig[k]
    if (value !== undefined) result[k] = value
  }
  // Felder, die der Editor schreibt, aber nicht in `managed` stehen
  // (z. B. _localMeta), kommen aus dem aktuellen Ergebnis.
  for (const [k, v] of Object.entries(built)) {
    if (!managed.includes(k) && v !== undefined) result[k] = v
  }
  return result
}

/** Entwurf geändert? (für „Ungespeicherte Änderungen"-Hinweise) */
export const draftChanged = (a, b) => !same(a, b)
