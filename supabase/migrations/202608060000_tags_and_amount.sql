-- Tags (multi-value, per-list) + per-item amount.
--
-- Tags mirror list_categories: per-list vocabulary, hex color, sort_index,
-- soft delete. Unlike categories they are many-per-item, hence the join table.
--
-- Amount couples to status: 0 means "bought" and archives the item.

create table if not exists public.list_tags (
  id uuid primary key default gen_random_uuid(),
  list_id uuid not null references public.lists(id) on delete cascade,
  label text not null check (char_length(label) between 1 and 32),
  color text not null default '#6b5b4b',
  sort_index integer not null default 0,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  deleted_at timestamptz
);

alter table public.list_tags
  drop constraint if exists list_tags_color_check;

alter table public.list_tags
  add constraint list_tags_color_check
  check (color ~ '^#[0-9a-f]{6}$');

create index if not exists list_tags_list_idx
  on public.list_tags (list_id)
  where deleted_at is null;

create table if not exists public.list_item_tags (
  item_id uuid not null references public.list_items(id) on delete cascade,
  tag_id uuid not null references public.list_tags(id) on delete cascade,
  created_at timestamptz not null default timezone('utc', now()),
  primary key (item_id, tag_id)
);

create index if not exists list_item_tags_tag_idx
  on public.list_item_tags (tag_id);

alter table public.list_items
  add column if not exists amount integer not null default 1;

alter table public.list_items
  drop constraint if exists list_items_amount_check;

alter table public.list_items
  add constraint list_items_amount_check
  check (amount >= 0);

-- ---------------------------------------------------------------------------
-- Row level security
--
-- Supabase grants the `authenticated` role table-level DML on public tables by
-- default, so RLS is the only thing standing between a signed-in stranger and
-- these rows. (Note: public.list_categories predates this and still has RLS
-- disabled -- worth patching separately.)
-- ---------------------------------------------------------------------------

alter table public.list_tags enable row level security;
alter table public.list_item_tags enable row level security;

drop policy if exists "list_tags_member_select" on public.list_tags;
create policy "list_tags_member_select"
on public.list_tags
for select
to authenticated
using (
  public.is_list_member(list_id)
);

drop policy if exists "list_tags_member_insert" on public.list_tags;
create policy "list_tags_member_insert"
on public.list_tags
for insert
to authenticated
with check (
  public.is_list_member(list_id)
);

drop policy if exists "list_tags_member_update" on public.list_tags;
create policy "list_tags_member_update"
on public.list_tags
for update
to authenticated
using (
  public.is_list_member(list_id)
)
with check (
  public.is_list_member(list_id)
);

drop policy if exists "list_item_tags_member_select" on public.list_item_tags;
create policy "list_item_tags_member_select"
on public.list_item_tags
for select
to authenticated
using (
  exists (
    select 1
    from public.list_items item
    where item.id = list_item_tags.item_id
      and public.is_list_member(item.list_id)
  )
);

drop policy if exists "list_item_tags_member_insert" on public.list_item_tags;
create policy "list_item_tags_member_insert"
on public.list_item_tags
for insert
to authenticated
with check (
  exists (
    select 1
    from public.list_items item
    where item.id = list_item_tags.item_id
      and public.is_list_member(item.list_id)
  )
);

drop policy if exists "list_item_tags_member_delete" on public.list_item_tags;
create policy "list_item_tags_member_delete"
on public.list_item_tags
for delete
to authenticated
using (
  exists (
    select 1
    from public.list_items item
    where item.id = list_item_tags.item_id
      and public.is_list_member(item.list_id)
  )
);

-- ---------------------------------------------------------------------------
-- Tag vocabulary CRUD
-- ---------------------------------------------------------------------------

create or replace function public.create_list_tag_with_session(
  p_list_id uuid,
  p_label text,
  p_color text default null
)
returns public.list_tags
language plpgsql
security definer
set search_path = public
as $$
declare
  current_user_id uuid;
  normalized_label text;
  normalized_color text;
  next_sort integer;
  created_row public.list_tags;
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
  from public.list_tags
  where list_id = p_list_id
    and deleted_at is null;

  insert into public.list_tags (list_id, label, color, sort_index)
  values (p_list_id, normalized_label, normalized_color, next_sort)
  returning * into created_row;

  return created_row;
end;
$$;

create or replace function public.update_list_tag_with_session(
  p_tag_id uuid,
  p_label text default null,
  p_color text default null
)
returns public.list_tags
language plpgsql
security definer
set search_path = public
as $$
declare
  current_user_id uuid;
  normalized_label text;
  normalized_color text;
  updated_row public.list_tags;
