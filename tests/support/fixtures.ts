import type { ListItemRecord, ListMutation, ListMutationInput, ListPayload } from "@/lib/types";

export const LIST_ID = "33333333-3333-4333-8333-333333333333";
export const SLUG = "groceries";
export const VIEWER_ID = "11111111-1111-4111-8111-111111111111";

const T0 = Date.parse("2026-12-01T10:00:00.000Z");

/** An ISO timestamp `seconds` after a fixed origin. */
export function at(seconds: number) {
  return new Date(T0 + seconds * 1000).toISOString();
}

export function item(id: string, name: string, overrides: Partial<ListItemRecord> = {}): ListItemRecord {
  return {
    id,
    list_id: LIST_ID,
    name,
    normalized_name: name.toLowerCase(),
    category: null,
    category_source: null,
    tag_ids: [],
    amount: 1,
    status: "active",
    sort_index: 1,
    created_by: VIEWER_ID,
    updated_by: VIEWER_ID,
    archived_at: null,
    deleted_at: null,
    created_at: at(0),
    updated_at: at(0),
    last_mutation_id: null,
    last_mutation_device_id: null,
    ...overrides,
  };
}

export function payload(items: ListItemRecord[], overrides: Partial<ListPayload> = {}): ListPayload {
  return {
    profile: null,
    viewer: { id: VIEWER_ID, email: null },
    list: {
      id: LIST_ID,
      owner_user_id: VIEWER_ID,
      title: "Groceries",
      share_slug: SLUG,
      is_link_sharing_enabled: true,
      shopping_mode_enabled: false,
      created_at: at(0),
      updated_at: at(0),
    },
    members: [],
    items,
    categories: [],
    tags: [],
    ...overrides,
  };
}

let counter = 0;

/** A complete mutation, as the outbox stores it. */
export function mutation(input: ListMutationInput, createdAt = at(60 + counter)): ListMutation {
  counter += 1;
  return {
    ...input,
    id: `mutation-${counter}`,
    shareSlug: SLUG,
    createdAt,
  } as ListMutation;
}

/** Shorthand for the item-level fields every item mutation carries. */
export function meta() {
  counter += 1;
  return { deviceId: "device-a", mutationId: `client-${counter}` };
}

/** Status of each item, by name: a compact way to assert what the user sees. */
export function statuses(data: ListPayload) {
  return Object.fromEntries(data.items.map((entry) => [entry.name, entry.status]));
}
