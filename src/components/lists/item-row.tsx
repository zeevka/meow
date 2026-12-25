"use client";

import { Check, CloudOff, PencilLine, Trash2, Undo2 } from "lucide-react";
import { useRef, useState } from "react";

import { AmountStepper } from "@/components/lists/amount-stepper";
import { CategoryChip } from "@/components/lists/category-chip";
import { TagChips } from "@/components/lists/tag-chips";
import { copy, getDirection, type AppLocale } from "@/lib/i18n";
import type { ListCategoryRecord, ListItemRecord, ListTagRecord } from "@/lib/types";
import { cn } from "@/lib/utils";

const SWIPE_AXIS_THRESHOLD = 10;
const SWIPE_MAX = 88;
const SWIPE_DELETE_THRESHOLD = 72;

type DragState = {
  pointerId: number;
  startX: number;
  startY: number;
  axis: "x" | "y" | null;
};

type ItemRowProps = {
  locale: AppLocale;
  item: ListItemRecord;
  customCategories: ListCategoryRecord[];
  tags: ListTagRecord[];
  /**
   * The user just checked this item: it stays where it is for a moment,
   * visibly checked, before moving to its new section. That confirms the
   * tap and keeps the rows under the user's finger from jumping.
   */
  justChecked?: boolean;
  onOpenSettings?: () => void;
  onRename: (itemId: string, name: string) => Promise<void> | void;
  onArchive: (itemId: string) => Promise<void> | void;
  onRestore: (itemId: string) => Promise<void> | void;
  onDelete: (itemId: string) => Promise<void> | void;
  onPickCategory: (itemId: string, category: string | null) => Promise<void> | void;
  onSetTags: (itemId: string, tagIds: string[]) => Promise<void> | void;
  onSetAmount: (itemId: string, amount: number) => Promise<void> | void;
};

