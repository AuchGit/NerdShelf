// Vorbereitete Handouts (eigenes Homebrew) ins Journal legen oder zeigen.
// Gemeinsam für „Vorbereitet" im Journal und den Reiter Handouts im
// Kompendium. Bis zum Zeigen liegt ein Handout NUR im Homebrew der
// Spielleitung — erst hier entsteht die Kopie im Journal der Kampagne.
import { getState } from '../state/store';
import { addJournalEntry, updateJournalEntry, presentHandout } from '../state/actions';

/** Stabiler Schlüssel, über den der Journal-Eintrag zum Handout gefunden wird. */
export const handoutKey = (h) => `${String(h?.name || '').toLowerCase()}|${String(h?.source || '').toLowerCase()}`;

export const handoutToJournal = (h) => ({
  title: h.name || 'Handout',
  body: h.body || '',
  language: h.language || null,
  imageUrl: h.imageUrl || null,
});

/** Journal-Eintrag dieses Handouts, falls schon abgelegt. */
export const journalEntryFor = (journal, h) => (journal || []).find((j) => j.homebrewKey === handoutKey(h)) || null;

/**
 * Ins Journal legen (oder dort aktualisieren) und auf Wunsch allen zeigen.
 * @returns {string} Id des Journal-Eintrags
 */
export function placeHandout(h, show) {
  const data = handoutToJournal(h);
  const existing = journalEntryFor(getState().journal, h);
  let id = existing?.id;
  if (existing) updateJournalEntry(id, data);
  else id = addJournalEntry({ ...data, homebrewKey: handoutKey(h) });
  if (show) presentHandout(id);
  return id;
}
