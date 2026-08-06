"use client";

import { X } from "lucide-react";

import { TagIcon } from "@/components/lists/tag-icon";
import { copy, type AppLocale } from "@/lib/i18n";
import type { ListTagRecord } from "@/lib/types";
import { cn } from "@/lib/utils";

type TagFilterBarProps = {
  tags: ListTagRecord[];
  selected: string[];
  locale: AppLocale;
  onChange: (selected: string[]) => void;
};

/**
 * AND filter: an item has to carry every selected tag to stay visible.
 */
export function TagFilterBar({ tags, selected, locale, onChange }: TagFilterBarProps) {
  const t = copy[locale];

  if (tags.length === 0) {
    return null;
  }

  return (
    <div className="flex w-full min-w-0 items-center gap-2">
      <span className="shrink-0 text-xs text-ink/52">{t.filterByTags}</span>

      <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto pb-1">
        {tags.map((tag) => {
          const active = selected.includes(tag.id);

          return (
            <button
              key={tag.id}
              type="button"
              aria-pressed={active}
              onClick={() =>
                onChange(
                  active
                    ? selected.filter((id) => id !== tag.id)
                    : [...selected, tag.id],
                )
              }
              className={cn(
                "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition",
                active
                  ? "border-herb/35 bg-herb/14 text-herb"
                  : "border-olive/18 bg-paper text-ink/64 hover:bg-olive/8",
              )}
            >
              <TagIcon icon={tag.icon} className="h-3.5 w-3.5 shrink-0" />
              {tag.label}
            </button>
          );
        })}
      </div>

      {selected.length > 0 ? (
        <button
          type="button"
          onClick={() => onChange([])}
          className="inline-flex shrink-0 items-center gap-1 rounded-full border border-olive/18 bg-paper px-3 py-1.5 text-xs font-medium text-ink/64 transition hover:bg-olive/8"
        >
          <X className="h-3 w-3" />
          {t.clearTagFilter}
        </button>
      ) : null}
    </div>
  );
}
