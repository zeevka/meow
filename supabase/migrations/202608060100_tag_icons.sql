-- Tags are identified by an icon rather than a color, so a list row can show
-- the icon alone with no label. Replaces list_tags.color with list_tags.icon.
--
-- The icon is a short key from TAG_ICON_KEYS in src/lib/tag-icons.ts. The set
-- is validated in the route handler; the column only guards the shape, so
-- adding an icon later never needs a migration.
--
-- Written to be re-runnable and to land correctly whether or not the previous
-- migration was applied in its color form.

alter table public.list_tags
  add column if not exists icon text not null default 'star';

alter table public.list_tags
  drop constraint if exists list_tags_color_check;

alter table public.list_tags
  drop column if exists color;

alter table public.list_tags
  drop constraint if exists list_tags_icon_check;

alter table public.list_tags
  add constraint list_tags_icon_check
  check (icon ~ '^[a-z][a-z0-9_-]{0,31}$');

-- Postgres refuses to rename an input parameter via create or replace, so the
-- p_color -> p_icon versions have to be dropped first.
drop function if exists public.create_list_tag_with_session(uuid, text, text);
drop function if exists public.update_list_tag_with_session(uuid, text, text);

create or replace function public.create_list_tag_with_session(
  p_list_id uuid,
  p_label text,
  p_icon text default null
)
returns public.list_tags
language plpgsql
security definer
set search_path = public
as $$
declare
  current_user_id uuid;
  normalized_label text;
  normalized_icon text;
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

  normalized_icon := lower(nullif(trim(coalesce(p_icon, '')), ''));
  if normalized_icon is null then
    normalized_icon := 'star';
  end if;

  if normalized_icon !~ '^[a-z][a-z0-9_-]{0,31}$' then
    raise exception 'Invalid icon';
  end if;

  select coalesce(max(sort_index), -1) + 1 into next_sort
  from public.list_tags
  where list_id = p_list_id
    and deleted_at is null;

  insert into public.list_tags (list_id, label, icon, sort_index)
  values (p_list_id, normalized_label, normalized_icon, next_sort)
  returning * into created_row;

  return created_row;
end;
$$;

create or replace function public.update_list_tag_with_session(
  p_tag_id uuid,
  p_label text default null,
  p_icon text default null
)
returns public.list_tags
language plpgsql
security definer
set search_path = public
as $$
declare
  current_user_id uuid;
  normalized_label text;
  normalized_icon text;
  updated_row public.list_tags;
begin
  current_user_id := auth.uid();

  if current_user_id is null then
    raise exception 'Unauthorized';
  end if;

  normalized_label := nullif(trim(coalesce(p_label, '')), '');
  normalized_icon := lower(nullif(trim(coalesce(p_icon, '')), ''));

  if normalized_label is null and normalized_icon is null then
    raise exception 'Nothing to update';
  end if;

  if normalized_label is not null and char_length(normalized_label) > 32 then
    raise exception 'Label too long';
  end if;

  if normalized_icon is not null and normalized_icon !~ '^[a-z][a-z0-9_-]{0,31}$' then
    raise exception 'Invalid icon';
  end if;

  update public.list_tags tag
  set label = coalesce(normalized_label, tag.label),
      icon = coalesce(normalized_icon, tag.icon),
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

grant execute on function public.create_list_tag_with_session(uuid, text, text) to authenticated;
grant execute on function public.update_list_tag_with_session(uuid, text, text) to authenticated;
