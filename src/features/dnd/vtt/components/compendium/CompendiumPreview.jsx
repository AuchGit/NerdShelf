// Vorschau eines Kompendium-Eintrags mit den passenden Aktionen: Monster auf
// die Karte setzen, Items/Spells an einen Spieler geben, Handouts zeigen,
// Regeln nachlesen. Dieselben Anzeige-Bausteine wie auf Bogen und Spieltisch.
import { useState } from 'react';
import { useVtt } from '../../state/useVtt';
import { createTokenFromStatblock } from '../../state/actions';
import { NpcStatblock } from '../StatblockOverlay';
import HandoutOverlay from '../HandoutOverlay';
import { SpellDetails } from '../../../character-builder/components/sheet/SpellsTab';
import EntryRenderer from '../../../character-builder/components/ui/EntryRenderer';
import GamePreview from '../../../homebrew/components/GamePreview';
import { enrichLegendaryGroup } from '../../../character-builder/lib/fiveeImporter';
import { renderMarkdown } from '../../lib/miniMarkdown';
import { sanitizeHtml } from '../../lib/sanitizeHtml';
import { languageLabel } from '../../lib/fantasyLanguage';
import { handoutToJournal, journalEntryFor, placeHandout } from '../../lib/handoutActions';
import { originOf, entryKey } from '../../lib/compendium';
import { adventuresOf, categoryOf } from '../../../homebrew/lib/homebrewTags';
import { pushRecent } from '../../lib/compendiumPrefs';

const bodyHtml = (body) => (/<[a-z][\s\S]*>/i.test(body || '') ? sanitizeHtml(body) : sanitizeHtml(renderMarkdown(body || '')));

export default function CompendiumPreview({ kind, entry, edition, give }) {
  const origin = originOf(entry);
  const adventures = adventuresOf(entry);
  const own = kind !== 'handouts' ? categoryOf(kind, entry) : '';
  return (
    <div style={S.box}>
      {kind === 'monster' && <MonsterActions entry={entry} />}
      {(kind === 'items' || kind === 'spells') && give}
      {kind === 'handouts' && <HandoutActions entry={entry} />}
      {origin.kind !== 'official' && <div style={S.origin}>{origin.label}</div>}
      {(adventures.length > 0 || own) && (
        <div style={S.tags}>
          {adventures.map((a) => <span key={a} style={S.tag} title="Abenteuer">{a}</span>)}
          {own && <span style={{ ...S.tag, ...S.tagPlain }} title="Kategorie">{own}</span>}
        </div>
      )}
      <div style={S.body}>
        {kind === 'monster' && entry.tokenUrl && <img src={entry.tokenUrl} alt="" style={S.portrait} />}
        {kind === 'monster' && <NpcStatblock m={entry} token={null} />}
        {kind === 'items' && <GamePreview kind="items" entry={entry} />}
        {kind === 'spells' && <SpellDetails spell={entry} edition={edition} />}
        {kind === 'handouts' && <HandoutBody entry={entry} />}
        {kind === 'rules' && <RuleBody entry={entry} />}
      </div>
    </div>
  );
}

function MonsterActions({ entry }) {
  const [busy, setBusy] = useState(false);
  const place = async () => {
    setBusy(true);
    try { await enrichLegendaryGroup(entry); } catch { /* ohne Lair Actions setzen */ }
    setBusy(false);
    createTokenFromStatblock(entry);
    pushRecent('monster', entryKey(entry));
  };
  return (
    <div style={S.actions}>
      <button type="button" style={S.main} disabled={busy} onClick={place}>Auf die Karte setzen</button>
      <span style={S.hint}>oder die Zeile auf die Karte ziehen</span>
    </div>
  );
}

function HandoutActions({ entry }) {
  const journal = useVtt((s) => s.journal || []);
  const [view, setView] = useState(false);
  const inJournal = !!journalEntryFor(journal, entry);
  const place = (show) => { placeHandout(entry, show); pushRecent('handouts', entryKey(entry)); };
  return (
    <div style={S.actions}>
      <button type="button" style={S.main} onClick={() => place(true)}>Zeigen</button>
      {!inJournal && <button type="button" style={S.btn} title="Ins Journal legen, ohne es einzublenden" onClick={() => place(false)}>Ins Journal</button>}
      <button type="button" style={S.btn} onClick={() => setView(true)}>Groß ansehen</button>
      {inJournal && <span style={S.hint}>steht im Journal</span>}
      {view && <HandoutOverlay entry={handoutToJournal(entry)} onClose={() => setView(false)} />}
    </div>
  );
}

function HandoutBody({ entry }) {
  return (
    <>
      {(entry.language || entry.category) && (
        <div style={S.tags}>
          {entry.category && <span style={S.tag}>{entry.category}</span>}
          {entry.language && <span style={S.tag}>{languageLabel(entry.language)}</span>}
        </div>
      )}
      {entry.notes && <div style={S.notes}><b>Notiz:</b> {entry.notes}</div>}
      {entry.imageUrl && <img src={entry.imageUrl} alt="" style={S.img} />}
      {entry.body && <div className="vtt-md" style={S.md} dangerouslySetInnerHTML={{ __html: bodyHtml(entry.body) }} />}
      {!entry.body && !entry.imageUrl && <div style={S.hint}>Weder Text noch Bild.</div>}
    </>
  );
}

function RuleBody({ entry }) {
  return (
    <div style={S.rule}>
      <EntryRenderer entries={Array.isArray(entry.entries) ? entry.entries : []} />
      {entry.source && <div style={S.src}>{entry.source}{entry.page ? `, S. ${entry.page}` : ''}</div>}
    </div>
  );
}

const S = {
  box: { margin: '2px 0 8px', padding: 8, border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', background: 'var(--color-bg-sunken)', display: 'flex', flexDirection: 'column', gap: 6 },
  actions: { display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' },
  main: { padding: '4px 10px', fontSize: 12, fontWeight: 600, background: 'var(--color-accent)', color: 'var(--color-accent-contrast)', border: 'none', borderRadius: 'var(--radius-md)', cursor: 'pointer' },
  btn: { padding: '4px 10px', fontSize: 12, background: 'var(--color-surface)', color: 'var(--color-text)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', cursor: 'pointer' },
  hint: { fontSize: 11, color: 'var(--color-text-muted)' },
  origin: { fontSize: 11, color: 'var(--color-accent)' },
  body: { fontSize: 13, lineHeight: 1.5, overflowWrap: 'anywhere' },
  tags: { display: 'flex', gap: 4, flexWrap: 'wrap', marginBottom: 6 },
  tag: { padding: '0 6px', fontSize: 10, fontWeight: 700, borderRadius: 999, color: 'var(--color-accent)', border: '1px solid color-mix(in srgb, var(--color-accent) 55%, transparent)' },
  tagPlain: { color: 'var(--color-text-muted)', border: '1px solid var(--color-border)' },
  notes: { fontSize: 12, color: 'var(--color-text-muted)', marginBottom: 6 },
  img: { maxWidth: '100%', borderRadius: 6, marginBottom: 6 },
  portrait: { display: 'block', width: 96, height: 96, objectFit: 'cover', borderRadius: '50%', border: '1px solid var(--color-border)', margin: '0 auto 6px' },
  md: { fontSize: 13, lineHeight: 1.6 },
  rule: { fontSize: 13, lineHeight: 1.55, color: 'var(--color-text)' },
  src: { marginTop: 6, fontSize: 11, color: 'var(--color-text-muted)' },
};
