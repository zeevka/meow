"use client";

import { LoaderCircle, X } from "lucide-react";
import { useState } from "react";

import { copy, type AppLocale } from "@/lib/i18n";
import { cn } from "@/lib/utils";

type AiCategorizeDialogProps = {
  locale: AppLocale;
  categoryCount: number;
  onClose: () => void;
  onConfirm: (params: {
    allowNewCategories: boolean;
    scope: "all" | "uncategorized";
  }) => Promise<void>;
};

export function AiCategorizeDialog({
  locale,
  categoryCount,
  onClose,
  onConfirm,
}: AiCategorizeDialogProps) {
  const t = copy[locale];
  const hasCategories = categoryCount > 0;
  const [allowNewCategories, setAllowNewCategories] = useState(false);
  const [scope, setScope] = useState<"all" | "uncategorized">("uncategorized");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleConfirm() {
    setSubmitting(true);
    setError(null);

    try {
      await onConfirm({
        allowNewCategories: hasCategories ? allowNewCategories : true,
        scope,
      });
      onClose();
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : t.classifyError);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center sm:items-center">
      <button
        type="button"
        aria-label={t.cancel}
        onClick={() => {
          if (!submitting) {
            onClose();
          }
        }}
        className="absolute inset-0 bg-ink/35 backdrop-blur-sm"
      />

      <div className="relative z-10 w-full max-w-md rounded-t-[28px] border border-olive/16 bg-paper p-5 shadow-[0_20px_50px_rgba(54,43,33,0.24)] sm:m-4 sm:rounded-[28px]">
        <div className="flex items-center justify-between gap-3">
          <h3 className="section-title text-base">{t.aiCategorize}</h3>
          <button
            type="button"
            className="icon-button"
            onClick={onClose}
            disabled={submitting}
            aria-label={t.cancel}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {!hasCategories ? (
          <p className="mt-3 rounded-[16px] border border-olive/16 bg-white/75 px-3 py-2 text-sm text-ink/70">
            {t.aiNoCategoriesNote}
          </p>
        ) : (
          <fieldset className="mt-4 space-y-2">
            <legend className="text-sm font-medium text-ink/80">{t.aiAllowCreate}</legend>
            <label className="flex items-center gap-2 rounded-xl border border-olive/14 bg-white/72 px-3 py-2 text-sm">
              <input
                type="radio"
                name="allowNew"
                checked={!allowNewCategories}
                onChange={() => setAllowNewCategories(false)}
              />
              <span>{t.aiAllowCreateNo}</span>
            </label>
            <label className="flex items-center gap-2 rounded-xl border border-olive/14 bg-white/72 px-3 py-2 text-sm">
              <input
                type="radio"
                name="allowNew"
                checked={allowNewCategories}
                onChange={() => setAllowNewCategories(true)}
              />
              <span>{t.aiAllowCreateYes}</span>
            </label>
          </fieldset>
        )}

        <fieldset className="mt-4 space-y-2">
          <legend className="text-sm font-medium text-ink/80">{t.aiScope}</legend>
          <label className="flex items-center gap-2 rounded-xl border border-olive/14 bg-white/72 px-3 py-2 text-sm">
            <input
              type="radio"
              name="scope"
              checked={scope === "uncategorized"}
              onChange={() => setScope("uncategorized")}
            />
            <span>{t.aiScopeUncategorized}</span>
          </label>
          <label className="flex items-center gap-2 rounded-xl border border-olive/14 bg-white/72 px-3 py-2 text-sm">
            <input
              type="radio"
              name="scope"
              checked={scope === "all"}
              onChange={() => setScope("all")}
            />
            <span>{t.aiScopeAll}</span>
          </label>
        </fieldset>

        {error ? (
          <p className="mt-3 rounded-[16px] border border-tomato/20 bg-tomato/10 px-3 py-2 text-sm text-tomato">
            {error}
          </p>
        ) : null}

        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            className="btn-secondary"
            disabled={submitting}
            onClick={onClose}
          >
            {t.cancel}
          </button>
          <button
            type="button"
            className={cn("btn-primary", submitting && "opacity-80")}
            disabled={submitting}
            onClick={() => void handleConfirm()}
          >
            {submitting ? <LoaderCircle className="h-4 w-4 animate-spin" /> : null}
            {t.aiRun}
          </button>
        </div>
      </div>
    </div>
  );
}
