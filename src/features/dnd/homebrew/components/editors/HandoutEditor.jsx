// HandoutEditor.jsx
//
// Vorbereitetes HANDOUT der Spielleitung: Brief, Notiz, Bild. Liegt nur im
// eigenen Homebrew (geheim) — im Spieltisch zeigt die Spielleitung es über
// das Journal allen; erst dann landet eine Kopie im Journal der Kampagne.
//
//   { name, source, body (Markdown), imageUrl?, language?, category?, notes? }
//   notes    = Notiz nur für die Spielleitung, wird nie gezeigt.
//   category = Kategorie zum schnellen Finden am Tisch (z.B. „Akt 1", „Briefe").

import { useEffect, useRef, useState } from 'react'
import { Section, Field, ek } from './editorKit'
import { uploadTokenImage } from '../../lib/homebrewImport'
import { listHomebrew } from '../../lib/homebrewStore'
import { shrinkImage } from '../../lib/imageFile'
import { INGAME_LANGUAGES } from '../../../vtt/lib/fantasyLanguage'
import { renderMarkdown } from '../../../vtt/lib/miniMarkdown'
import { sanitizeHtml } from '../../../vtt/lib/sanitizeHtml'
import EditorExtras from '../EditorExtras'
import RulesText from './RulesText'
import ImageGenButton from '../../../../../shared/images/ImageGenButton'

const bodyHtml = (body) => (/<[a-z][\s\S]*>/i.test(body || '') ? sanitizeHtml(body) : sanitizeHtml(renderMarkdown(body || '')))

