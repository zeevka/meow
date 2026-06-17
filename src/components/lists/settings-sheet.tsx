"use client";

import {
  closestCenter,
  DndContext,
  MouseSensor,
  TouchSensor,
  type DragEndEvent,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  ArchiveRestore,
  Check,
  CheckCheck,
  Eraser,
  GripVertical,
  LoaderCircle,
  Pencil,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { AiCategorizeDialog } from "@/components/lists/ai-categorize-dialog";
import {
  CUSTOM_CATEGORY_CHIP_CLASS,
  DEFAULT_CUSTOM_CATEGORY_COLOR,
  customCategoryColorStyles,
} from "@/lib/categories";
import { copy, type AppLocale } from "@/lib/i18n";
import type { ListCategoryRecord } from "@/lib/types";
import { cn } from "@/lib/utils";

type SettingsSheetProps = {
  locale: AppLocale;
  online: boolean;
  hasItems: boolean;
  activeCount: number;
  archivedCount: number;
  aiCategorizedCount: number;
  busyBulk: "archive" | "restore" | "clear" | null;
  customCategories: ListCategoryRecord[];
  busyCategoryId: string | null;
  busyCreateCategory: boolean;
  onClose: () => void;
  onClassify: (params: {
    allowNewCategories: boolean;
    scope: "all" | "uncategorized";
  }) => Promise<void>;
  onMarkAllBought: () => void;
  onMarkAllNotBought: () => void;
  onClearCategories: () => void;
  onCreateCategory: (label: string, color: string) => Promise<void> | void;
  onRenameCategory: (id: string, updates: { label?: string; color?: string }) => Promise<void> | void;
  onDeleteCategory: (id: string) => Promise<void> | void;
  onReorderCategories: (categoryIds: string[]) => Promise<void>;
};

type ColorSwatchInputProps = {
  value: string;
  label: string;
  disabled?: boolean;
  onChange: (next: string) => void;
  onBlur?: (finalValue: string) => void;
};

type SortableCategoryRowProps = {
  category: ListCategoryRecord;
  t: Record<keyof (typeof copy)["en"], string>;
  editingId: string | null;
  editDraft: string;
  busyCategoryId: string | null;
  colorDraft: string;
  onChangeEditDraft: (next: string) => void;
  onStartEditing: (category: ListCategoryRecord) => void;
  onCancelEditing: () => void;
  onSubmitRename: (categoryId: string) => Promise<void>;
  onChangeColorDraft: (categoryId: string, color: string) => void;
  onCommitColor: (category: ListCategoryRecord, color: string) => void;
  onDeleteCategory: (categoryId: string) => void;
};

function ColorSwatchInput({
  value,
  label,
  disabled = false,
  onChange,
  onBlur,
}: ColorSwatchInputProps) {
  return (
    <label
      className={cn(
        "relative h-7 w-7 shrink-0 overflow-hidden rounded-full border border-olive/24",
        disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer",
      )}
      aria-label={label}
      title={label}
    >
      <span
        className="pointer-events-none absolute inset-[2px] rounded-full"
        style={{ backgroundColor: value }}
      />
      <input
        type="color"
        value={value}
        disabled={disabled}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        onChange={(event) => onChange(event.target.value)}
        onBlur={(event) => onBlur?.(event.currentTarget.value)}
      />
    </label>
  );
}

function SortableCategoryRow({
  category,
  t,
  editingId,
  editDraft,
  busyCategoryId,
  colorDraft,
  onChangeEditDraft,
  onStartEditing,
  onCancelEditing,
  onSubmitRename,
  onChangeColorDraft,
  onCommitColor,
  onDeleteCategory,
}: SortableCategoryRowProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: category.id });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  const isEditing = editingId === category.id;
  const isBusy = busyCategoryId === category.id;

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={cn(
        "flex items-center gap-2 rounded-[18px] border border-olive/14 bg-white/70 px-3 py-2",
        isDragging && "opacity-75",
      )}
    >
      <button
        type="button"
        className="icon-button h-8 w-8"
        aria-label={t.dragToReorder}
        {...attributes}
        {...listeners}
      >
        <GripVertical className="h-4 w-4 text-ink/52" />
      </button>

      <span
        className={cn(
          "h-2.5 w-2.5 shrink-0 rounded-full",
          CUSTOM_CATEGORY_CHIP_CLASS,
        )}
        style={customCategoryColorStyles(colorDraft).dotStyle}
      />

      {isEditing ? (
        <input
          autoFocus
          type="text"
          value={editDraft}
          maxLength={32}
          onChange={(event) => onChangeEditDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              void onSubmitRename(category.id);
            } else if (event.key === "Escape") {
              onCancelEditing();
            }
          }}
          className="min-w-0 flex-1 rounded-md border border-olive/20 bg-paper px-2 py-1 text-sm text-ink focus:border-herb focus:outline-none"
        />
      ) : (
        <span className="min-w-0 flex-1 truncate text-sm text-ink">{category.label}</span>
      )}

      {isBusy ? (
        <LoaderCircle className="h-4 w-4 animate-spin text-ink/52" />
      ) : isEditing ? (
        <>
          <button
            type="button"
            className="icon-button"
            aria-label={t.categorySave}
            onClick={() => void onSubmitRename(category.id)}
          >
            <Check className="h-4 w-4" />
          </button>
          <button
            type="button"
            className="icon-button"
            aria-label={t.categoryCancel}
            onClick={onCancelEditing}
          >
            <X className="h-4 w-4" />
          </button>
        </>
      ) : (
        <>
          <ColorSwatchInput
            value={colorDraft}
            label={t.categoryColor}
            onChange={(next) => onChangeColorDraft(category.id, next)}
            onBlur={(next) => onCommitColor(category, next)}
          />
          <button
            type="button"
            className="icon-button"
            aria-label={t.categoryRename}
            disabled={busyCategoryId !== null}
            onClick={() => onStartEditing(category)}
          >
            <Pencil className="h-4 w-4" />
          </button>
          <button
            type="button"
            className="icon-button"
            aria-label={t.categoryDelete}
            disabled={busyCategoryId !== null}
            onClick={() => onDeleteCategory(category.id)}
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </>
      )}
    </div>
  );
}

