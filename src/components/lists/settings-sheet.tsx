"use client";

import { ArchiveRestore, CheckCheck, Eraser, LoaderCircle, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { AiCategorizeDialog } from "@/components/lists/ai-categorize-dialog";
import { LabelListEditor } from "@/components/lists/label-list-editor";
import { copy, type AppLocale } from "@/lib/i18n";
import type { ListCategoryRecord, ListTagRecord } from "@/lib/types";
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
  tags: ListTagRecord[];
  busyTagId: string | null;
  busyCreateTag: boolean;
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
  onCreateTag: (label: string, color: string) => Promise<void> | void;
  onRenameTag: (id: string, updates: { label?: string; icon?: string }) => Promise<void> | void;
  onDeleteTag: (id: string) => Promise<void> | void;
  onReorderTags: (tagIds: string[]) => Promise<void>;
};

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
  tags,
  busyTagId,
  busyCreateTag,
  onClose,
  onClassify,
  onMarkAllBought,
  onMarkAllNotBought,
  onClearCategories,
  onCreateCategory,
  onRenameCategory,
  onDeleteCategory,
  onReorderCategories,
  onCreateTag,
  onRenameTag,
  onDeleteTag,
  onReorderTags,
}: SettingsSheetProps) {
  const t = copy[locale];
  const [showAiDialog, setShowAiDialog] = useState(false);

  const categoryStrings = useMemo(
    () => ({
      heading: t.categoriesHeading,
      hint: t.categoriesHint,
      empty: t.categoriesEmpty,
      dragHint: t.dragToReorder,
      add: t.categoryAdd,
      placeholder: t.categoryLabelPlaceholder,
      decoration: t.categoryColor,
      rename: t.categoryRename,
      delete: t.categoryDelete,
      deleteConfirm: t.categoryDeleteConfirm,
      save: t.categorySave,
      cancel: t.categoryCancel,
      error: t.categoryError,
    }),
    [t],
  );

  const tagStrings = useMemo(
    () => ({
      heading: t.tagsHeading,
      hint: t.tagsHint,
      empty: t.tagsEmpty,
      dragHint: t.dragToReorder,
      add: t.tagAdd,
      placeholder: t.tagLabelPlaceholder,
      decoration: t.tagIcon,
      rename: t.tagRename,
      delete: t.tagDelete,
      deleteConfirm: t.tagDeleteConfirm,
      save: t.save,
      cancel: t.cancel,
      error: t.tagError,
    }),
    [t],
  );

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape" && !showAiDialog) {
        onClose();
      }
    }

    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, showAiDialog]);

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

            <LabelListEditor
              records={customCategories}
              variant="color"
              strings={categoryStrings}
              busyId={busyCategoryId}
              busyCreate={busyCreateCategory}
              onCreate={onCreateCategory}
              onRename={(id, updates) =>
                onRenameCategory(id, { label: updates.label, color: updates.decoration })
              }
              onDelete={onDeleteCategory}
              onReorder={onReorderCategories}
            />

            <LabelListEditor
              records={tags}
              variant="icon"
              strings={tagStrings}
              busyId={busyTagId}
              busyCreate={busyCreateTag}
              onCreate={onCreateTag}
              onRename={(id, updates) =>
                onRenameTag(id, { label: updates.label, icon: updates.decoration })
              }
              onDelete={onDeleteTag}
              onReorder={onReorderTags}
            />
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
          categoryCount={customCategories.length}
          onClose={() => setShowAiDialog(false)}
          onConfirm={onClassify}
        />
      ) : null}
    </>
  );
}
