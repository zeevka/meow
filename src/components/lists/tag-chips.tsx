"use client";

import { Check, Plus } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { TagIcon } from "@/components/lists/tag-icon";
import { copy, type AppLocale } from "@/lib/i18n";
import type { ListTagRecord } from "@/lib/types";
import { cn } from "@/lib/utils";

type TagChipsProps = {
  tagIds: string[];
  locale: AppLocale;
  tags: ListTagRecord[];
  onSetTags: (tagIds: string[]) => Promise<void> | void;
  onOpenSettings?: () => void;
};

const MENU_WIDTH = 224;

/**
 * On a list row a tag is just its icon -- names live in the picker and the
 * filter bar, where there is room for them.
 */
export function TagChips({
  tagIds,
  locale,
  tags,
  onSetTags,
  onOpenSettings,
}: TagChipsProps) {
  const t = copy[locale];
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null);
  const isRtl = locale === "he";

  const selectedIds = tagIds ?? [];
  const assigned = tags.filter((tag) => selectedIds.includes(tag.id));

  useLayoutEffect(() => {
    if (!open) {
      return;
    }

    function updatePosition() {
      const rect = buttonRef.current?.getBoundingClientRect();
      if (!rect) {
        return;
      }

      const margin = 8;
      const left = isRtl
        ? Math.max(margin, rect.right - MENU_WIDTH)
        : Math.min(window.innerWidth - MENU_WIDTH - margin, rect.left);
      setCoords({ top: rect.bottom + margin, left });
    }

    updatePosition();
    window.addEventListener("scroll", updatePosition, true);
    window.addEventListener("resize", updatePosition);
    return () => {
      window.removeEventListener("scroll", updatePosition, true);
      window.removeEventListener("resize", updatePosition);
    };
  }, [open, isRtl]);

  useEffect(() => {
    if (!open) {
      return;
    }

    function handleOutsideClick(event: MouseEvent) {
      const target = event.target as Node;
      if (buttonRef.current?.contains(target) || menuRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    }

    window.addEventListener("mousedown", handleOutsideClick);
    return () => window.removeEventListener("mousedown", handleOutsideClick);
  }, [open]);

  function toggleTag(tagId: string) {
    const next = selectedIds.includes(tagId)
      ? selectedIds.filter((id) => id !== tagId)
      : [...selectedIds, tagId];

    void onSetTags(next);
  }

  return (
    <div className="mt-1.5 flex w-fit max-w-full flex-wrap items-center gap-1">
      {assigned.map((tag) => (
        <span
          key={tag.id}
          title={tag.label}
          aria-label={tag.label}
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-ink/14 bg-ink/6 text-ink/72"
        >
          <TagIcon icon={tag.icon} className="h-3.5 w-3.5" />
        </span>
      ))}

      <button
        ref={buttonRef}
        type="button"
        aria-label={t.pickTags}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation();
          setOpen((current) => !current);
        }}
        className={cn(
          "inline-flex items-center gap-1 rounded-full border border-olive/18 bg-paper text-xs font-medium text-ink/64 transition hover:bg-olive/8",
          assigned.length === 0 ? "px-2.5 py-1" : "h-6 w-6 justify-center",
        )}
      >
        <Plus className="h-3 w-3" />
        {assigned.length === 0 ? t.pickTags : null}
      </button>

      {open && coords && typeof document !== "undefined"
        ? createPortal(
            <div
              ref={menuRef}
              dir={isRtl ? "rtl" : "ltr"}
              style={{
                position: "fixed",
                top: coords.top,
                left: coords.left,
                width: MENU_WIDTH,
                zIndex: 50,
              }}
              className="rounded-2xl border border-olive/14 bg-white p-2 shadow-[0_14px_32px_rgba(54,43,33,0.14)]"
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => event.stopPropagation()}
            >
              <p className="px-2 pb-1 text-xs font-medium text-ink/56">{t.pickTags}</p>
              <div className="max-h-72 space-y-1 overflow-y-auto pr-1">
                {tags.map((tag) => {
                  const checked = selectedIds.includes(tag.id);

                  return (
                    <button
                      key={tag.id}
                      type="button"
                      aria-pressed={checked}
                      className="flex w-full items-center gap-2 rounded-xl px-2 py-2 text-start text-sm text-ink/82 transition hover:bg-olive/8"
                      onClick={() => toggleTag(tag.id)}
                    >
                      <span
                        className={cn(
                          "flex h-4 w-4 shrink-0 items-center justify-center rounded-[6px] border transition",
                          checked
                            ? "border-herb bg-herb text-paper"
                            : "border-olive/28 bg-paper",
                        )}
                      >
                        {checked ? <Check className="h-3 w-3" /> : null}
                      </span>
                      <TagIcon icon={tag.icon} className="h-4 w-4 shrink-0 text-ink/70" />
                      <span className="min-w-0 flex-1 truncate">{tag.label}</span>
                    </button>
                  );
                })}

                {tags.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-olive/20 bg-paper/60 px-2 py-2 text-xs text-ink/62">
                    <button
                      type="button"
                      className="underline decoration-olive/40 underline-offset-2"
                      onClick={() => {
                        setOpen(false);
                        onOpenSettings?.();
                      }}
                    >
                      {t.addTagsInSettings}
                    </button>
                  </div>
                ) : null}
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
