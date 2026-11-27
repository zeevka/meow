"use client";

import { LoaderCircle, Trash2 } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import { copy, getDirection, type AppLocale } from "@/lib/i18n";

type DeleteItemDialogProps = {
  locale: AppLocale;
  itemName: string;
  onClose: () => void;
  onConfirm: () => Promise<void>;
};

export function DeleteItemDialog({
  locale,
  itemName,
  onClose,
  onConfirm,
}: DeleteItemDialogProps) {
  const t = copy[locale];
  const dialogRef = useRef<HTMLDialogElement>(null);
  const submittingRef = useRef(false);
  const titleId = useId();
  const descriptionId = useId();
  const itemNameId = useId();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    const previousFocus = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
    dialog?.showModal();
    return () => {
      dialog?.close();
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, []);

  async function handleConfirm() {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setError(null);

    try {
      await onConfirm();
      onClose();
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : t.deleteItemError);
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      dir={getDirection(locale)}
      role="alertdialog"
      aria-labelledby={titleId}
      aria-describedby={`${descriptionId} ${itemNameId}`}
      aria-busy={submitting}
      className="m-auto max-h-[calc(100dvh_-_2rem)] w-[calc(100%_-_2rem)] max-w-md overflow-y-auto rounded-[28px] border border-olive/16 bg-paper p-0 text-ink shadow-[0_20px_50px_rgba(54,43,33,0.24)] backdrop:bg-ink/35 backdrop:backdrop-blur-sm"
      onCancel={(event) => {
        event.preventDefault();
        if (!submittingRef.current) onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget && !submittingRef.current) {
          onClose();
        }
      }}
    >
      <div className="p-5">
        <div className="flex items-center gap-3">
          <Trash2 aria-hidden="true" className="h-5 w-5 shrink-0 text-tomato" />
          <h2 id={titleId} className="section-title text-base">{t.deleteItemTitle}</h2>
        </div>
        <p id={descriptionId} className="mt-3 text-sm leading-6 text-ink/72">
          {t.deleteItemConfirm}
        </p>
        <p id={itemNameId} className="mt-3 rounded-2xl border border-olive/14 bg-white/70 px-3 py-2 text-sm font-medium whitespace-normal [overflow-wrap:anywhere]">
          {itemName}
        </p>
        {error ? <p role="alert" className="mt-3 text-sm text-tomato">{error}</p> : null}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" className="btn-secondary" disabled={submitting} onClick={onClose}>
            {t.cancel}
          </button>
          <button
            type="button"
            className="inline-flex min-h-12 items-center justify-center gap-2 rounded-full border border-tomato/25 bg-tomato/10 px-4 text-tomato transition hover:bg-tomato/20 disabled:cursor-not-allowed disabled:opacity-60"
            disabled={submitting}
            onClick={() => void handleConfirm()}
          >
            {submitting ? <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" /> : null}
            {t.delete}
          </button>
        </div>
      </div>
    </dialog>
  );
}