export function ItemRow({
  locale,
  item,
  customCategories,
  tags,
  justChecked = false,
  onOpenSettings,
  onRename,
  onArchive,
  onRestore,
  onDelete,
  onPickCategory,
  onSetTags,
  onSetAmount,
}: ItemRowProps) {
  const t = copy[locale];
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(item.name);
  const [translateX, setTranslateX] = useState(0);
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<DragState | null>(null);

  const isArchived = item.status === "archived";
  const isInCart = item.status === "in_cart";
  const isUndoState = isArchived || isInCart;
  const isRtl = getDirection(locale) === "rtl";

  return (
    <div className="relative overflow-hidden rounded-[24px]">
      {translateX < 0 ? (
        <div className="absolute inset-y-0 end-0 flex w-24 items-center justify-center rounded-[24px] bg-tomato text-paper">
          <Trash2 className="h-4 w-4" />
        </div>
      ) : null}

      <div
        className={cn(
          "flex items-center gap-3 rounded-[24px] border border-olive/10 bg-white px-4 py-3",
          !dragging && "transition",
          isArchived && !justChecked && "opacity-80",
          (isInCart || justChecked) && "border-herb/18 bg-herb/5",
        )}
        style={{
          transform: `translateX(${isRtl ? -translateX : translateX}px)`,
          touchAction: "pan-y",
          overscrollBehaviorX: "contain",
        }}
        onPointerDown={(event) => {
          if (event.pointerType !== "touch") {
            return;
          }

          dragRef.current = {
            pointerId: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            axis: null,
          };
        }}
        onPointerMove={(event) => {
          const drag = dragRef.current;
          if (!drag || drag.pointerId !== event.pointerId) {
            return;
          }

          const dx = event.clientX - drag.startX;
          const dy = event.clientY - drag.startY;

          if (drag.axis === null) {
            if (
              Math.abs(dx) < SWIPE_AXIS_THRESHOLD &&
              Math.abs(dy) < SWIPE_AXIS_THRESHOLD
            ) {
              return;
            }

            // Commit to whichever axis moved further: horizontal means the
            // row owns the gesture, vertical means the page scroll does.
            drag.axis = Math.abs(dx) > Math.abs(dy) ? "x" : "y";

            if (drag.axis === "x") {
              event.currentTarget.setPointerCapture(event.pointerId);
              setDragging(true);
            } else {
              dragRef.current = null;
              return;
            }
          }

          if (drag.axis !== "x") {
            return;
          }

          const logicalDelta = isRtl ? -dx : dx;
          const delta = Math.min(0, logicalDelta);
          setTranslateX(Math.max(delta, -SWIPE_MAX));
        }}
        onPointerUp={(event) => {
          const drag = dragRef.current;
          if (drag?.axis === "x" && event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
          }

          const shouldDelete = translateX <= -SWIPE_DELETE_THRESHOLD;
          dragRef.current = null;
          setDragging(false);
          setTranslateX(0);

          if (shouldDelete) {
            void onDelete(item.id);
          }
        }}
        onPointerCancel={(event) => {
          const drag = dragRef.current;
          if (drag?.axis === "x" && event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
          }

          dragRef.current = null;
          setDragging(false);
          setTranslateX(0);
        }}
      >
        <button
          type="button"
          onClick={() => (isUndoState ? onRestore(item.id) : onArchive(item.id))}
          className={cn(
            "flex h-11 w-11 shrink-0 items-center justify-center rounded-full border transition",
            justChecked
              ? "scale-105 border-herb bg-herb text-paper"
              : isArchived
              ? "border-herb/25 bg-herb/10 text-herb"
              : isInCart
              ? "border-herb/20 bg-herb/10 text-herb hover:bg-herb/16"
              : "border-olive/18 bg-paper text-olive hover:bg-herb/12 hover:text-herb",
          )}
        >
          {justChecked ? (
            <Check className="h-5 w-5" strokeWidth={3} />
          ) : isUndoState ? (
            <Undo2 className="h-4 w-4" />
          ) : (
            <Check className="h-4 w-4" />
          )}
        </button>

        <div className="min-w-0 flex-1">
          {editing ? (
            <form
              onSubmit={async (event) => {
                event.preventDefault();
                await onRename(item.id, value);
                setEditing(false);
              }}
            >
              <input
                autoFocus
                value={value}
                onChange={(event) => setValue(event.target.value)}
                className="w-full bg-transparent text-base text-ink outline-none"
              />
            </form>
          ) : (
            <button
              type="button"
              onClick={() => setEditing(true)}
              className="w-full text-start"
            >
              <p
                className={cn(
                  "text-base whitespace-normal text-ink transition [overflow-wrap:anywhere]",
                  isArchived && "text-ink/50 line-through",
                  isInCart && "text-ink/70 line-through",
                )}
              >
                {item.name}
              </p>
              {justChecked ? (
                <p className="mt-1 text-xs font-medium text-herb">
                  {isInCart ? t.markedInCart : t.markedBought}
                </p>
              ) : null}
              {item._sync === "waiting" ? (
                <p className="mt-1 inline-flex items-center gap-1 text-xs text-[#a06a12]">
                  <CloudOff aria-hidden="true" className="h-3 w-3" />
                  {t.pendingSync}
                </p>
              ) : null}
            </button>
          )}
          <div className="flex flex-wrap items-center gap-1.5">
            <CategoryChip
              category={item.category}
              locale={locale}
              customCategories={customCategories}
              onPick={(category) => onPickCategory(item.id, category)}
              onOpenSettings={onOpenSettings}
            />
            <TagChips
              tagIds={item.tag_ids ?? []}
              locale={locale}
              tags={tags}
              onSetTags={(tagIds) => onSetTags(item.id, tagIds)}
              onOpenSettings={onOpenSettings}
            />
          </div>
        </div>

        <AmountStepper
          amount={item.amount ?? 1}
          locale={locale}
          onChange={(amount) => onSetAmount(item.id, amount)}
        />

        <div className="hidden shrink-0 items-center gap-2 sm:flex">
          <button
            type="button"
            className="icon-button"
            onClick={() => setEditing((current) => !current)}
            aria-label={t.renameList}
          >
            <PencilLine className="h-4 w-4" />
          </button>
          <button
            type="button"
            className="icon-button text-tomato hover:bg-tomato/10"
            onClick={() => onDelete(item.id)}
            aria-label={t.delete}
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
