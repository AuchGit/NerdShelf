import { describe, it, expect, vi } from 'vitest'

const rpc = vi.fn()
vi.mock('../supabase', () => ({ supabase: { rpc: (...a) => rpc(...a) } }))

const {
  isMissingSetup, relationMap, nerdshelfPayload, presenceInfo, flattenPresence,
  listMyInvites, inviteFriend, MISSING_SETUP_TEXT,
} = await import('../campaignFriends')

describe('campaignFriends', () => {
  it('erkennt fehlendes Datenbank-Update', () => {
    expect(isMissingSetup({ code: 'PGRST202', message: 'Could not find the function public.dnd_my_invites' })).toBe(true)
    expect(isMissingSetup({ code: '42P01', message: 'relation "public.dnd_campaign_invites" does not exist' })).toBe(true)
    expect(isMissingSetup({ message: 'NOT_FRIENDS' })).toBe(false)
  })

  it('ordnet Freundschaften nach Nutzer', () => {
    const m = relationMap([
      { user_id: 'a', relation: 'friend', request_id: 1 },
      { user_id: 'b', relation: 'incoming', request_id: 7 },
    ])
    expect(m.a.relation).toBe('friend')
    expect(m.b).toEqual({ relation: 'incoming', requestId: 7 })
    expect(m.c).toBeUndefined()
  })

  it('liest nur bekannte NerdShelf-Karten aus Chat-Nachrichten', () => {
    expect(nerdshelfPayload({ payload: { nerdshelf: { type: 'session', campaign: 'x', name: 'N' } } }).type).toBe('session')
    expect(nerdshelfPayload({ payload: { nerdshelf: { type: 'campaign', token: 'ABCD' } } }).token).toBe('ABCD')
    expect(nerdshelfPayload({ payload: { nerdshelf: { type: 'other' } } })).toBeNull()
    expect(nerdshelfPayload({ payload: { duel: {} } })).toBeNull()
    expect(nerdshelfPayload({ payload: null })).toBeNull()
  })

  it('beschreibt den Online-Status aus dem Launcher', () => {
    expect(presenceInfo(undefined)).toBeNull()
    expect(presenceInfo({ status: 'online' })).toEqual({ status: 'online', label: 'Online (AuchLauncher)' })
    expect(presenceInfo({ status: 'afk', game: 'Pongo' })).toEqual({ status: 'afk', label: 'Abwesend · spielt Pongo' })
    expect(presenceInfo({ status: 'seltsam' }).status).toBe('online')
  })

  it('nimmt pro Nutzer den Eintrag mit Spiel, sonst den letzten', () => {
    const out = flattenPresence({
      u1: [{ status: 'online' }, { status: 'online', game: 'X' }, { status: 'afk' }],
      u2: [{ status: 'dnd' }, { status: 'afk' }],
      u3: [],
    })
    expect(out.u1.game).toBe('X')
    expect(out.u2.status).toBe('afk')
    expect(out.u3).toEqual({})
  })

  it('Einladungen: ohne Datenbank-Update null statt Fehler', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } })
    expect(await listMyInvites()).toBeNull()
    rpc.mockResolvedValueOnce({ data: [{ id: 'i1' }], error: null })
    expect(await listMyInvites()).toEqual([{ id: 'i1' }])
  })

  it('Einladen: verständliche Fehler', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'NOT_FRIENDS' } })
    await expect(inviteFriend('c', 'f')).rejects.toThrow(/keine Freunde/)
    rpc.mockResolvedValueOnce({ data: null, error: { code: '42883', message: 'function does not exist' } })
    await expect(inviteFriend('c', 'f')).rejects.toThrow(MISSING_SETUP_TEXT)
    rpc.mockResolvedValueOnce({ data: 'invited', error: null })
    expect(await inviteFriend('c', 'f')).toBe('invited')
    expect(rpc).toHaveBeenLastCalledWith('dnd_invite_friend', { p_campaign: 'c', p_friend: 'f' })
  })
})
