// GM: invite AuchLauncher friends into the campaign. The invite appears
// for them in NerdShelf (Campaigns) and as a chat message in the launcher.

import { useCallback, useEffect, useState } from 'react'
import { Button, Modal } from '../../../../../shared/ui'
import OnlineDot from './OnlineDot'
import {
  listFriendships, listSentInvites, inviteFriend, removeInvite, useAuchOnline,
} from '../../lib/campaignFriends'

export default function InviteFriendsModal({ campaign, members, onClose }) {
  const [friends, setFriends] = useState(null)
  const [invites, setInvites] = useState([])
  const [busy, setBusy] = useState(null)
  const [err, setErr] = useState(null)
  const online = useAuchOnline()

  const load = useCallback(() => Promise.all([listFriendships(), listSentInvites(campaign.id)]).then(
    ([f, inv]) => {
      setFriends(f.filter((r) => r.relation === 'friend'))
      setInvites(inv)
      setErr(null)
    },
    (e) => {
      setFriends([])
      setErr(e.message || String(e))
    },
  ), [campaign.id])

  useEffect(() => { load() }, [load])

  const memberIds = new Set((members || []).map((m) => m.user_id))
  const inviteOf = (uid) => invites.find((i) => i.invitee === uid)
  const list = (friends || [])
    .filter((f) => !memberIds.has(f.user_id))
    .sort((a, b) => (online[b.user_id] ? 1 : 0) - (online[a.user_id] ? 1 : 0)
      || String(a.player_name).localeCompare(String(b.player_name)))
  const inCampaign = (friends || []).filter((f) => memberIds.has(f.user_id)).length

  async function invite(f) {
    setBusy(f.user_id); setErr(null)
    try { await inviteFriend(campaign.id, f.user_id); await load() }
    catch (e) { setErr(e.message || String(e)) }
    setBusy(null)
  }

  async function withdraw(f) {
    const inv = inviteOf(f.user_id)
    if (!inv) return
    setBusy(f.user_id); setErr(null)
    try { await removeInvite(inv.id); await load() }
    catch (e) { setErr(e.message || String(e)) }
    setBusy(null)
  }

  return (
    <Modal open onClose={onClose} title="Freunde einladen" width={480}
      footer={<Button variant="ghost" onClick={onClose}>Schließen</Button>}>
      <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--color-text-muted)', lineHeight: 1.5, marginBottom: 'var(--space-3)' }}>
        Deine Freunde aus dem AuchLauncher. Die Einladung erscheint bei ihnen in NerdShelf unter
        Campaigns und als Chat-Nachricht im Launcher — dort mit Knopf zum Öffnen.
      </div>

      {!friends && <div style={{ color: 'var(--color-text-muted)', fontSize: 'var(--fs-sm)' }}>Lade Freunde …</div>}

      {friends && list.length === 0 && !err && (
        <div style={{ color: 'var(--color-text-muted)', fontSize: 'var(--fs-sm)', lineHeight: 1.5 }}>
          {inCampaign > 0
            ? 'Alle deine Freunde sind schon in der Kampagne.'
            : 'Noch keine Freunde. Freunde fügst du im AuchLauncher mit dem Freundescode hinzu. Den Join-Token kannst du weiter teilen.'}
        </div>
      )}

      {list.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 360, overflowY: 'auto' }}>
          {list.map((f) => {
            const invited = !!inviteOf(f.user_id)
            return (
              <div key={f.user_id} style={row}>
                <OnlineDot meta={online[f.user_id]} />
                <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 'var(--fw-semibold)' }}>
                  {f.player_name}
                </span>
                {invited ? (
                  <>
                    <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--color-accent)' }}>Eingeladen</span>
                    <Button size="sm" variant="ghost" disabled={busy === f.user_id} onClick={() => withdraw(f)}>Zurückziehen</Button>
                  </>
                ) : (
                  <Button size="sm" disabled={busy === f.user_id} onClick={() => invite(f)}>Einladen</Button>
                )}
              </div>
            )
          })}
        </div>
      )}

      {err && <div style={{ color: 'var(--color-danger)', fontSize: 'var(--fs-sm)', marginTop: 'var(--space-3)' }}>{err}</div>}
    </Modal>
  )
}

const row = {
  display: 'flex', alignItems: 'center', gap: 'var(--space-2)',
  padding: '6px 10px', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)',
  fontSize: 'var(--fs-sm)',
}
