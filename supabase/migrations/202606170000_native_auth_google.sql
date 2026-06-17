-- Migrate identity from the custom app_users/app_sessions system to Supabase
-- native auth (Google OAuth only). auth.users.id becomes the identity; all
-- RPCs resolve the caller via auth.uid() instead of a session token.

-- B1. Drop FKs to app_users so rows can be re-pointed to auth.users ids
-- during the lazy per-user claim in sync_user_after_login(). Columns stay
-- plain uuid; app_users/app_sessions/profiles rows are kept as the
-- migration source until each user logs in once with Google.
alter table public.profiles
  drop constraint if exists profiles_id_fkey;

-- Existing users already have a legacy profile row with their email. The
-- auth.users trigger creates a new profile with the same email before
-- sync_user_after_login() can delete the legacy profile, so email cannot stay
-- unique during the lazy claim transition.
alter table public.profiles
  drop constraint if exists profiles_email_key;

alter table public.lists
  drop constraint if exists lists_owner_user_id_fkey;

alter table public.list_members
  drop constraint if exists list_members_user_id_fkey;

alter table public.list_items
  drop constraint if exists list_items_created_by_fkey;

alter table public.list_items
  drop constraint if exists list_items_updated_by_fkey;

-- B2. New Google sign-ins get a profile row automatically.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, first_name, full_name, avatar_url, locale)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data->>'name', new.raw_user_meta_data->>'full_name'),
    coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name'),
    coalesce(new.raw_user_meta_data->>'avatar_url', new.raw_user_meta_data->>'picture'),
    'en'
  )
  on conflict (id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_user();

-- B3. Called once per login from the auth callback. Overwrites the
-- profile's name/avatar from Google every time, and on first login
-- re-points all rows owned by a matching legacy app_users.email to the
-- new auth.users.id. Idempotent: a no-op once the legacy row is gone.
create or replace function public.sync_user_after_login(p_locale text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_email text := lower(trim(coalesce(auth.email(), '')));
  v_user auth.users;
  v_legacy_id uuid;
begin
  if v_uid is null or v_email = '' then
    raise exception 'Unauthorized';
  end if;

  select * into v_user from auth.users where id = v_uid;

  insert into public.profiles (id, email, first_name, full_name, avatar_url, locale)
  values (
    v_uid,
    v_email,
    coalesce(v_user.raw_user_meta_data->>'name', v_user.raw_user_meta_data->>'full_name'),
    coalesce(v_user.raw_user_meta_data->>'full_name', v_user.raw_user_meta_data->>'name'),
    coalesce(v_user.raw_user_meta_data->>'avatar_url', v_user.raw_user_meta_data->>'picture'),
    case when p_locale in ('en', 'he') then p_locale else 'en' end
  )
  on conflict (id) do update set
    email = excluded.email,
    first_name = excluded.first_name,
    full_name = excluded.full_name,
    avatar_url = excluded.avatar_url;

  select id into v_legacy_id
  from public.app_users
  where lower(email) = v_email
    and id <> v_uid
  limit 1;

  if v_legacy_id is not null then
    update public.lists set owner_user_id = v_uid where owner_user_id = v_legacy_id;
    update public.list_items set created_by = v_uid where created_by = v_legacy_id;
    update public.list_items set updated_by = v_uid where updated_by = v_legacy_id;

    update public.list_members m
    set user_id = v_uid,
        role = case when m.role = 'owner' then 'owner' else role end
    where m.user_id = v_legacy_id
      and not exists (
        select 1 from public.list_members e
        where e.list_id = m.list_id and e.user_id = v_uid
      );

    update public.list_members e
    set role = 'owner'
    from public.list_members l
    where l.user_id = v_legacy_id
      and l.role = 'owner'
      and e.list_id = l.list_id
      and e.user_id = v_uid;

    delete from public.list_members where user_id = v_legacy_id;

    update public.profiles p
    set locale = lp.locale
    from public.profiles lp
    where lp.id = v_legacy_id and p.id = v_uid;

    delete from public.app_sessions where user_id = v_legacy_id;
    delete from public.profiles where id = v_legacy_id;
    delete from public.app_users where id = v_legacy_id;
  end if;

  return (select to_jsonb(p) from public.profiles p where p.id = v_uid);
end;
$$;

grant execute on function public.sync_user_after_login(text) to authenticated;

-- B4. Convert every *_with_session RPC from a session-token first argument
-- to auth.uid(). Old (token-first) overloads are dropped explicitly since
-- a parameter-count change creates a new overload rather than replacing
-- the old one.

drop function if exists public.get_viewer_by_session(uuid);

create or replace function public.get_viewer_by_session()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  current_user_id uuid;
  current_profile public.profiles;
begin
  current_user_id := auth.uid();

  if current_user_id is null then
    return null;
  end if;

  select *
  into current_profile
  from public.profiles
  where id = current_user_id;

  return jsonb_build_object(
    'id', current_user_id,
    'email', current_profile.email,
    'profile', to_jsonb(current_profile)
  );
end;
$$;

drop function if exists public.get_dashboard_by_session(uuid);

create or replace function public.get_dashboard_by_session()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  current_user_id uuid;
  payload jsonb;
begin
  current_user_id := auth.uid();

  if current_user_id is null then
    raise exception 'Unauthorized';
  end if;

  select jsonb_build_object(
    'viewer', jsonb_build_object(
      'id', profile.id,
      'email', profile.email
    ),
    'profile', to_jsonb(profile),
    'lists', coalesce((
      select jsonb_agg(list_entry order by (list_entry->>'updated_at') desc)
      from (
        select jsonb_build_object(
          'id', list_row.id,
          'owner_user_id', list_row.owner_user_id,
          'title', list_row.title,
          'share_slug', list_row.share_slug,
          'is_link_sharing_enabled', list_row.is_link_sharing_enabled,
          'shopping_mode_enabled', list_row.shopping_mode_enabled,
          'created_at', list_row.created_at,
          'updated_at', list_row.updated_at,
          'role', member.role,
          'member_count', (
            select count(*)
            from public.list_members count_member
            where count_member.list_id = list_row.id
          )
        ) as list_entry
        from public.list_members member
        join public.lists list_row on list_row.id = member.list_id
        where member.user_id = current_user_id
      ) dashboard_lists
    ), '[]'::jsonb)
  )
  into payload
  from public.profiles profile
  where profile.id = current_user_id;

  return payload;
end;
$$;

drop function if exists public.ensure_list_access(uuid, text);

create or replace function public.ensure_list_access(p_share_slug text)
returns public.lists
language plpgsql
security definer
set search_path = public
as $$
declare
  current_user_id uuid;
  target_list public.lists;
begin
  current_user_id := auth.uid();

  if current_user_id is null then
    raise exception 'Unauthorized';
  end if;

  select *
  into target_list
  from public.lists
  where share_slug = p_share_slug;

  if target_list.id is null then
    raise exception 'List not found';
  end if;

  if not exists (
    select 1
    from public.list_members
    where list_id = target_list.id
      and user_id = current_user_id
  ) then
    if not target_list.is_link_sharing_enabled then
      raise exception 'Not allowed';
    end if;

    insert into public.list_members (list_id, user_id, role, added_via_link)
    values (target_list.id, current_user_id, 'editor', true)
    on conflict (list_id, user_id) do nothing;
  end if;

  return target_list;
end;
$$;

drop function if exists public.get_list_payload_by_session(uuid, text);

create or replace function public.get_list_payload_by_session(p_share_slug text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  current_user_id uuid;
  target_list public.lists;
  payload jsonb;
begin
  current_user_id := auth.uid();

  if current_user_id is null then
    raise exception 'Unauthorized';
  end if;

  target_list := public.ensure_list_access(p_share_slug);

  select jsonb_build_object(
    'viewer', jsonb_build_object(
      'id', viewer.id,
      'email', viewer.email
    ),
    'profile', to_jsonb(viewer),
    'list', to_jsonb(target_list),
    'members', coalesce((
      select jsonb_agg(member_entry order by (member_entry->>'joined_at') asc)
      from (
        select jsonb_build_object(
          'list_id', member.list_id,
          'user_id', member.user_id,
          'role', member.role,
          'joined_at', member.joined_at,
          'added_via_link', member.added_via_link,
          'profile', to_jsonb(profile)
        ) as member_entry
        from public.list_members member
        join public.profiles profile on profile.id = member.user_id
        where member.list_id = target_list.id
      ) members_subquery
    ), '[]'::jsonb),
    'items', coalesce((
      select jsonb_agg(item_entry order by (item_entry->>'sort_index')::numeric asc, item_entry->>'created_at' asc)
      from (
        select to_jsonb(item_row) as item_entry
        from public.list_items item_row
        where item_row.list_id = target_list.id
          and item_row.deleted_at is null
      ) items_subquery
    ), '[]'::jsonb),
    'categories', coalesce((
      select jsonb_agg(to_jsonb(cat) order by cat.sort_index asc, cat.created_at asc)
      from public.list_categories cat
      where cat.list_id = target_list.id
        and cat.deleted_at is null
    ), '[]'::jsonb)
  )
  into payload
  from public.profiles viewer
  where viewer.id = current_user_id;

  return payload;
end;
$$;

drop function if exists public.create_list_with_session(uuid, text, text);

create or replace function public.create_list_with_session(
  p_title text,
  p_locale text default null
)
returns public.lists
language plpgsql
security definer
set search_path = public
as $$
declare
  current_user_id uuid;
  created_list public.lists;
begin
  current_user_id := auth.uid();

  if current_user_id is null then
    raise exception 'Unauthorized';
  end if;

  insert into public.lists (owner_user_id, title, share_slug)
  values (current_user_id, trim(p_title), public.generate_share_slug())
  returning * into created_list;

  insert into public.list_members (list_id, user_id, role, added_via_link)
  values (created_list.id, current_user_id, 'owner', false);

  if p_locale in ('en', 'he') then
    update public.profiles
    set locale = p_locale
    where id = current_user_id;
  end if;

  return created_list;
end;
$$;

drop function if exists public.rename_list_with_session(uuid, uuid, text);

create or replace function public.rename_list_with_session(
  p_list_id uuid,
  p_title text
)
returns public.lists
language plpgsql
security definer
set search_path = public
as $$
declare
  current_user_id uuid;
  updated_list public.lists;
begin
  current_user_id := auth.uid();

  if current_user_id is null then
    raise exception 'Unauthorized';
  end if;

  update public.lists
  set title = trim(p_title),
      updated_at = timezone('utc', now())
  where id = p_list_id
    and exists (
      select 1
      from public.list_members
      where list_id = p_list_id
        and user_id = current_user_id
    )
  returning * into updated_list;

  if updated_list.id is null then
    raise exception 'Not allowed';
  end if;

  return updated_list;
end;
$$;

drop function if exists public.update_profile_locale_with_session(uuid, text);

create or replace function public.update_profile_locale_with_session(p_locale text)
returns public.profiles
language plpgsql
security definer
set search_path = public
as $$
declare
  current_user_id uuid;
  updated_profile public.profiles;
begin
  current_user_id := auth.uid();

  if current_user_id is null then
    raise exception 'Unauthorized';
  end if;

  update public.profiles
  set locale = case when p_locale in ('en', 'he') then p_locale else locale end
  where id = current_user_id
  returning * into updated_profile;

  return updated_profile;
end;
$$;

drop function if exists public.add_list_item_with_session(uuid, uuid, uuid, text, numeric, text, uuid);

create or replace function public.add_list_item_with_session(
  p_list_id uuid,
  p_item_id uuid,
  p_name text,
  p_sort_index numeric,
  p_device_id text,
  p_mutation_id uuid
)
returns public.list_items
language plpgsql
security definer
set search_path = public
as $$
declare
  current_user_id uuid;
  created_item public.list_items;
begin
  current_user_id := auth.uid();

  if current_user_id is null then
    raise exception 'Unauthorized';
  end if;

  if not exists (
    select 1 from public.list_members
    where list_id = p_list_id and user_id = current_user_id
  ) then
    raise exception 'Not allowed';
  end if;

  insert into public.list_items (
    id, list_id, name, normalized_name, status, sort_index,
    created_by, updated_by, last_mutation_id, last_mutation_device_id
  )
  values (
    p_item_id, p_list_id, trim(p_name), public.normalize_product_name(p_name), 'active', p_sort_index,
    current_user_id, current_user_id, p_mutation_id, p_device_id
  )
  returning * into created_item;

  update public.lists set updated_at = timezone('utc', now()) where id = p_list_id;

  return created_item;
end;
$$;

drop function if exists public.update_list_item_name_with_session(uuid, uuid, text, text, uuid);

create or replace function public.update_list_item_name_with_session(
  p_item_id uuid,
  p_name text,
  p_device_id text,
  p_mutation_id uuid
)
returns public.list_items
language plpgsql
security definer
set search_path = public
as $$
declare
  current_user_id uuid;
  updated_item public.list_items;
begin
  current_user_id := auth.uid();

  if current_user_id is null then
    raise exception 'Unauthorized';
  end if;

  update public.list_items
  set name = trim(p_name),
      normalized_name = public.normalize_product_name(p_name),
      updated_by = current_user_id,
      last_mutation_id = p_mutation_id,
      last_mutation_device_id = p_device_id,
      updated_at = timezone('utc', now())
  where id = p_item_id
    and deleted_at is null
    and exists (
      select 1
      from public.list_members member
      where member.list_id = public.list_items.list_id
        and member.user_id = current_user_id
    )
  returning * into updated_item;

  return updated_item;
end;
$$;

drop function if exists public.archive_list_item_with_session(uuid, uuid, text, uuid);

create or replace function public.archive_list_item_with_session(
  p_item_id uuid,
  p_device_id text,
  p_mutation_id uuid
)
returns public.list_items
language plpgsql
security definer
set search_path = public
as $$
declare
  current_user_id uuid;
  archived_item public.list_items;
begin
  current_user_id := auth.uid();

  if current_user_id is null then
    raise exception 'Unauthorized';
  end if;

  update public.list_items
  set status = 'archived',
      archived_at = timezone('utc', now()),
      updated_by = current_user_id,
      last_mutation_id = p_mutation_id,
      last_mutation_device_id = p_device_id,
      updated_at = timezone('utc', now())
  where id = p_item_id
    and deleted_at is null
    and exists (
      select 1
      from public.list_members member
      where member.list_id = public.list_items.list_id
        and member.user_id = current_user_id
    )
  returning * into archived_item;

  return archived_item;
end;
$$;

drop function if exists public.restore_archived_item_with_session(uuid, uuid, numeric, text, uuid);

create or replace function public.restore_archived_item_with_session(
  p_item_id uuid,
  p_sort_index numeric,
  p_device_id text,
  p_mutation_id uuid
)
returns public.list_items
language plpgsql
security definer
set search_path = public
as $$
declare
  current_user_id uuid;
  restored_item public.list_items;
begin
  current_user_id := auth.uid();

  if current_user_id is null then
    raise exception 'Unauthorized';
  end if;

  update public.list_items
  set status = 'active',
      archived_at = null,
      sort_index = p_sort_index,
      updated_by = current_user_id,
      last_mutation_id = p_mutation_id,
      last_mutation_device_id = p_device_id,
      updated_at = timezone('utc', now())
  where id = p_item_id
    and deleted_at is null
    and exists (
      select 1
      from public.list_members member
      where member.list_id = public.list_items.list_id
        and member.user_id = current_user_id
    )
  returning * into restored_item;

  return restored_item;
end;
$$;

drop function if exists public.delete_list_item_with_session(uuid, uuid, text, uuid);

create or replace function public.delete_list_item_with_session(
  p_item_id uuid,
  p_device_id text,
  p_mutation_id uuid
)
returns public.list_items
language plpgsql
security definer
set search_path = public
as $$
declare
  current_user_id uuid;
  removed_item public.list_items;
begin
  current_user_id := auth.uid();

  if current_user_id is null then
    raise exception 'Unauthorized';
  end if;

  update public.list_items
  set deleted_at = timezone('utc', now()),
      updated_by = current_user_id,
      last_mutation_id = p_mutation_id,
      last_mutation_device_id = p_device_id,
      updated_at = timezone('utc', now())
  where id = p_item_id
    and deleted_at is null
    and exists (
      select 1
      from public.list_members member
      where member.list_id = public.list_items.list_id
        and member.user_id = current_user_id
    )
  returning * into removed_item;

  return removed_item;
end;
$$;

drop function if exists public.bulk_archive_active_items_with_session(uuid, uuid, text, uuid);

create or replace function public.bulk_archive_active_items_with_session(
  p_list_id uuid,
  p_device_id text,
  p_mutation_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  current_user_id uuid;
  updated_rows jsonb;
begin
  current_user_id := auth.uid();

  if current_user_id is null then
    raise exception 'Unauthorized';
  end if;

  if not exists (
    select 1
    from public.list_members
    where list_id = p_list_id
      and user_id = current_user_id
  ) then
    raise exception 'Not allowed';
  end if;

  with updated as (
    update public.list_items
    set status = 'archived',
        archived_at = timezone('utc', now()),
        updated_by = current_user_id,
        last_mutation_id = p_mutation_id,
        last_mutation_device_id = p_device_id,
        updated_at = timezone('utc', now())
    where list_id = p_list_id
      and status = 'active'
      and deleted_at is null
    returning to_jsonb(list_items) as row
  )
  select coalesce(jsonb_agg(row), '[]'::jsonb)
  into updated_rows
  from updated;

  return updated_rows;
end;
$$;

drop function if exists public.bulk_restore_archived_items_with_session(uuid, uuid, text, uuid);

create or replace function public.bulk_restore_archived_items_with_session(
  p_list_id uuid,
  p_device_id text,
  p_mutation_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  current_user_id uuid;
  updated_rows jsonb;
  base_sort numeric;
begin
  current_user_id := auth.uid();

  if current_user_id is null then
    raise exception 'Unauthorized';
  end if;

  if not exists (
    select 1
    from public.list_members
    where list_id = p_list_id
      and user_id = current_user_id
  ) then
    raise exception 'Not allowed';
  end if;

  select coalesce(max(sort_index), 0)
  into base_sort
  from public.list_items
  where list_id = p_list_id
    and deleted_at is null;

  with to_restore as (
    select id,
           row_number() over (order by archived_at desc nulls last, updated_at desc) as offset_rank
    from public.list_items
    where list_id = p_list_id
      and status = 'archived'
      and deleted_at is null
  ),
  updated as (
    update public.list_items li
    set status = 'active',
        archived_at = null,
        sort_index = base_sort + tr.offset_rank,
        updated_by = current_user_id,
        last_mutation_id = p_mutation_id,
        last_mutation_device_id = p_device_id,
        updated_at = timezone('utc', now())
    from to_restore tr
    where li.id = tr.id
    returning to_jsonb(li) as row
  )
  select coalesce(jsonb_agg(row), '[]'::jsonb)
  into updated_rows
  from updated;

  return updated_rows;
end;
$$;

drop function if exists public.create_list_category_with_session(uuid, uuid, text, text);

create or replace function public.create_list_category_with_session(
  p_list_id uuid,
  p_label text,
  p_color text default null
)
returns public.list_categories
language plpgsql
security definer
set search_path = public
as $$
declare
  current_user_id uuid;
  normalized_label text;
  normalized_color text;
  next_sort integer;
  created_row public.list_categories;
begin
  current_user_id := auth.uid();

  if current_user_id is null then
    raise exception 'Unauthorized';
  end if;

  if not exists (
    select 1
    from public.list_members
    where list_id = p_list_id
      and user_id = current_user_id
  ) then
    raise exception 'Not allowed';
  end if;

  normalized_label := nullif(trim(coalesce(p_label, '')), '');
  if normalized_label is null then
    raise exception 'Label is required';
  end if;

  if char_length(normalized_label) > 32 then
    raise exception 'Label too long';
  end if;

  normalized_color := lower(nullif(trim(coalesce(p_color, '')), ''));
  if normalized_color is null then
    normalized_color := '#6b5b4b';
  end if;

  if normalized_color !~ '^#[0-9a-f]{6}$' then
    raise exception 'Invalid color';
  end if;

  select coalesce(max(sort_index), -1) + 1 into next_sort
  from public.list_categories
  where list_id = p_list_id
    and deleted_at is null;

  insert into public.list_categories (list_id, label, color, sort_index)
  values (p_list_id, normalized_label, normalized_color, next_sort)
  returning * into created_row;

  return created_row;
end;
$$;

drop function if exists public.update_list_category_with_session(uuid, uuid, text, text);

create or replace function public.update_list_category_with_session(
  p_category_id uuid,
  p_label text default null,
  p_color text default null
)
returns public.list_categories
language plpgsql
security definer
set search_path = public
as $$
declare
  current_user_id uuid;
  normalized_label text;
  normalized_color text;
  updated_row public.list_categories;
begin
  current_user_id := auth.uid();

  if current_user_id is null then
    raise exception 'Unauthorized';
  end if;

  normalized_label := nullif(trim(coalesce(p_label, '')), '');
  if p_label is not null and normalized_label is null then
    raise exception 'Label is required';
  end if;

  if normalized_label is not null and char_length(normalized_label) > 32 then
    raise exception 'Label too long';
  end if;

  normalized_color := lower(nullif(trim(coalesce(p_color, '')), ''));
  if normalized_color is not null and normalized_color !~ '^#[0-9a-f]{6}$' then
    raise exception 'Invalid color';
  end if;

  update public.list_categories cat
  set label = coalesce(normalized_label, cat.label),
      color = coalesce(normalized_color, cat.color),
      updated_at = timezone('utc', now())
  where cat.id = p_category_id
    and cat.deleted_at is null
    and exists (
      select 1
      from public.list_members member
      where member.list_id = cat.list_id
        and member.user_id = current_user_id
    )
  returning * into updated_row;

  if updated_row.id is null then
    raise exception 'Category not found';
  end if;

  return updated_row;
end;
$$;

drop function if exists public.delete_list_category_with_session(uuid, uuid);

create or replace function public.delete_list_category_with_session(p_category_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  current_user_id uuid;
  target_list_id uuid;
begin
  current_user_id := auth.uid();

  if current_user_id is null then
    raise exception 'Unauthorized';
  end if;

  select list_id into target_list_id
  from public.list_categories
  where id = p_category_id
    and deleted_at is null;

  if target_list_id is null then
    raise exception 'Category not found';
  end if;

  if not exists (
    select 1
    from public.list_members
    where list_id = target_list_id
      and user_id = current_user_id
  ) then
    raise exception 'Not allowed';
  end if;

  update public.list_items
  set category = null,
      category_source = null,
      updated_at = timezone('utc', now())
  where list_id = target_list_id
    and category = p_category_id
    and deleted_at is null;

  update public.list_categories
  set deleted_at = timezone('utc', now()),
      updated_at = timezone('utc', now())
  where id = p_category_id;

  return p_category_id;
end;
$$;

drop function if exists public.update_list_item_category_with_session(uuid, uuid, text, text, text, uuid);

create or replace function public.update_list_item_category_with_session(
  p_item_id uuid,
  p_category text,
  p_custom_label text,
  p_device_id text,
  p_mutation_id uuid
)
returns public.list_items
language plpgsql
security definer
set search_path = public
as $$
declare
  current_user_id uuid;
  updated_item public.list_items;
  normalized_category_text text;
  normalized_category uuid;
  target_list_id uuid;
begin
  current_user_id := auth.uid();

  if current_user_id is null then
    raise exception 'Unauthorized';
  end if;

  normalized_category_text := nullif(trim(coalesce(p_category, '')), '');
  normalized_category := null;

  if normalized_category_text is not null then
    begin
      normalized_category := normalized_category_text::uuid;
    exception when others then
      raise exception 'Invalid category';
    end;
  end if;

  select list_id into target_list_id
  from public.list_items
  where id = p_item_id
    and deleted_at is null;

  if target_list_id is null then
    raise exception 'Item not found';
  end if;

  if normalized_category is not null and not exists (
    select 1
    from public.list_categories cat
    where cat.id = normalized_category
      and cat.list_id = target_list_id
      and cat.deleted_at is null
  ) then
    raise exception 'Invalid category';
  end if;

  update public.list_items
  set category = normalized_category,
      category_source = case
        when normalized_category is null then null
        else 'manual'
      end,
      updated_by = current_user_id,
      last_mutation_id = p_mutation_id,
      last_mutation_device_id = p_device_id,
      updated_at = timezone('utc', now())
  where id = p_item_id
    and deleted_at is null
    and exists (
      select 1
      from public.list_members member
      where member.list_id = public.list_items.list_id
        and member.user_id = current_user_id
    )
  returning * into updated_item;

  return updated_item;
end;
$$;

drop function if exists public.bulk_update_list_item_categories_with_session(uuid, uuid, uuid[], jsonb, text, uuid);

create or replace function public.bulk_update_list_item_categories_with_session(
  p_list_id uuid,
  p_item_ids uuid[],
  p_updates jsonb,
  p_device_id text,
  p_mutation_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  current_user_id uuid;
  updated_rows jsonb;
begin
  current_user_id := auth.uid();

  if current_user_id is null then
    raise exception 'Unauthorized';
  end if;

  if not exists (
    select 1
    from public.list_members
    where list_id = p_list_id
      and user_id = current_user_id
  ) then
    raise exception 'Not allowed';
  end if;

  if p_updates is null or jsonb_typeof(p_updates) <> 'array' then
    raise exception 'Invalid updates payload';
  end if;

  with normalized_updates as (
    select
      (entry.value->>'id')::uuid as id,
      nullif(trim(coalesce(entry.value->>'category', '')), '') as category_text
    from jsonb_array_elements(p_updates) as entry(value)
  ),
  parsed_updates as (
    select
      nu.id,
      case
        when nu.category_text is null then null
        when nu.category_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
          then nu.category_text::uuid
        else null
      end as category
    from normalized_updates nu
  ),
  validated_updates as (
    select
      pu.id,
      case
        when pu.category is null then null
        when exists (
          select 1
          from public.list_categories cat
          where cat.list_id = p_list_id
            and cat.id = pu.category
            and cat.deleted_at is null
        ) then pu.category
        else null
      end as category
    from parsed_updates pu
  ),
  updated as (
    update public.list_items li
    set category = vu.category,
        category_source = case when vu.category is null then null else 'ai' end,
        updated_by = current_user_id,
        last_mutation_id = p_mutation_id,
        last_mutation_device_id = p_device_id,
        updated_at = timezone('utc', now())
    from validated_updates vu
    where li.id = vu.id
      and li.list_id = p_list_id
      and li.id = any(p_item_ids)
      and li.deleted_at is null
    returning to_jsonb(li) as row
  )
  select coalesce(jsonb_agg(row), '[]'::jsonb)
  into updated_rows
  from updated;

  return updated_rows;
end;
$$;

drop function if exists public.reorder_list_categories_with_session(uuid, uuid, uuid[]);

create or replace function public.reorder_list_categories_with_session(
  p_list_id uuid,
  p_category_ids uuid[]
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  current_user_id uuid;
  provided_count integer;
  matched_count integer;
begin
  current_user_id := auth.uid();

  if current_user_id is null then
    raise exception 'Unauthorized';
  end if;

  if not exists (
    select 1
    from public.list_members
    where list_id = p_list_id
      and user_id = current_user_id
  ) then
    raise exception 'Not allowed';
  end if;

  if p_category_ids is null then
    raise exception 'Invalid category order';
  end if;

  if exists (
    select 1
    from unnest(p_category_ids) as ids(id)
    group by ids.id
    having count(*) > 1
  ) then
    raise exception 'Invalid category order';
  end if;

  provided_count := cardinality(p_category_ids);
  select count(*)
  into matched_count
  from unnest(p_category_ids) as ids(id)
  join public.list_categories cat
    on cat.id = ids.id
   and cat.list_id = p_list_id
   and cat.deleted_at is null;

  if matched_count < provided_count then
    raise notice
      'reorder_list_categories_with_session: ignored % stale category ids for list %',
      provided_count - matched_count,
      p_list_id;
  end if;

  with requested as (
    select
      cat.id,
      min(ranked.ordinality)::integer as ordinality
    from unnest(p_category_ids) with ordinality as ranked(id, ordinality)
    join public.list_categories cat
      on cat.id = ranked.id
     and cat.list_id = p_list_id
     and cat.deleted_at is null
    group by cat.id
  ),
  requested_meta as (
    select coalesce(max(ordinality), 0) as max_ordinality
    from requested
  ),
  missing as (
    select
      cat.id,
      requested_meta.max_ordinality
        + row_number() over (order by cat.sort_index asc, cat.created_at asc)::integer as ordinality
    from public.list_categories cat
    cross join requested_meta
    where cat.list_id = p_list_id
      and cat.deleted_at is null
      and not exists (
        select 1
        from requested req
        where req.id = cat.id
      )
  ),
  final_order as (
    select id, ordinality from requested
    union all
    select id, ordinality from missing
  )
  update public.list_categories cat
  set sort_index = final_order.ordinality - 1,
      updated_at = timezone('utc', now())
  from final_order
  where cat.id = final_order.id
    and cat.list_id = p_list_id
    and cat.deleted_at is null;

  update public.lists
  set updated_at = timezone('utc', now())
  where id = p_list_id;

  return jsonb_build_object('ok', true);
end;
$$;

drop function if exists public.start_shopping_with_session(uuid, uuid);

create or replace function public.start_shopping_with_session(p_list_id uuid)
returns public.lists
language plpgsql
security definer
set search_path = public
as $$
declare
  current_user_id uuid;
  updated_list public.lists;
begin
  current_user_id := auth.uid();

  if current_user_id is null then
    raise exception 'Unauthorized';
  end if;

  update public.lists
  set shopping_mode_enabled = true,
      updated_at = timezone('utc', now())
  where id = p_list_id
    and exists (
      select 1
      from public.list_members
      where list_id = p_list_id
        and user_id = current_user_id
    )
  returning * into updated_list;

  if updated_list.id is null then
    raise exception 'Not allowed';
  end if;

  return updated_list;
end;
$$;

drop function if exists public.finish_shopping_with_session(uuid, uuid, text, uuid);

create or replace function public.finish_shopping_with_session(
  p_list_id uuid,
  p_device_id text,
  p_mutation_id uuid
)
returns public.lists
language plpgsql
security definer
set search_path = public
as $$
declare
  current_user_id uuid;
  updated_list public.lists;
begin
  current_user_id := auth.uid();

  if current_user_id is null then
    raise exception 'Unauthorized';
  end if;

  if not exists (
    select 1
    from public.list_members
    where list_id = p_list_id
      and user_id = current_user_id
  ) then
    raise exception 'Not allowed';
  end if;

  update public.list_items
  set status = 'archived',
      archived_at = timezone('utc', now()),
      updated_by = current_user_id,
      last_mutation_id = p_mutation_id,
      last_mutation_device_id = p_device_id,
      updated_at = timezone('utc', now())
  where list_id = p_list_id
    and status = 'in_cart'
    and deleted_at is null;

  update public.lists
  set shopping_mode_enabled = false,
      updated_at = timezone('utc', now())
  where id = p_list_id
  returning * into updated_list;

  return updated_list;
end;
$$;

drop function if exists public.set_list_item_in_cart_with_session(uuid, uuid, text, uuid);

create or replace function public.set_list_item_in_cart_with_session(
  p_item_id uuid,
  p_device_id text,
  p_mutation_id uuid
)
returns public.list_items
language plpgsql
security definer
set search_path = public
as $$
declare
  current_user_id uuid;
  updated_item public.list_items;
begin
  current_user_id := auth.uid();

  if current_user_id is null then
    raise exception 'Unauthorized';
  end if;

  update public.list_items
  set status = 'in_cart',
      archived_at = null,
      updated_by = current_user_id,
      last_mutation_id = p_mutation_id,
      last_mutation_device_id = p_device_id,
      updated_at = timezone('utc', now())
  where id = p_item_id
    and deleted_at is null
    and exists (
      select 1
      from public.list_members member
      where member.list_id = public.list_items.list_id
        and member.user_id = current_user_id
    )
  returning * into updated_item;

  return updated_item;
end;
$$;

-- B5. Decommission password auth in the DB (defense-in-depth for "Google only").
revoke all on function public.lookup_auth_email(text) from anon, authenticated;
-- register_with_password was redefined with a new 4-arg signature in
-- 202605170045_signup_profile_name.sql, which left the original 3-arg
-- overload from 202605170030_custom_auth_api.sql (granted to anon) in place
-- as a separate, still-callable function. Both signatures must be dropped.
revoke all on function public.register_with_password(text, text, text) from anon, authenticated;
revoke all on function public.register_with_password(text, text, text, text) from anon, authenticated;
revoke all on function public.login_with_password(text, text) from anon, authenticated;
revoke all on function public.sign_out_session(uuid) from anon, authenticated;

drop function if exists public.lookup_auth_email(text);
drop function if exists public.register_with_password(text, text, text);
drop function if exists public.register_with_password(text, text, text, text);
drop function if exists public.login_with_password(text, text);
drop function if exists public.sign_out_session(uuid);
drop function if exists public.current_session_user(uuid);

-- All *_with_session RPCs are now only callable by authenticated, JWT-bound
-- requests; anon (used for the old token-based flow) no longer needs access.
revoke all on function public.get_viewer_by_session() from public, anon;
revoke all on function public.get_dashboard_by_session() from public, anon;
revoke all on function public.ensure_list_access(text) from public, anon;
revoke all on function public.get_list_payload_by_session(text) from public, anon;
revoke all on function public.create_list_with_session(text, text) from public, anon;
revoke all on function public.rename_list_with_session(uuid, text) from public, anon;
revoke all on function public.update_profile_locale_with_session(text) from public, anon;
revoke all on function public.add_list_item_with_session(uuid, uuid, text, numeric, text, uuid) from public, anon;
revoke all on function public.update_list_item_name_with_session(uuid, text, text, uuid) from public, anon;
revoke all on function public.archive_list_item_with_session(uuid, text, uuid) from public, anon;
revoke all on function public.restore_archived_item_with_session(uuid, numeric, text, uuid) from public, anon;
revoke all on function public.delete_list_item_with_session(uuid, text, uuid) from public, anon;
revoke all on function public.bulk_archive_active_items_with_session(uuid, text, uuid) from public, anon;
revoke all on function public.bulk_restore_archived_items_with_session(uuid, text, uuid) from public, anon;
revoke all on function public.create_list_category_with_session(uuid, text, text) from public, anon;
revoke all on function public.update_list_category_with_session(uuid, text, text) from public, anon;
revoke all on function public.delete_list_category_with_session(uuid) from public, anon;
revoke all on function public.update_list_item_category_with_session(uuid, text, text, text, uuid) from public, anon;
revoke all on function public.bulk_update_list_item_categories_with_session(uuid, uuid[], jsonb, text, uuid) from public, anon;
revoke all on function public.reorder_list_categories_with_session(uuid, uuid[]) from public, anon;
revoke all on function public.start_shopping_with_session(uuid) from public, anon;
revoke all on function public.finish_shopping_with_session(uuid, text, uuid) from public, anon;
revoke all on function public.set_list_item_in_cart_with_session(uuid, text, uuid) from public, anon;

grant execute on function public.get_viewer_by_session() to authenticated;
grant execute on function public.get_dashboard_by_session() to authenticated;
grant execute on function public.get_list_payload_by_session(text) to authenticated;
grant execute on function public.create_list_with_session(text, text) to authenticated;
grant execute on function public.rename_list_with_session(uuid, text) to authenticated;
grant execute on function public.update_profile_locale_with_session(text) to authenticated;
grant execute on function public.add_list_item_with_session(uuid, uuid, text, numeric, text, uuid) to authenticated;
grant execute on function public.update_list_item_name_with_session(uuid, text, text, uuid) to authenticated;
grant execute on function public.archive_list_item_with_session(uuid, text, uuid) to authenticated;
grant execute on function public.restore_archived_item_with_session(uuid, numeric, text, uuid) to authenticated;
grant execute on function public.delete_list_item_with_session(uuid, text, uuid) to authenticated;
grant execute on function public.bulk_archive_active_items_with_session(uuid, text, uuid) to authenticated;
grant execute on function public.bulk_restore_archived_items_with_session(uuid, text, uuid) to authenticated;
grant execute on function public.create_list_category_with_session(uuid, text, text) to authenticated;
grant execute on function public.update_list_category_with_session(uuid, text, text) to authenticated;
grant execute on function public.delete_list_category_with_session(uuid) to authenticated;
grant execute on function public.update_list_item_category_with_session(uuid, text, text, text, uuid) to authenticated;
grant execute on function public.bulk_update_list_item_categories_with_session(uuid, uuid[], jsonb, text, uuid) to authenticated;
grant execute on function public.reorder_list_categories_with_session(uuid, uuid[]) to authenticated;
grant execute on function public.start_shopping_with_session(uuid) to authenticated;
grant execute on function public.finish_shopping_with_session(uuid, text, uuid) to authenticated;
grant execute on function public.set_list_item_in_cart_with_session(uuid, text, uuid) to authenticated;