begin
  current_user_id := auth.uid();

  if current_user_id is null then
    raise exception 'Unauthorized';
  end if;

  normalized_label := nullif(trim(coalesce(p_label, '')), '');
  normalized_color := lower(nullif(trim(coalesce(p_color, '')), ''));

  if normalized_label is null and normalized_color is null then
    raise exception 'Nothing to update';
  end if;

  if normalized_label is not null and char_length(normalized_label) > 32 then
    raise exception 'Label too long';
  end if;

  if normalized_color is not null and normalized_color !~ '^#[0-9a-f]{6}$' then
    raise exception 'Invalid color';
  end if;

  update public.list_tags tag
  set label = coalesce(normalized_label, tag.label),
      color = coalesce(normalized_color, tag.color),
      updated_at = timezone('utc', now())
  where tag.id = p_tag_id
    and tag.deleted_at is null
    and exists (
      select 1
      from public.list_members member
      where member.list_id = tag.list_id
        and member.user_id = current_user_id
    )
  returning * into updated_row;

  if updated_row.id is null then
    raise exception 'Tag not found';
  end if;

  return updated_row;
end;
$$;

create or replace function public.delete_list_tag_with_session(p_tag_id uuid)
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
  from public.list_tags
  where id = p_tag_id
    and deleted_at is null;

  if target_list_id is null then
    raise exception 'Tag not found';
  end if;

  if not exists (
    select 1
    from public.list_members
    where list_id = target_list_id
      and user_id = current_user_id
  ) then
    raise exception 'Not allowed';
  end if;

  delete from public.list_item_tags
  where tag_id = p_tag_id;

  update public.list_tags
  set deleted_at = timezone('utc', now()),
      updated_at = timezone('utc', now())
  where id = p_tag_id;

  return p_tag_id;
end;
$$;