export default function HandoutEditor({ entry, onSave, onCancel }) {
  const [draft, setDraft] = useState(() => ({
    name: entry?.name || '',
    source: entry?.source || 'HB',
    body: typeof entry?.body === 'string' ? entry.body : '',
    imageUrl: entry?.imageUrl || '',
    language: entry?.language || '',
    category: typeof entry?.category === 'string' ? entry.category : '',
    notes: typeof entry?.notes === 'string' ? entry.notes : '',
  }))
  const set = (k, v) => setDraft(d => ({ ...d, [k]: v }))
  const fileRef = useRef(null)
  const [uploading, setUploading] = useState(false)
  // Vorhandene Kategorien als Vorschläge.
  const [categories, setCategories] = useState([])
  useEffect(() => {
    let alive = true
    listHomebrew('handouts').then(list => {
      if (!alive) return
      const cats = new Set(list.map(h => String(h?.category || '').trim()).filter(Boolean))
      setCategories([...cats].sort((a, b) => a.localeCompare(b)))
    }).catch(() => {})
    return () => { alive = false }
  }, [])

  async function pickImage(file) {
    if (!file) return
    setUploading(true)
    try {
      // Handouts sollen lesbar bleiben — nur sehr große Bilder verkleinern.
      set('imageUrl', await uploadTokenImage(await shrinkImage(file, 2400), 'handouts'))
    } catch (e) {
      alert('Bild konnte nicht hochgeladen werden: ' + (e?.message || e))
    } finally { setUploading(false) }
  }

  function buildHandout() {
    const { _localMeta, ...orig } = entry || {}
    const out = { ...orig, name: draft.name.trim(), source: draft.source.trim() || 'HB', _localMeta: _localMeta || {} }
    for (const k of ['body', 'imageUrl', 'language', 'category', 'notes']) {
      const v = String(draft[k] || '').trim()
      if (v) out[k] = k === 'body' || k === 'notes' ? draft[k] : v
      else delete out[k]
    }
    delete out.image
    return out
  }

  // Fertiger Eintrag — für Prüfliste, Spiel-Vorschau und Speichern.
  const built = buildHandout()
  function commit() {
    if (!draft.name.trim()) { alert('Bitte einen Titel eingeben.'); return }
    onSave(built)
  }

  return (
    <div style={ek.wrap}>
      <div style={{ display: 'flex', gap: 8, marginBottom: 18 }}>
        <input value={draft.name} onChange={e => set('name', e.target.value)}
          placeholder="Titel (z.B. Brief des Wärters)" style={{ ...ek.input, flex: 1, fontSize: 18, fontWeight: 700 }} />
        <input value={draft.source} onChange={e => set('source', e.target.value)}
          placeholder="Source" style={{ ...ek.input, width: 160 }} />
      </div>

      <div style={{ fontSize: 12, color: '#9aa3b4', marginBottom: 12, lineHeight: 1.6 }}>
        Nur du siehst dieses Handout. Im Spieltisch zeigst du es über das Journal
        allen Spielern — erst dann landet es im Journal der Kampagne.
      </div>

      <Section title="Text" accent="#7aa2f7"
        subtitle="Markdown: **fett**, *kursiv*, # Überschrift, - Liste. Leer lassen für ein reines Bild.">
        <RulesText markdown value={draft.body} rows={8} onChange={v => set('body', v)}
          placeholder="Was steht im Brief?" style={{ ...ek.input, resize: 'vertical', fontFamily: 'inherit' }} />
        <div style={{ ...ek.grid, marginTop: 8 }}>
          <Field label="Sprache" hint="Wer die Sprache nicht spricht, sieht eine Fantasieschrift">
            <select value={draft.language} onChange={e => set('language', e.target.value)} style={ek.input}>
              <option value="">Common (für alle lesbar)</option>
              {INGAME_LANGUAGES.filter(l => l.id !== 'common').map(l => <option key={l.id} value={l.id}>{l.label}</option>)}
            </select>
          </Field>
          <Field label="Kategorie" hint="Zum schnellen Finden am Tisch, z.B. „Akt 1“, „Folterkeller“ oder „Briefe“">
            <input value={draft.category} onChange={e => set('category', e.target.value)} list="handout-categories"
              placeholder="ohne Kategorie" style={ek.input} />
            <datalist id="handout-categories">
              {categories.map(c => <option key={c} value={c} />)}
            </datalist>
          </Field>
        </div>
      </Section>

      <Section title="Bild" accent="#e0af68">
        <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start', flexWrap: 'wrap' }}>
          {draft.imageUrl && (
            <img src={draft.imageUrl} alt="" style={{ maxWidth: 220, maxHeight: 160, borderRadius: 6, border: '1px solid #2a3040' }} />
          )}
          <div style={{ display: 'flex', gap: 6 }}>
            <input ref={fileRef} type="file" accept="image/*" hidden
              onChange={e => { pickImage(e.target.files?.[0]); e.target.value = '' }} />
            <button type="button" style={ek.miniBtn} disabled={uploading} onClick={() => fileRef.current?.click()}>
              {uploading ? 'Lädt hoch…' : draft.imageUrl ? 'Anderes Bild…' : 'Bild wählen…'}
            </button>
            <ImageGenButton kind="handout" buttonStyle={ek.miniBtn} disabled={uploading}
              onPick={async (url) => set('imageUrl', await uploadTokenImage(url, 'handouts'))} />
            {draft.imageUrl && <button type="button" style={ek.miniBtn} onClick={() => set('imageUrl', '')}>Entfernen</button>}
          </div>
        </div>
      </Section>

      <Section title="Notiz für dich" accent="#9aa3b4" subtitle="Wird den Spielern nie gezeigt">
        <textarea value={draft.notes} rows={3} onChange={e => set('notes', e.target.value)}
          placeholder="z.B. Wann der Brief auftaucht, wer ihn geschrieben hat" style={{ ...ek.input, resize: 'vertical' }} />
      </Section>

      {(draft.body.trim() || draft.imageUrl) && (
        <Section title="Vorschau" accent="#9aa3b4">
          {draft.imageUrl && <img src={draft.imageUrl} alt="" style={{ maxWidth: '100%', borderRadius: 6, marginBottom: 8 }} />}
          {draft.body.trim() && <div className="vtt-md" style={{ fontSize: 13, lineHeight: 1.6 }} dangerouslySetInnerHTML={{ __html: bodyHtml(draft.body) }} />}
        </Section>
      )}

      <EditorExtras kind="handouts" entry={built} withPreview={false} />
      <div style={ek.footer}>
        <button type="button" onClick={onCancel} style={ek.cancelBtn}>Abbrechen</button>
        <button type="button" onClick={commit} style={ek.saveBtn}>Speichern</button>
      </div>
    </div>
  )
}