export function SettingsSheet({
  locale,
  online,
  hasItems,
  activeCount,
  archivedCount,
  aiCategorizedCount,
  busyBulk,
  customCategories,
  busyCategoryId,
  busyCreateCategory,
  onClose,
  onClassify,
  onMarkAllBought,
  onMarkAllNotBought,
  onClearCategories,
  onCreateCategory,
  onRenameCategory,
  onDeleteCategory,
  onReorderCategories,
}: SettingsSheetProps) {
  const t = copy[locale];
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 8 } }),
  );

  const [showAiDialog, setShowAiDialog] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [adding, setAdding] = useState(false);
  const [addDraft, setAddDraft] = useState("");
  const [addColor, setAddColor] = useState(DEFAULT_CUSTOM_CATEGORY_COLOR);
  const [colorDrafts, setColorDrafts] = useState<Record<string, string>>({});
  const [optimisticOrderIds, setOptimisticOrderIds] = useState<string[] | null>(null);
  const [reorderError, setReorderError] = useState<string | null>(null);

  const baseCategories = useMemo(
    () => [...customCategories].sort((left, right) => left.sort_index - right.sort_index),
    [customCategories],
  );

  const orderedCategories = useMemo(() => {
    if (!optimisticOrderIds) {
      return baseCategories;
    }

    const byId = new Map(baseCategories.map((category) => [category.id, category]));
    const ordered = optimisticOrderIds
      .map((id) => byId.get(id))
      .filter((category): category is ListCategoryRecord => Boolean(category));

    const missing = baseCategories.filter(
      (category) => !optimisticOrderIds.includes(category.id),
    );

    return [...ordered, ...missing];
  }, [baseCategories, optimisticOrderIds]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape" && !showAiDialog) {
        onClose();
      }
    }

    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, showAiDialog]);

  async function submitNew() {
    const value = addDraft.trim();
    if (!value) return;
    await onCreateCategory(value, addColor);
    setAdding(false);
    setAddDraft("");
    setAddColor(DEFAULT_CUSTOM_CATEGORY_COLOR);
  }

  async function submitRename(id: string) {
    const value = editDraft.trim();
    if (!value) return;
    await onRenameCategory(id, { label: value });
    setEditingId(null);
    setEditDraft("");
  }

  async function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) {
      return;
    }

    setReorderError(null);
    const oldIndex = orderedCategories.findIndex((cat) => cat.id === active.id);
    const newIndex = orderedCategories.findIndex((cat) => cat.id === over.id);

    if (oldIndex === -1 || newIndex === -1) {
      return;
    }

    const previousIds = optimisticOrderIds;
    const next = arrayMove(orderedCategories, oldIndex, newIndex);
    const nextIds = next.map((category) => category.id);
    setOptimisticOrderIds(nextIds);

    try {
      await onReorderCategories(nextIds);
    } catch (error) {
      setOptimisticOrderIds(previousIds);
      setReorderError(error instanceof Error ? error.message : t.categoryError);
    }
  }

  return (
    <>
      <div className="fixed inset-0 z-30 flex items-end justify-center sm:items-center">
        <button
          type="button"
          aria-label={t.settingsDone}
          onClick={onClose}
          className="absolute inset-0 bg-ink/40 backdrop-blur-sm"
        />

        <div className="relative z-10 flex max-h-[min(92vh,760px)] w-full max-w-lg flex-col rounded-t-[32px] border border-olive/16 bg-paper p-5 shadow-[0_24px_60px_rgba(54,43,33,0.24)] sm:m-4 sm:rounded-[32px] sm:p-6">
          <div className="flex items-center justify-between gap-3">
            <h2 className="display-title text-2xl">{t.settingsTitle}</h2>
            <button
              type="button"
              className="icon-button"
              onClick={onClose}
              aria-label={t.settingsDone}
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-5 min-h-0 flex-1 overflow-y-auto pr-1">
            <section>
            <button
              type="button"
              className={cn(
                "btn-secondary w-full justify-center min-h-12",
                (!online || !hasItems) && "opacity-60",
              )}
              disabled={!online || !hasItems}
              onClick={() => setShowAiDialog(true)}
            >
              {t.aiCategorize}
            </button>

            <button
              type="button"
              className={cn(
                "btn-secondary mt-3 w-full justify-center min-h-12",
                aiCategorizedCount === 0 && "opacity-60",
              )}
              disabled={busyBulk !== null || aiCategorizedCount === 0}
              onClick={onClearCategories}
            >
              {busyBulk === "clear" ? (
                <LoaderCircle className="h-4 w-4 animate-spin" />
              ) : (
                <Eraser className="h-4 w-4" />
              )}
              {t.clearCategories}
            </button>
            </section>

            <section className="mt-6">
            <h3 className="section-title text-sm">{t.bulkHeading}</h3>

            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                className={cn(
                  "btn-secondary justify-center min-h-12",
                  activeCount === 0 && "opacity-60",
                )}
                disabled={busyBulk !== null || activeCount === 0}
                onClick={onMarkAllBought}
              >
                {busyBulk === "archive" ? (
                  <LoaderCircle className="h-4 w-4 animate-spin" />
                ) : (
                  <CheckCheck className="h-4 w-4" />
                )}
                {t.markAllBought}
              </button>

              <button
                type="button"
                className={cn(
                  "btn-secondary justify-center min-h-12",
                  archivedCount === 0 && "opacity-60",
                )}
                disabled={busyBulk !== null || archivedCount === 0}
                onClick={onMarkAllNotBought}
              >
                {busyBulk === "restore" ? (
                  <LoaderCircle className="h-4 w-4 animate-spin" />
                ) : (
                  <ArchiveRestore className="h-4 w-4" />
                )}
                {t.markAllNotBought}
              </button>
            </div>
            </section>

            <section className="mt-6">
            <h3 className="section-title text-sm">{t.categoriesHeading}</h3>
            <p className="mt-1 text-sm text-ink/64">{t.categoriesHint}</p>
            <p className="mt-1 text-xs text-ink/56">{t.dragToReorder}</p>

            <div className="mt-3 space-y-2">
              {orderedCategories.length === 0 && !adding ? (
                <p className="rounded-[18px] border border-dashed border-olive/24 bg-white/60 px-3 py-3 text-sm text-ink/56">
                  {t.categoriesEmpty}
                </p>
              ) : null}

              <DndContext
                sensors={sensors}
                collisionDetection={closestCenter}
                onDragEnd={(event) => void handleDragEnd(event)}
              >
                <SortableContext
                  items={orderedCategories.map((category) => category.id)}
                  strategy={verticalListSortingStrategy}
                >
                  {orderedCategories.map((category) => {
                    const currentColor =
                      colorDrafts[category.id] ?? category.color ?? DEFAULT_CUSTOM_CATEGORY_COLOR;

                    return (
                      <SortableCategoryRow
                        key={category.id}
                        category={category}
                        t={t}
                        editingId={editingId}
                        editDraft={editDraft}
                        busyCategoryId={busyCategoryId}
                        colorDraft={currentColor}
                        onChangeEditDraft={setEditDraft}
                        onStartEditing={(nextCategory) => {
                          setEditingId(nextCategory.id);
                          setEditDraft(nextCategory.label);
                        }}
                        onCancelEditing={() => {
                          setEditingId(null);
                          setEditDraft("");
                        }}
                        onSubmitRename={submitRename}
                        onChangeColorDraft={(categoryId, color) =>
                          setColorDrafts((current) => ({
                            ...current,
                            [categoryId]: color,
                          }))
                        }
                        onCommitColor={(nextCategory, color) => {
                          const baselineColor =
                            nextCategory.color ?? DEFAULT_CUSTOM_CATEGORY_COLOR;

                          if (!color || color === baselineColor) {
                            return;
                          }

                          void onRenameCategory(nextCategory.id, { color });
                          setColorDrafts((current) => {
                            const copied = { ...current };
                            delete copied[nextCategory.id];
                            return copied;
                          });
                        }}
                        onDeleteCategory={(categoryId) => {
                          if (window.confirm(t.categoryDeleteConfirm)) {
                            void onDeleteCategory(categoryId);
                          }
                        }}
                      />
                    );
                  })}
                </SortableContext>
              </DndContext>

              {reorderError ? (
                <p className="rounded-[14px] border border-tomato/22 bg-tomato/10 px-3 py-2 text-xs text-tomato">
                  {reorderError}
                </p>
              ) : null}

              {adding ? (
                <div className="flex items-center gap-2 rounded-[18px] border border-olive/14 bg-white/70 px-3 py-2">
                  <span
                    className={cn(
                      "h-2.5 w-2.5 shrink-0 rounded-full",
                      CUSTOM_CATEGORY_CHIP_CLASS,
                    )}
                    style={customCategoryColorStyles(addColor).dotStyle}
                  />
                  <input
                    autoFocus
                    type="text"
                    value={addDraft}
                    maxLength={32}
                    placeholder={t.categoryLabelPlaceholder}
                    onChange={(event) => setAddDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        void submitNew();
                      } else if (event.key === "Escape") {
                        setAdding(false);
                        setAddDraft("");
                      }
                    }}
                    className="min-w-0 flex-1 rounded-md border border-olive/20 bg-paper px-2 py-1 text-sm text-ink focus:border-herb focus:outline-none"
                  />
                  <ColorSwatchInput
                    value={addColor}
                    label={t.categoryColor}
                    onChange={(next) => setAddColor(next)}
                  />
                  {busyCreateCategory ? (
                    <LoaderCircle className="h-4 w-4 animate-spin text-ink/52" />
                  ) : (
                    <>
                      <button
                        type="button"
                        className="icon-button"
                        aria-label={t.categorySave}
                        onClick={() => void submitNew()}
                      >
                        <Check className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        className="icon-button"
                        aria-label={t.categoryCancel}
                        onClick={() => {
                          setAdding(false);
                          setAddDraft("");
                          setAddColor(DEFAULT_CUSTOM_CATEGORY_COLOR);
                        }}
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </>
                  )}
                </div>
              ) : (
                <button
                  type="button"
                  className="btn-secondary w-full justify-center min-h-12"
                  disabled={busyCategoryId !== null || busyCreateCategory}
                  onClick={() => {
                    setAdding(true);
                    setAddDraft("");
                    setAddColor(DEFAULT_CUSTOM_CATEGORY_COLOR);
                  }}
                >
                  <Plus className="h-4 w-4" />
                  {t.categoryAdd}
                </button>
              )}
            </div>
            </section>
          </div>

          <div className="mt-6 flex justify-end">
            <button type="button" className="btn-primary" onClick={onClose}>
              {t.settingsDone}
            </button>
          </div>
        </div>
      </div>

      {showAiDialog ? (
        <AiCategorizeDialog
          locale={locale}
          categoryCount={orderedCategories.length}
          onClose={() => setShowAiDialog(false)}
          onConfirm={onClassify}
        />
      ) : null}
    </>
  );
}