create or replace function public.reorder_list_tags_with_session(
  p_list_id uuid,
  p_tag_ids uuid[]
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

  if p_tag_ids is null then
    raise exception 'Invalid tag order';
  end if;

  if exists (
    select 1
    from unnest(p_tag_ids) as ids(id)
    group by ids.id
    having count(*) > 1
  ) then
    raise exception 'Invalid tag order';
  end if;

  provided_count := cardinality(p_tag_ids);
  select count(*)
  into matched_count
  from unnest(p_tag_ids) as ids(id)
  join public.list_tags tag
    on tag.id = ids.id
   and tag.list_id = p_list_id
   and tag.deleted_at is null;

  if matched_count < provided_count then
    raise notice
      'reorder_list_tags_with_session: ignored % stale tag ids for list %',
      provided_count - matched_count,
      p_list_id;
  end if;

  with requested as (
    select
      tag.id,
      min(ranked.ordinality)::integer as ordinality
    from unnest(p_tag_ids) with ordinality as ranked(id, ordinality)
    join public.list_tags tag
      on tag.id = ranked.id
     and tag.list_id = p_list_id
     and tag.deleted_at is null
    group by tag.id
  ),
  requested_meta as (
    select coalesce(max(ordinality), 0) as max_ordinality
    from requested
  ),
  missing as (
    select
      tag.id,
      requested_meta.max_ordinality
        + row_number() over (order by tag.sort_index asc, tag.created_at asc)::integer as ordinality
    from public.list_tags tag
    cross join requested_meta
    where tag.list_id = p_list_id
      and tag.deleted_at is null
      and not exists (
        select 1
        from requested req
        where req.id = tag.id
      )
  ),
  final_order as (
    select id, ordinality from requested
    union all
    select id, ordinality from missing
  )
  update public.list_tags tag
  set sort_index = final_order.ordinality - 1,
      updated_at = timezone('utc', now())
  from final_order
  where tag.id = final_order.id
    and tag.list_id = p_list_id
    and tag.deleted_at is null;

  update public.lists
  set updated_at = timezone('utc', now())
  where id = p_list_id;

  return jsonb_build_object('ok', true);
end;
$$;

-- ---------------------------------------------------------------------------
-- Item mutations
-- ---------------------------------------------------------------------------

-- Replaces the item's whole tag set so an offline replay is idempotent.
create or replace function public.set_list_item_tags_with_session(
  p_item_id uuid,
  p_tag_ids uuid[],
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
  target_list_id uuid;
  requested_ids uuid[];
  valid_count integer;
  updated_item public.list_items;
begin
  current_user_id := auth.uid();

  if current_user_id is null then
    raise exception 'Unauthorized';
  end if;

  select list_id into target_list_id
  from public.list_items
  where id = p_item_id
    and deleted_at is null;

  if target_list_id is null then
    raise exception 'Item not found';
  end if;

  if not exists (
    select 1
    from public.list_members
    where list_id = target_list_id
      and user_id = current_user_id
  ) then
    raise exception 'Not allowed';
  end if;

  select coalesce(array_agg(distinct ids.id), '{}'::uuid[])
  into requested_ids
  from unnest(coalesce(p_tag_ids, '{}'::uuid[])) as ids(id);

  select count(*)
  into valid_count
  from public.list_tags tag
  where tag.id = any(requested_ids)
    and tag.list_id = target_list_id
    and tag.deleted_at is null;

  if valid_count <> cardinality(requested_ids) then
    raise exception 'Invalid tag';
  end if;

  delete from public.list_item_tags
  where item_id = p_item_id
    and not (tag_id = any(requested_ids));

  insert into public.list_item_tags (item_id, tag_id)
  select p_item_id, ids.id
  from unnest(requested_ids) as ids(id)
  on conflict (item_id, tag_id) do nothing;

  update public.list_items
  set updated_by = current_user_id,
      last_mutation_id = p_mutation_id,
      last_mutation_device_id = p_device_id,
      updated_at = timezone('utc', now())
  where id = p_item_id
    and deleted_at is null
  returning * into updated_item;

  return updated_item;
end;
$$;

-- Owns the amount <-> status coupling so the two can never drift apart:
--   0        -> archived ("bought")
--   >= 1 on an archived item -> back to active at p_sort_index
create or replace function public.set_list_item_amount_with_session(
  p_item_id uuid,
  p_amount integer,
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
  target_item public.list_items;
  updated_item public.list_items;
begin
  current_user_id := auth.uid();

  if current_user_id is null then
    raise exception 'Unauthorized';
  end if;

  if p_amount is null or p_amount < 0 then
    raise exception 'Invalid amount';
  end if;

  select * into target_item
  from public.list_items
  where id = p_item_id
    and deleted_at is null;

  if target_item.id is null then
    raise exception 'Item not found';
  end if;

  if not exists (
    select 1
    from public.list_members
    where list_id = target_item.list_id
      and user_id = current_user_id
  ) then
    raise exception 'Not allowed';
  end if;

  update public.list_items
  set amount = p_amount,
      status = case
        when p_amount = 0 then 'archived'
        when target_item.status = 'archived' then 'active'
        else target_item.status
      end,
      archived_at = case
        when p_amount = 0 then timezone('utc', now())
        when target_item.status = 'archived' then null
        else archived_at
      end,
      sort_index = case
        when p_amount > 0 and target_item.status = 'archived'
          then coalesce(p_sort_index, sort_index)
        else sort_index
      end,
      updated_by = current_user_id,
      last_mutation_id = p_mutation_id,
      last_mutation_device_id = p_device_id,
      updated_at = timezone('utc', now())
  where id = p_item_id
    and deleted_at is null
  returning * into updated_item;

  return updated_item;
end;
$$;

-- Restoring an item archived by "amount -> 0" has to lift it back off zero,
-- otherwise it would be active with amount 0 and the invariant breaks.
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
      amount = greatest(amount, 1),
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
        amount = greatest(li.amount, 1),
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

-- ---------------------------------------------------------------------------
-- Payload: the client reads one object, so tags ride along with it.
-- ---------------------------------------------------------------------------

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
        select to_jsonb(item_row) || jsonb_build_object(
          'tag_ids', coalesce((
            select jsonb_agg(item_tag.tag_id order by tag.sort_index asc, tag.created_at asc)
            from public.list_item_tags item_tag
            join public.list_tags tag
              on tag.id = item_tag.tag_id
             and tag.deleted_at is null
            where item_tag.item_id = item_row.id
          ), '[]'::jsonb)
        ) as item_entry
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
    ), '[]'::jsonb),
    'tags', coalesce((
      select jsonb_agg(to_jsonb(tag) order by tag.sort_index asc, tag.created_at asc)
      from public.list_tags tag
      where tag.list_id = target_list.id
        and tag.deleted_at is null
    ), '[]'::jsonb)
  )
  into payload
  from public.profiles viewer
  where viewer.id = current_user_id;

  return payload;
end;
$$;

grant execute on function public.create_list_tag_with_session(uuid, text, text) to authenticated;
grant execute on function public.update_list_tag_with_session(uuid, text, text) to authenticated;
grant execute on function public.delete_list_tag_with_session(uuid) to authenticated;
grant execute on function public.reorder_list_tags_with_session(uuid, uuid[]) to authenticated;
grant execute on function public.set_list_item_tags_with_session(uuid, uuid[], text, uuid) to authenticated;
grant execute on function public.set_list_item_amount_with_session(uuid, integer, numeric, text, uuid) to authenticated;
grant execute on function public.get_list_payload_by_session(text) to authenticated;
grant execute on function public.restore_archived_item_with_session(uuid, numeric, text, uuid) to authenticated;
grant execute on function public.bulk_restore_archived_items_with_session(uuid, text, uuid) to authenticated;
