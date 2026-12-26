// Campaigns page: invites from friends (sent by a GM via "Freunde einladen").
// "Beitreten" opens the usual join dialog with the token filled in.

import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { Button, Panel } from '../../../../../shared/ui'
import { listMyInvites, removeInvite } from '../../lib/campaignFriends'

export default function MyInvites({ uid, onJoin }) {
  const [invites, setInvites] = useState([])
  // false until the database knows invites (scripts/dnd-campaign-friends.sql)
  const [ready, setReady] = useState(false)

  const load = useCallback(() => {
    listMyInvites().then((l) => { setReady(!!l); setInvites(l || []) }, () => setInvites([]))
  }, [])

  useEffect(() => { load() }, [load])

  // Live: a new invite without a reload.
  useEffect(() => {
    if (!uid || !ready) return undefined
    const channel = supabase
      .channel(`dnd-invites:${uid}`)
      .on('postgres_changes',
        { event: '*', schema: 'public', table: 'dnd_campaign_invites', filter: `invitee=eq.${uid}` },
        () => load())
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [uid, ready, load])

  async function decline(inv) {
    setInvites((l) => l.filter((x) => x.id !== inv.id))
    try { await removeInvite(inv.id) } catch { load() }
  }

  if (!invites.length) return null
  return (
    <div style={{ marginBottom: 'var(--space-5)' }}>
      <div style={{ fontSize: 'var(--fs-sm)', fontWeight: 'var(--fw-semibold)', color: 'var(--color-text-muted)', marginBottom: 'var(--space-2)' }}>
        Einladungen ({invites.length})
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
        {invites.map((inv) => (
          <Panel key={inv.id} padding="sm" style={{
            display: 'flex', alignItems: 'center', gap: 'var(--space-3)', flexWrap: 'wrap',
            borderColor: 'var(--color-accent)',
          }}>
            <div style={{ flex: 1, minWidth: 200 }}>
              <div style={{ fontWeight: 'var(--fw-semibold)' }}>{inv.name}</div>
              <div style={{ color: 'var(--color-text-muted)', fontSize: 'var(--fs-sm)' }}>
                {inv.inviter_name} lädt dich ein · {inv.edition === '5.5e' ? 'D&D 2024 (5.5e)' : 'D&D 2014 (5e)'}
              </div>
            </div>
            <Button size="sm" onClick={() => onJoin(inv.token)}>Beitreten</Button>
            <Button size="sm" variant="ghost" onClick={() => decline(inv)}>Ablehnen</Button>
          </Panel>
        ))}
      </div>
    </div>
  )
}
