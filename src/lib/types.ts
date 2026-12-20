import type { AppLocale } from "@/lib/i18n";

export type ItemStatus = "active" | "in_cart" | "archived";
export type ListRole = "owner" | "editor";

export type Viewer = {
  id: string;
  email: string | null;
};

export type ProfileRecord = {
  id: string;
  first_name: string | null;
  full_name: string | null;
  avatar_url: string | null;
  locale: AppLocale | null;
  created_at?: string;
};

export type ListRecord = {
  id: string;
  owner_user_id: string;
  title: string;
  share_slug: string;
  is_link_sharing_enabled: boolean;
  shopping_mode_enabled: boolean;
  created_at: string;
  updated_at: string;
};

export type MemberRecord = {
  list_id: string;
  user_id: string;
  role: ListRole;
  joined_at: string;
  added_via_link: boolean;
  profile: ProfileRecord | null;
};

export type ListItemRecord = {
  id: string;
  list_id: string;
  name: string;
  normalized_name: string;
  category: string | null;
  category_source: "ai" | "manual" | null;
  tag_ids: string[];
  amount: number;
  status: ItemStatus;
  sort_index: number;
  created_by: string;
  updated_by: string | null;
  archived_at: string | null;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
  last_mutation_id: string | null;
  last_mutation_device_id: string | null;
  /**
   * Client-only: set on the rendered copy when this device has a change to
   * the item that the server has not acknowledged yet. "waiting" means the
   * last attempt failed (offline, bad signal) and it will be retried.
   */
  _sync?: "saving" | "waiting";
};

export type DashboardListRecord = ListRecord & {
  role: ListRole;
  member_count: number;
};

export type DashboardPayload = {
  profile: ProfileRecord | null;
  viewer: Viewer;
  lists: DashboardListRecord[];
};

export type ListCategoryRecord = {
  id: string;
  list_id: string;
  label: string;
  color: string;
  sort_index: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
};

export type ListTagRecord = {
  id: string;
  list_id: string;
  label: string;
  /** A key from TAG_ICON_KEYS in src/lib/tag-icons.ts. */
  icon: string;
  sort_index: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
};

export type ListPayload = {
  profile: ProfileRecord | null;
  viewer: Viewer;
  list: ListRecord;
  members: MemberRecord[];
  items: ListItemRecord[];
  categories: ListCategoryRecord[];
  tags: ListTagRecord[];
  /**
   * Server clock, taken just before the database read. Lets the client tell
   * which of two snapshots (server-rendered vs cached) is newer.
   */
  fetched_at?: string;
  /**
   * Client clock when this device started the request that produced the
   * snapshot. Any change this device got acknowledged before that moment is
   * already contained in it. Absent on server-rendered data.
   */
  _requestedAt?: number;
};

export type OfflineMutation =
  | {
      id: string;
      shareSlug: string;
      kind: "add";
      listId: string;
      itemId: string;
      name: string;
      sortIndex: number;
      deviceId: string;
      mutationId: string;
      createdAt: string;
    }
  | {
      id: string;
      shareSlug: string;
      kind: "updateName";
      itemId: string;
      name: string;
      deviceId: string;
      mutationId: string;
      createdAt: string;
    }
  | {
      id: string;
      shareSlug: string;
      kind: "setCategory";
      itemId: string;
      category: string | null;
      deviceId: string;
      mutationId: string;
      createdAt: string;
    }
  | {
      id: string;
      shareSlug: string;
      kind: "setTags";
      itemId: string;
      tagIds: string[];
      deviceId: string;
      mutationId: string;
      createdAt: string;
    }
  | {
      id: string;
      shareSlug: string;
      kind: "setAmount";
      itemId: string;
      amount: number;
      sortIndex: number;
      deviceId: string;
      mutationId: string;
      createdAt: string;
    }
  | {
      id: string;
      shareSlug: string;
      kind: "startShopping";
      listId: string;
      createdAt: string;
    }
  | {
      id: string;
      shareSlug: string;
      kind: "finishShopping";
      listId: string;
      deviceId: string;
      mutationId: string;
      createdAt: string;
    }
  | {
      id: string;
      shareSlug: string;
      kind: "markInCart";
      itemId: string;
      deviceId: string;
      mutationId: string;
      createdAt: string;
    }
  | {
      id: string;
      shareSlug: string;
      kind: "archive" | "delete";
      itemId: string;
      deviceId: string;
      mutationId: string;
      createdAt: string;
    }
  | {
      id: string;
      shareSlug: string;
      kind: "restore";
      itemId: string;
      sortIndex: number;
      deviceId: string;
      mutationId: string;
      createdAt: string;
    }
  | {
      id: string;
      shareSlug: string;
      kind: "archiveAll" | "restoreAll";
      listId: string;
      deviceId: string;
      mutationId: string;
      createdAt: string;
    }
  | {
      id: string;
      shareSlug: string;
      kind: "renameList";
      listId: string;
      title: string;
      createdAt: string;
    }
  | {
      id: string;
      shareSlug: string;
      kind: "clearAiCategories";
      createdAt: string;
    };

/** Every mutation that goes through the per-list outbox. */
export type ListMutation = OfflineMutation;

/** A mutation as the caller describes it; the outbox fills in id/createdAt. */
export type ListMutationInput = ListMutation extends infer M
  ? M extends ListMutation
    ? Omit<M, "id" | "createdAt" | "shareSlug">
    : never
  : never;
