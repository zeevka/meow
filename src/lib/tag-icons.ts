/**
 * The tag icon vocabulary. Kept free of React imports so route handlers can
 * validate against TAG_ICON_KEYS without pulling in lucide.
 *
 * The rendering half lives in components/lists/tag-icon.tsx.
 */
export const TAG_ICON_KEYS = [
  "zap",
  "alert",
  "clock",
  "star",
  "heart",
  "flame",
  "snowflake",
  "leaf",
  "sprout",
  "wheat",
  "milk",
  "beef",
  "fish",
  "egg",
  "apple",
  "cookie",
  "baby",
  "dog",
  "house",
  "pill",
  "gift",
  "party",
  "shield",
  "dollar",
] as const;

export type TagIconKey = (typeof TAG_ICON_KEYS)[number];

export const DEFAULT_TAG_ICON: TagIconKey = "star";

export function normalizeTagIcon(icon: string | null | undefined): TagIconKey {
  return TAG_ICON_KEYS.includes(icon as TagIconKey)
    ? (icon as TagIconKey)
    : DEFAULT_TAG_ICON;
}
