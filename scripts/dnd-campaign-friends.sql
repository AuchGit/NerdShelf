-- scripts/dnd-campaign-friends.sql
-- =====================================================================
-- D&D campaigns + AuchLauncher friends
--
--   * The GM invites friends into a campaign. The invite shows up in
--     NerdShelf (Campaigns page) and as a chat message in the launcher
--     (push included), with the join token.
--   * One group chat per campaign (social_conversations), created on
--     first use; new members are added, leaving members removed.
--   * Starting a session posts a message with the join link into that
--     group chat (at most once per 15 minutes).
--
-- Needs the launcher's chat tables (social.sql) in the same project.
-- Idempotent — safe to re-run. Apply in the Supabase SQL editor.
-- Depends on: dnd-campaigns-schema.sql, dnd-campaigns-edition.sql,
--             dnd-session-active.sql
-- =====================================================================

do $$
begin
  if to_regclass('public.social_conversations') is null then
    raise exception 'Die Chat-Tabellen des AuchLaunchers fehlen (social.sql) — erst die einspielen.';
  end if;
end $$;


-- ─────────────────────────────────────────────────────────────────────
-- 1. Invites
-- ─────────────────────────────────────────────────────────────────────
create table if not exists public.dnd_campaign_invites (
  id          uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.dnd_campaigns(id) on delete cascade,
  inviter     uuid not null references auth.users(id) on delete cascade,
  invitee     uuid not null references auth.users(id) on delete cascade,
  created_at  timestamptz not null default now(),
  unique (campaign_id, invitee)
);
create index if not exists dnd_campaign_invites_invitee_idx on public.dnd_campaign_invites(invitee);

alter table public.dnd_campaign_invites enable row level security;

-- Inviter and invitee see the invite; either can remove it (withdraw /
-- decline). Writing only through dnd_invite_friend.
drop policy if exists dnd_campaign_invites_select on public.dnd_campaign_invites;
create policy dnd_campaign_invites_select on public.dnd_campaign_invites
  for select to authenticated
  using (inviter = auth.uid() or invitee = auth.uid());

drop policy if exists dnd_campaign_invites_delete on public.dnd_campaign_invites;
create policy dnd_campaign_invites_delete on public.dnd_campaign_invites
  for delete to authenticated
  using (inviter = auth.uid() or invitee = auth.uid());


-- ─────────────────────────────────────────────────────────────────────
-- 2. Group chat per campaign
-- ─────────────────────────────────────────────────────────────────────
alter table public.dnd_campaigns
  add column if not exists chat_id uuid references public.social_conversations(id) on delete set null;

