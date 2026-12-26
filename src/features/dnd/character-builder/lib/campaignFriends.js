// src/features/dnd/character-builder/lib/campaignFriends.js
// Campaigns and AuchLauncher friends: invites, the campaign group chat,
// friend requests and who is online. Same Supabase project as the
// launcher — friends and chats are its tables (social_*), the campaign
// side is scripts/dnd-campaign-friends.sql.

import { useEffect, useState } from 'react'
import { supabase } from './supabase'

/** A database update is missing (functions / tables not there yet). */
export function isMissingSetup(error) {
  const msg = `${error?.message || ''} ${error?.code || ''}`
  return /PGRST202|42883|42P01|does not exist|schema cache|Could not find the function/i.test(msg)
}

export const MISSING_SETUP_TEXT =
  'Dafür fehlt noch ein Datenbank-Update (Freunde & Kampagnen). Ohne es geht das noch nicht.'

function friendlyError(error) {
  if (isMissingSetup(error)) return new Error(MISSING_SETUP_TEXT)
  const m = error?.message || String(error)
  if (/NOT_FRIENDS/.test(m)) return new Error('Ihr seid (noch) keine Freunde im AuchLauncher.')
  if (/ALREADY_MEMBER/.test(m)) return new Error('Ist schon in der Kampagne.')
  if (/NOT_GM/.test(m)) return new Error('Nur die Spielleitung kann einladen.')
  if (/NOT_MEMBER/.test(m)) return new Error('Du bist nicht in dieser Kampagne.')
  if (/too many requests/.test(m)) return new Error('Zu viele Freundschaftsanfragen heute — morgen wieder.')
  return error instanceof Error ? error : new Error(m)
}

// ── Friends ─────────────────────────────────────────────────

/** Everyone I have a friendship row with: relation friend | incoming | outgoing. */
export async function listFriendships() {
  const { data, error } = await supabase.rpc('social_friends')
  if (error) throw friendlyError(error)
  return data || []
}

/** Map user id → { relation, request_id } for quick lookups. */
export function relationMap(rows) {
  const out = {}
  for (const r of rows || []) out[r.user_id] = { relation: r.relation, requestId: r.request_id }
  return out
}

/** Send a friend request (or accept theirs). */
export async function befriend(userId) {
  const { data, error } = await supabase.rpc('social_request', { target: userId })
  if (error) throw friendlyError(error)
  return data   // 'requested' | 'accepted' | 'pending' | 'already'
}

export async function acceptFriend(requestId) {
  const { error } = await supabase.rpc('social_respond', { request_id: requestId, accept: true })
  if (error) throw friendlyError(error)
}

// ── Invites ─────────────────────────────────────────────────

/** GM: invite a friend. Also sends them a launcher chat message. */
export async function inviteFriend(campaignId, friendId) {
  const { data, error } = await supabase.rpc('dnd_invite_friend', { p_campaign: campaignId, p_friend: friendId })
  if (error) throw friendlyError(error)
  return data
}

/** GM: open invites of one campaign. */
export async function listSentInvites(campaignId) {
  const { data, error } = await supabase
    .from('dnd_campaign_invites')
    .select('id, invitee, created_at')
    .eq('campaign_id', campaignId)
  if (error) throw friendlyError(error)
  return data || []
}

/** Withdraw (GM) or decline (player) an invite. */
export async function removeInvite(inviteId) {
  const { error } = await supabase.from('dnd_campaign_invites').delete().eq('id', inviteId)
  if (error) throw friendlyError(error)
}

/** Player: my open invites; null when the database update is missing. */
export async function listMyInvites() {
  const { data, error } = await supabase.rpc('dnd_my_invites')
  if (error) {
    if (isMissingSetup(error)) return null
    throw friendlyError(error)
  }
  return data || []
}

// ── Group chat ──────────────────────────────────────────────

