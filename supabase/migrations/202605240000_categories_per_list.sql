create temp table _legacy_builtin_category_meta (
  slug text primary key,
  label text not null,
  color text not null,
  sort_index integer not null
) on commit drop;

insert into _legacy_builtin_category_meta (slug, label, color, sort_index)
values
  ('dairy', 'Dairy', '#52744e', 0),
  ('produce', 'Produce', '#526244', 1),
  ('bakery', 'Bakery', '#b95f48', 2),
  ('meat', 'Meat', '#b95f48', 3),
  ('pantry', 'Pantry', '#526244', 4),
  ('drinks', 'Drinks', '#52744e', 5),
  ('frozen', 'Frozen', '#526244', 6),
  ('household', 'Household', '#526244', 7),
  ('personal_care', 'Personal care', '#b95f48', 8),
  ('snacks', 'Snacks', '#52744e', 9),
  ('other', 'Other', '#6b5b4b', 10);

create temp table _builtins_map (
  list_id uuid not null,
  slug text not null,
  label text not null,
  color text not null,
  sort_index integer not null,
  category_id uuid
) on commit drop;

insert into _builtins_map (list_id, slug, label, color, sort_index)
select distinct
  li.list_id,
  meta.slug,
  meta.label,
  meta.color,
  meta.sort_index
from public.list_items li
join _legacy_builtin_category_meta meta
  on meta.slug = li.category
where li.category is not null;

do $$
declare
  legacy_custom_label_outside_other_count integer;
begin
  select count(*)
  into legacy_custom_label_outside_other_count
  from public.list_items li
  where li.custom_category_label is not null
    and trim(li.custom_category_label) <> ''
    and coalesce(li.category, '') <> 'other';

  if legacy_custom_label_outside_other_count > 0 then
    raise notice
      'categories_per_list migration: found % items with custom_category_label outside category=other; preserved built-in category and ignored label',
      legacy_custom_label_outside_other_count;
  end if;
end;
$$;

update _builtins_map map
set category_id = (
  select cat.id
  from public.list_categories cat
  where cat.list_id = map.list_id
    and cat.deleted_at is null
    and lower(trim(cat.label)) = lower(trim(map.label))
  order by cat.sort_index asc, cat.created_at asc
  limit 1
)
where map.category_id is null;

with inserted as (
  insert into public.list_categories (list_id, label, color, sort_index)
  select list_id, label, color, sort_index
  from _builtins_map
  where category_id is null
  returning id, list_id, label, color, sort_index
)
update _builtins_map map
set category_id = inserted.id
from inserted
where map.list_id = inserted.list_id
  and map.label = inserted.label
  and map.color = inserted.color
  and map.sort_index = inserted.sort_index;

update public.list_items li
set category = map.category_id::text,
    updated_at = timezone('utc', now())
from _builtins_map map
where li.list_id = map.list_id
  and li.category = map.slug;

create temp table _custom_label_map (
  list_id uuid not null,
  label_key text not null,
  label text not null,
  category_id uuid,
  primary key (list_id, label_key)
) on commit drop;

insert into _custom_label_map (list_id, label_key, label)
select
  li.list_id,
  lower(trim(li.custom_category_label)) as label_key,
  min(trim(li.custom_category_label)) as label
from public.list_items li
where (
    li.category = (
      select category_id::text
      from _builtins_map
      where _builtins_map.list_id = li.list_id
        and _builtins_map.slug = 'other'
      limit 1
    )
    or exists (
      select 1
      from public.list_categories cat
      where cat.id::text = li.category
        and cat.list_id = li.list_id
        and cat.deleted_at is null
        and lower(trim(cat.label)) = 'other'
    )
  )
  and li.custom_category_label is not null
  and trim(li.custom_category_label) <> ''
group by li.list_id, lower(trim(li.custom_category_label));

update _custom_label_map map
set category_id = (
  select cat.id
  from public.list_categories cat
  where cat.list_id = map.list_id
    and cat.deleted_at is null
    and lower(trim(cat.label)) = map.label_key
  order by cat.sort_index asc, cat.created_at asc
  limit 1
)
where map.category_id is null;

with missing as (
  select map.list_id, map.label_key, map.label
  from _custom_label_map map
  where map.category_id is null
),
base as (
  select
    list_id,
    coalesce(max(sort_index), -1) as max_sort
  from public.list_categories
  where deleted_at is null
  group by list_id
),
queued as (
  select
    missing.list_id,
    missing.label_key,
    missing.label,
    coalesce(base.max_sort, -1)
      + row_number() over (partition by missing.list_id order by missing.label) as sort_index
  from missing
  left join base
    on base.list_id = missing.list_id
),
inserted as (
  insert into public.list_categories (list_id, label, color, sort_index)
  select list_id, label, '#6b5b4b', sort_index
  from queued
  returning id, list_id, label
)
update _custom_label_map map
set category_id = inserted.id
from inserted
where map.list_id = inserted.list_id
  and lower(trim(inserted.label)) = map.label_key
  and map.category_id is null;

update public.list_items li
set category = map.category_id::text,
    updated_at = timezone('utc', now())
from _custom_label_map map
where li.list_id = map.list_id
  and li.custom_category_label is not null
  and lower(trim(li.custom_category_label)) = map.label_key;

update public.list_items li
set category = null,
    updated_at = timezone('utc', now())
where li.category is not null
  and not exists (
    select 1
    from public.list_categories cat
    where cat.id::text = li.category
      and cat.list_id = li.list_id
      and cat.deleted_at is null
  );

alter table public.list_items
  drop constraint if exists list_items_category_check;

alter table public.list_items
  drop column if exists custom_category_label;

alter table public.list_items
  alter column category type uuid
  using (
    case
      when category is null then null
      when category ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        then category::uuid
      else null
    end
  );

alter table public.list_items
  drop constraint if exists list_items_category_fkey;

alter table public.list_items
  add constraint list_items_category_fkey
  foreign key (category)
  references public.list_categories(id)
  on delete set null;

drop function if exists public.update_list_settings_with_session(uuid, uuid, text);

create or replace function public.delete_list_category_with_session(
  p_session_token uuid,
  p_category_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  current_user_id uuid;
  target_list_id uuid;
begin
  current_user_id := public.current_session_user(p_session_token);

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

create or replace function public.update_list_item_category_with_session(
  p_session_token uuid,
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
  current_user_id := public.current_session_user(p_session_token);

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

create or replace function public.bulk_update_list_item_categories_with_session(
  p_session_token uuid,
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
  current_user_id := public.current_session_user(p_session_token);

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

create or replace function public.reorder_list_categories_with_session(
  p_session_token uuid,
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
  current_user_id := public.current_session_user(p_session_token);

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

create or replace function public.get_dashboard_by_session(p_session_token uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  current_user_id uuid;
  payload jsonb;
begin
  current_user_id := public.current_session_user(p_session_token);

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

alter table public.lists
  drop column if exists classifier_model;

grant execute on function public.delete_list_category_with_session(uuid, uuid) to anon, authenticated;
grant execute on function public.update_list_item_category_with_session(uuid, uuid, text, text, text, uuid) to anon, authenticated;
grant execute on function public.bulk_update_list_item_categories_with_session(uuid, uuid, uuid[], jsonb, text, uuid) to anon, authenticated;
grant execute on function public.reorder_list_categories_with_session(uuid, uuid, uuid[]) to anon, authenticated;
grant execute on function public.get_dashboard_by_session(uuid) to anon, authenticated;