-- Internal: the campaign's group chat, created with the GM and every
-- player if it doesn't exist (yet / any more). Not callable by clients.
create or replace function public.dnd_ensure_campaign_chat(p_campaign uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  c    record;
  conv uuid;
  nm   text;
begin
  select id, name, gm_id, chat_id into c from public.dnd_campaigns where id = p_campaign;
  if c.id is null then return null; end if;
  conv := c.chat_id;
  if conv is not null and not exists (select 1 from public.social_conversations where id = conv) then
    conv := null;
  end if;
  if conv is null then
    nm := left(coalesce(nullif(trim(c.name), ''), 'Kampagne'), 60);
    insert into public.social_conversations (kind, name, created_by)
    values ('group', nm, c.gm_id) returning id into conv;
    insert into public.social_members (conversation_id, user_id, role)
    values (conv, c.gm_id, 'owner') on conflict do nothing;
    insert into public.social_members (conversation_id, user_id)
      select distinct conv, m.user_id from public.dnd_campaign_members m
       where m.campaign_id = p_campaign and m.user_id <> c.gm_id
    on conflict do nothing;
    insert into public.social_messages (conversation_id, sender, kind, body)
    values (conv, c.gm_id, 'system', 'Gruppenchat der Kampagne „' || nm || '“ (NerdShelf)');
    update public.dnd_campaigns set chat_id = conv where id = p_campaign;
  end if;
  return conv;
end $$;

revoke all on function public.dnd_ensure_campaign_chat(uuid) from public, anon, authenticated;

-- Open the campaign's group chat (GM or player): creates it on first use
-- and puts the caller (back) in. Returns the conversation id.
create or replace function public.dnd_campaign_chat(p_campaign uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me   uuid := auth.uid();
  conv uuid;
begin
  if me is null then raise exception 'NOT_AUTHENTICATED'; end if;
  if not (public.dnd_is_campaign_gm(p_campaign) or public.dnd_is_campaign_member(p_campaign)) then
    raise exception 'NOT_MEMBER';
  end if;
  conv := public.dnd_ensure_campaign_chat(p_campaign);
  insert into public.social_members (conversation_id, user_id) values (conv, me) on conflict do nothing;
  return conv;
end $$;

revoke all on function public.dnd_campaign_chat(uuid) from public, anon;
grant execute on function public.dnd_campaign_chat(uuid) to authenticated;


-- ─────────────────────────────────────────────────────────────────────
-- 3. Invite a friend (GM only)
-- ─────────────────────────────────────────────────────────────────────
create or replace function public.dnd_invite_friend(p_campaign uuid, p_friend uuid)
returns text language plpgsql security definer set search_path = public as $$
declare
  me     uuid := auth.uid();
  c      record;
  conv   uuid;
  recent boolean;
begin
  if me is null then raise exception 'NOT_AUTHENTICATED'; end if;
  select id, name, gm_id, join_token into c from public.dnd_campaigns where id = p_campaign;
  if c.id is null or c.gm_id <> me then raise exception 'NOT_GM'; end if;
  if p_friend is null or p_friend = me then raise exception 'INVALID_TARGET'; end if;
  if not public.social_are_friends(me, p_friend) then raise exception 'NOT_FRIENDS'; end if;
  if exists (select 1 from public.dnd_campaign_members
              where campaign_id = p_campaign and user_id = p_friend) then
    raise exception 'ALREADY_MEMBER';
  end if;

  -- Clicking twice doesn't send the chat message twice.
  select exists (select 1 from public.dnd_campaign_invites
                  where campaign_id = p_campaign and invitee = p_friend
                    and created_at > now() - interval '10 minutes') into recent;

  insert into public.dnd_campaign_invites (campaign_id, inviter, invitee)
  values (p_campaign, me, p_friend)
  on conflict (campaign_id, invitee) do update set inviter = excluded.inviter, created_at = now();

  if recent then return 'already'; end if;

  conv := public.social_open_direct(p_friend);
  insert into public.social_messages (conversation_id, sender, kind, body, payload)
  values (conv, me, 'text',
          left('Einladung zur Kampagne „' || c.name || '“ in NerdShelf: '
               || 'https://auchgit.github.io/NerdShelf/dnd/?join=' || c.join_token, 2000),
          jsonb_build_object('nerdshelf', jsonb_build_object(
            'type', 'campaign', 'campaign', c.id, 'name', c.name, 'token', c.join_token)));
  return 'invited';
end $$;

revoke all on function public.dnd_invite_friend(uuid, uuid) from public, anon;
grant execute on function public.dnd_invite_friend(uuid, uuid) to authenticated;

-- Open invites for me, with what the join dialog needs. Players can't read
-- a campaign before joining (RLS), so this goes through a definer function.
create or replace function public.dnd_my_invites()
returns table (id uuid, campaign_id uuid, name text, edition text, token text,
               inviter_name text, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select i.id, c.id, c.name, c.edition, c.join_token, public.social_name(i.inviter), i.created_at
    from public.dnd_campaign_invites i
    join public.dnd_campaigns c on c.id = i.campaign_id
   where i.invitee = auth.uid()
     and not exists (select 1 from public.dnd_campaign_members m
                      where m.campaign_id = c.id and m.user_id = auth.uid())
   order by i.created_at desc
$$;

revoke all on function public.dnd_my_invites() from public, anon;
grant execute on function public.dnd_my_invites() to authenticated;


-- ─────────────────────────────────────────────────────────────────────
-- 4. Members joining / leaving: invite done, group chat in sync
--    A chat problem never stops a join or a leave.
-- ─────────────────────────────────────────────────────────────────────
create or replace function public.dnd_member_joined() returns trigger
language plpgsql security definer set search_path = public as $$
declare conv uuid;
begin
  begin
    delete from public.dnd_campaign_invites
     where campaign_id = new.campaign_id and invitee = new.user_id;
    select chat_id into conv from public.dnd_campaigns where id = new.campaign_id;
    if conv is not null
       and exists (select 1 from public.social_conversations where id = conv)
       and not exists (select 1 from public.social_members
                        where conversation_id = conv and user_id = new.user_id) then
      insert into public.social_members (conversation_id, user_id) values (conv, new.user_id)
      on conflict do nothing;
      insert into public.social_messages (conversation_id, sender, kind, body)
      values (conv, new.user_id, 'system', public.social_name(new.user_id) || ' ist der Kampagne beigetreten');
    end if;
  exception when others then
    null;
  end;
  return new;
end $$;

drop trigger if exists dnd_member_joined on public.dnd_campaign_members;
create trigger dnd_member_joined after insert on public.dnd_campaign_members
  for each row execute function public.dnd_member_joined();

create or replace function public.dnd_member_left() returns trigger
language plpgsql security definer set search_path = public as $$
declare c record;
begin
  begin
    -- still in with another character? then nothing changes
    if exists (select 1 from public.dnd_campaign_members
                where campaign_id = old.campaign_id and user_id = old.user_id) then
      return old;
    end if;
    select chat_id, gm_id into c from public.dnd_campaigns where id = old.campaign_id;
    if c.chat_id is not null and c.gm_id <> old.user_id then
      delete from public.social_members where conversation_id = c.chat_id and user_id = old.user_id;
    end if;
  exception when others then
    null;
  end;
  return old;
end $$;

drop trigger if exists dnd_member_left on public.dnd_campaign_members;
create trigger dnd_member_left after delete on public.dnd_campaign_members
  for each row execute function public.dnd_member_left();


-- ─────────────────────────────────────────────────────────────────────
-- 5. Session started → message in the group chat
-- ─────────────────────────────────────────────────────────────────────
create or replace function public.dnd_session_notice() returns trigger
language plpgsql security definer set search_path = public as $$
declare conv uuid;
begin
  begin
    if not exists (select 1 from public.dnd_campaign_members where campaign_id = new.id) then
      return new;
    end if;
    conv := public.dnd_ensure_campaign_chat(new.id);
    if conv is null then return new; end if;
    -- start, stop, start again: one message is enough
    if exists (select 1 from public.social_messages
                where conversation_id = conv
                  and created_at > now() - interval '15 minutes'
                  and payload -> 'nerdshelf' ->> 'type' = 'session') then
      return new;
    end if;
    insert into public.social_messages (conversation_id, sender, kind, body, payload)
    values (conv, new.gm_id, 'text',
            left('Session gestartet: „' || new.name || '“ — jetzt beitreten: '
                 || 'https://auchgit.github.io/NerdShelf/dnd/#/campaign/' || new.id || '/vtt', 2000),
            jsonb_build_object('nerdshelf', jsonb_build_object(
              'type', 'session', 'campaign', new.id, 'name', new.name)));
  exception when others then
    null;
  end;
  return new;
end $$;

drop trigger if exists dnd_session_notice on public.dnd_campaigns;
create trigger dnd_session_notice after update of session_active on public.dnd_campaigns
  for each row when (new.session_active and not coalesce(old.session_active, false))
  execute function public.dnd_session_notice();


-- ─────────────────────────────────────────────────────────────────────
-- 6. Realtime: new invites show up without a reload
-- ─────────────────────────────────────────────────────────────────────
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
        where pubname = 'supabase_realtime' and schemaname = 'public'
          and tablename = 'dnd_campaign_invites')
  then
    execute 'alter publication supabase_realtime add table public.dnd_campaign_invites';
  end if;
end $$;

do $$
begin
  raise notice '=== dnd-campaign-friends applied ===';
  raise notice 'dnd_campaign_invites, dnd_campaigns.chat_id, invite/chat functions, session notice: ready';
end $$;
