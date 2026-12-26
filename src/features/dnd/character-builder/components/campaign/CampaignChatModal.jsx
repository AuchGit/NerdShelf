// The campaign's group chat — the same chat the AuchLauncher shows, so
// players without the launcher can read and write along too.

import { useEffect, useRef, useState } from 'react'
import { Button, Modal } from '../../../../../shared/ui'
import {
  openCampaignChat, loadChat, sendChat, markChatRead, watchChat, nerdshelfPayload,
} from '../../lib/campaignFriends'

const time = (iso) => {
  const d = new Date(iso)
  const today = new Date().toDateString() === d.toDateString()
  return d.toLocaleString('de-DE', today
    ? { hour: '2-digit', minute: '2-digit' }
    : { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
}

export default function CampaignChatModal({ campaign, uid, onClose, onJoinSession }) {
  const [convId, setConvId] = useState(null)
  const [messages, setMessages] = useState(null)
  const [names, setNames] = useState({})
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [err, setErr] = useState(null)
  const listRef = useRef(null)

  useEffect(() => {
    let alive = true
    let stop = null
    ;(async () => {
      try {
        const conv = await openCampaignChat(campaign.id)
        if (!alive) return
        setConvId(conv)
        const { messages: msgs, names: nm } = await loadChat(conv)
        if (!alive) return
        setMessages(msgs); setNames(nm)
        let known = nm
        markChatRead(conv)
        stop = watchChat(conv, (m) => {
          setMessages((prev) => (prev || []).some((x) => x.id === m.id) ? prev : [...(prev || []), m])
          markChatRead(conv)
          if (m.sender && !known[m.sender]) {
            // someone new in the chat: fetch the names again
            loadChat(conv, 1).then(({ names: fresh }) => {
              known = fresh
              if (alive) setNames(fresh)
            }, () => {})
          }
        })
      } catch (e) {
        if (alive) { setErr(e.message || String(e)); setMessages([]) }
      }
    })()
    return () => { alive = false; stop?.() }
  }, [campaign.id])

  useEffect(() => {
    const el = listRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages])

  async function send() {
    if (!convId || !text.trim()) return
    setSending(true); setErr(null)
    try { await sendChat(convId, uid, text); setText('') }
    catch (e) { setErr(e.message || String(e)) }
    setSending(false)
  }

  return (
    <Modal open onClose={onClose} title={`Gruppenchat · ${campaign.name}`} width={560}
      footer={<Button variant="ghost" onClick={onClose}>Schließen</Button>}>
      <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--color-text-dim)', marginBottom: 'var(--space-2)' }}>
        Derselbe Chat wie im AuchLauncher — dort gibt es auch Push-Nachrichten.
      </div>
      <div ref={listRef} style={{
        height: 'min(50vh, 420px)', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6,
        padding: 'var(--space-2)', background: 'var(--color-bg-sunken)', borderRadius: 'var(--radius-md)',
      }}>
        {!messages && <div style={{ color: 'var(--color-text-muted)', fontSize: 'var(--fs-sm)', margin: 'auto' }}>Lade Chat …</div>}
        {messages && messages.length === 0 && !err && (
          <div style={{ color: 'var(--color-text-muted)', fontSize: 'var(--fs-sm)', margin: 'auto' }}>Noch keine Nachrichten.</div>
        )}
        {(messages || []).map((m) => (
          <ChatLine key={m.id} m={m} mine={m.sender === uid} name={names[m.sender] || 'Jemand'} onJoinSession={onJoinSession} />
        ))}
      </div>
      <div style={{ display: 'flex', gap: 'var(--space-2)', marginTop: 'var(--space-2)', alignItems: 'flex-end' }}>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } }}
          rows={2}
          placeholder={convId ? 'Nachricht … (Enter sendet, Shift+Enter neue Zeile)' : ''}
          disabled={!convId}
          maxLength={2000}
          style={{
            flex: 1, resize: 'none', background: 'var(--color-surface)', color: 'var(--color-text)',
            border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', padding: '6px 10px',
            fontSize: 'var(--fs-sm)', fontFamily: 'inherit', boxSizing: 'border-box',
          }}
        />
        <Button disabled={!convId || sending || !text.trim()} onClick={send}>Senden</Button>
      </div>
      {err && <div style={{ color: 'var(--color-danger)', fontSize: 'var(--fs-sm)', marginTop: 'var(--space-2)' }}>{err}</div>}
    </Modal>
  )
}

function ChatLine({ m, mine, name, onJoinSession }) {
  if (m.kind === 'system') {
    return <div style={{ textAlign: 'center', fontSize: 'var(--fs-xs)', color: 'var(--color-text-dim)' }}>{m.body}</div>
  }
  const ns = nerdshelfPayload(m)
  let content
  if (m.kind === 'deleted') content = <i style={{ color: 'var(--color-text-dim)' }}>Nachricht gelöscht</i>
  else if (m.kind === 'media') content = <i style={{ color: 'var(--color-text-muted)' }}>Bild oder Video — im AuchLauncher ansehen</i>
  else if (ns?.type === 'session') {
    content = (
      <span style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', flexWrap: 'wrap' }}>
        <span>Session gestartet: <b>{ns.name}</b></span>
        {!mine && onJoinSession && <Button size="sm" onClick={() => onJoinSession(ns.campaign)}>Beitreten</Button>}
      </span>
    )
  } else content = m.body

  return (
    <div style={{ alignSelf: mine ? 'flex-end' : 'flex-start', maxWidth: '82%' }}>
      <div style={{ fontSize: 10, color: 'var(--color-text-dim)', textAlign: mine ? 'right' : 'left', marginBottom: 1 }}>
        {mine ? '' : `${name} · `}{time(m.created_at)}
      </div>
      <div style={{
        padding: '5px 10px', borderRadius: 'var(--radius-md)', fontSize: 'var(--fs-sm)', lineHeight: 1.4,
        whiteSpace: 'pre-wrap', wordBreak: 'break-word',
        background: mine ? 'color-mix(in srgb, var(--color-accent) 22%, var(--color-surface))' : 'var(--color-surface)',
        border: '1px solid var(--color-border)',
      }}>
        {content}
      </div>
    </div>
  )
}
