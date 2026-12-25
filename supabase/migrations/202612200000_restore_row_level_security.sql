-- Restore row level security on the core tables.
--
-- 202605170030_custom_auth_api.sql dropped and recreated profiles, lists,
-- list_members and list_items (and created app_users and app_sessions)
-- without enabling RLS again, and list_categories (202605181000) was created
-- without it. With RLS off, Supabase's default table grants let anyone who
-- has the publishable key -- it ships in the browser bundle -- read and
-- change these tables directly through the REST API (every list, item and
-- profile, and the legacy password hashes in app_users), and Realtime sends
-- their row changes to any subscriber.
--
-- The app does not rely on that access. It reads and writes through the
-- *_with_session functions, which are security definer and so unaffected by
-- RLS. The only direct table access is:
--   * lists: read by list members (titles for the mutation log), and an
--     anonymous HEAD probe in /api/keep-alive (zero rows is still a success);
--   * Realtime postgres_changes on lists, list_members and list_items, used
--     as a "something changed, read again" signal. The member SELECT
--     policies below keep that working for signed-in members, and only them.
--
-- No INSERT/UPDATE/DELETE policies are created: direct writes stay denied.
-- Safe to run more than once, and on a database where part of this was
-- already done by hand.

-- Policy helpers. Security definer so they can read list_members without
-- going through (and recursing into) its own policy. Same definitions as in
-- 202605162200_init.sql, re-created in case they did not survive the table
-- rebuilds.
create or replace function public.is_list_member(target_list_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1
    from public.list_members
    where list_id = target_list_id
      and user_id = auth.uid()
  );
$$;

create or replace function public.shares_list_with(target_user_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1
    from public.list_members my_membership
    join public.list_members shared_membership
      on shared_membership.list_id = my_membership.list_id
    where my_membership.user_id = auth.uid()
      and shared_membership.user_id = target_user_id
  );
$$;

grant execute on function public.is_list_member(uuid) to authenticated;
grant execute on function public.shares_list_with(uuid) to authenticated;

alter table public.profiles enable row level security;
alter table public.lists enable row level security;
alter table public.list_members enable row level security;
alter table public.list_items enable row level security;
alter table public.list_categories enable row level security;

drop policy if exists "profiles_select_own_or_shared" on public.profiles;
create policy "profiles_select_own_or_shared"
on public.profiles
for select
to authenticated
using (
  id = auth.uid()
  or public.shares_list_with(id)
);

drop policy if exists "lists_member_select" on public.lists;
create policy "lists_member_select"
on public.lists
for select
to authenticated
using (public.is_list_member(id));

drop policy if exists "list_members_member_select" on public.list_members;
create policy "list_members_member_select"
on public.list_members
for select
to authenticated
using (public.is_list_member(list_id));

drop policy if exists "list_items_member_select" on public.list_items;
create policy "list_items_member_select"
on public.list_items
for select
to authenticated
using (public.is_list_member(list_id));

drop policy if exists "list_categories_member_select" on public.list_categories;
create policy "list_categories_member_select"
on public.list_categories
for select
to authenticated
using (public.is_list_member(list_id));

-- Credentials and sessions of the retired email/password sign-in. Only
-- security definer functions may touch them: RLS with no policies, and no
-- table privileges for the API roles either.
do $$
begin
  if to_regclass('public.app_users') is not null then
    alter table public.app_users enable row level security;
    revoke all on table public.app_users from anon, authenticated;
  end if;

  if to_regclass('public.app_sessions') is not null then
    alter table public.app_sessions enable row level security;
    revoke all on table public.app_sessions from anon, authenticated;
  end if;
end;
$$;