/** The campaign's group chat id (created on first use). */
export async function openCampaignChat(campaignId) {
  const { data, error } = await supabase.rpc('dnd_campaign_chat', { p_campaign: campaignId })
  if (error) throw friendlyError(error)
  return data
}

export async function loadChat(convId, limit = 60) {
  const [msgs, mem] = await Promise.all([
    supabase.from('social_messages')
      .select('id, sender, kind, body, payload, created_at')
      .eq('conversation_id', convId)
      .order('created_at', { ascending: false })
      .limit(limit),
    supabase.rpc('social_members_of', { conv: convId }),
  ])
  if (msgs.error) throw friendlyError(msgs.error)
  const names = {}
  for (const m of mem.data || []) names[m.user_id] = m.player_name
  return { messages: (msgs.data || []).reverse(), names }
}

export async function sendChat(convId, senderId, body) {
  const text = String(body || '').trim().slice(0, 2000)
  if (!text) return
  const { error } = await supabase.from('social_messages')
    .insert({ conversation_id: convId, sender: senderId, kind: 'text', body: text })
  if (error) throw friendlyError(error)
}

export function markChatRead(convId) {
  supabase.rpc('social_mark_read', { conv: convId }).then(() => {}, () => {})
}

/** Live: new messages in one chat. Returns the unsubscribe function. */
export function watchChat(convId, onMessage) {
  const channel = supabase
    .channel(`dnd-chat:${convId}`)
    .on('postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'social_messages', filter: `conversation_id=eq.${convId}` },
      (payload) => { if (payload.new) onMessage(payload.new) })
    .subscribe()
  return () => { supabase.removeChannel(channel) }
}

/** The NerdShelf part of a chat message (invite / session started), if any. */
export function nerdshelfPayload(message) {
  const p = message?.payload?.nerdshelf
  if (!p || typeof p !== 'object') return null
  if (p.type !== 'campaign' && p.type !== 'session') return null
  return p
}

// ── Online (launcher presence) ──────────────────────────────

// The launcher's presence channel: key = user id, payload { name, game,
// status: online | afk | dnd }. NerdShelf only listens — it never tracks,
// so the launcher's own status stays what the player set there.
const STATUS_LABEL = { online: 'Online', afk: 'Abwesend', dnd: 'Nicht stören' }

/** Readable state for one presence entry, or null when offline. */
export function presenceInfo(meta) {
  if (!meta) return null
  const status = STATUS_LABEL[meta.status] ? meta.status : 'online'
  const game = typeof meta.game === 'string' && meta.game ? meta.game : null
  return {
    status,
    label: game ? `${STATUS_LABEL[status]} · spielt ${game}` : `${STATUS_LABEL[status]} (AuchLauncher)`,
  }
}

/** One entry per user: the meta that names a game wins (as in the launcher). */
export function flattenPresence(state) {
  const out = {}
  for (const [id, metas] of Object.entries(state || {})) {
    const list = Array.isArray(metas) ? metas : []
    out[id] = list.find((m) => m?.game) || list[list.length - 1] || {}
  }
  return out
}

let channel = null
let online = {}
const listeners = new Set()

function startPresence() {
  if (channel) return
  channel = supabase.channel('auch-online')
  channel
    .on('presence', { event: 'sync' }, () => {
      online = flattenPresence(channel?.presenceState())
      for (const fn of listeners) fn(online)
    })
    .subscribe()
}

function stopPresence() {
  if (!channel || listeners.size) return
  supabase.removeChannel(channel)
  channel = null
  online = {}
}

/** Who is online in the launcher: { [userId]: presence meta }. */
export function useAuchOnline(enabled = true) {
  const [state, setState] = useState(online)
  useEffect(() => {
    if (!enabled) return undefined
    listeners.add(setState)
    startPresence()
    return () => {
      listeners.delete(setState)
      // leave the channel a little later so page changes don't reconnect
      setTimeout(stopPresence, 5000)
    }
  }, [enabled])
  return state
}
