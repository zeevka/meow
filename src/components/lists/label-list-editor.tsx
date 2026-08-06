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
import { Check, GripVertical, LoaderCircle, Pencil, Plus, Trash2, X } from "lucide-react";
import { useMemo, useState } from "react";

import { TagIcon } from "@/components/lists/tag-icon";
import {
  CUSTOM_CATEGORY_CHIP_CLASS,
  DEFAULT_CUSTOM_CATEGORY_COLOR,
  customCategoryColorStyles,
} from "@/lib/categories";
import { DEFAULT_TAG_ICON, TAG_ICON_KEYS } from "@/lib/tag-icons";
import { cn } from "@/lib/utils";

/**
 * Shared editor for the two reorderable label vocabularies a list owns.
 * Categories are distinguished by a color swatch, tags by an icon -- that is
 * the only difference, so it rides on a `variant` and the callbacks speak in
 * terms of a neutral "decoration" the caller maps to color or icon.
 */
export type LabelRecord = {
  id: string;
  label: string;
  sort_index: number;
  color?: string | null;
  icon?: string | null;
};

export type LabelListStrings = {
  heading: string;
  hint: string;
  empty: string;
  dragHint: string;
  add: string;
  placeholder: string;
  decoration: string;
  rename: string;
  delete: string;
  deleteConfirm: string;
  save: string;
  cancel: string;
  error: string;
};

type Variant = "color" | "icon";

type LabelListEditorProps = {
  records: LabelRecord[];
  variant: Variant;
  strings: LabelListStrings;
  busyId: string | null;
  busyCreate: boolean;
  onCreate: (label: string, decoration: string) => Promise<void> | void;
  onRename: (
    id: string,
    updates: { label?: string; decoration?: string },
  ) => Promise<void> | void;
  onDelete: (id: string) => Promise<void> | void;
  onReorder: (ids: string[]) => Promise<void>;
};

const NEW_ROW_KEY = "__new__";

function decorationOf(record: LabelRecord, variant: Variant) {
  return variant === "color"
    ? record.color ?? DEFAULT_CUSTOM_CATEGORY_COLOR
    : record.icon ?? DEFAULT_TAG_ICON;
}

function defaultDecoration(variant: Variant) {
  return variant === "color" ? DEFAULT_CUSTOM_CATEGORY_COLOR : DEFAULT_TAG_ICON;
}

function ColorSwatchInput({
  value,
  label,
  disabled = false,
  onChange,
  onBlur,
}: {
  value: string;
  label: string;
  disabled?: boolean;
  onChange: (next: string) => void;
  onBlur?: (finalValue: string) => void;
}) {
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

function IconPickerButton({
  value,
  label,
  expanded,
  onToggle,
}: {
  value: string;
  label: string;
  expanded: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-expanded={expanded}
      onClick={onToggle}
      className={cn(
        "flex h-8 w-8 shrink-0 items-center justify-center rounded-full border transition",
        expanded
          ? "border-herb/40 bg-herb/12 text-herb"
          : "border-olive/24 bg-paper text-ink/70 hover:bg-olive/8",
      )}
    >
      <TagIcon icon={value} className="h-4 w-4" />
    </button>
  );
}

function IconGrid({
  value,
  onPick,
}: {
  value: string;
  onPick: (icon: string) => void;
}) {
  return (
    <div className="grid grid-cols-6 gap-1.5 rounded-[18px] border border-olive/14 bg-white/70 p-2">
      {TAG_ICON_KEYS.map((key) => (
        <button
          key={key}
          type="button"
          aria-label={key}
          aria-pressed={key === value}
          onClick={() => onPick(key)}
          className={cn(
            "flex h-10 w-full items-center justify-center rounded-xl border transition",
            key === value
              ? "border-herb/45 bg-herb/14 text-herb"
              : "border-transparent text-ink/70 hover:bg-olive/8",
          )}
        >
          <TagIcon icon={key} className="h-4 w-4" />
        </button>
      ))}
    </div>
  );
}

type SortableLabelRowProps = {
  record: LabelRecord;
  variant: Variant;
  strings: LabelListStrings;
  editingId: string | null;
  editDraft: string;
  busyId: string | null;
  decorationDraft: string;
  iconPickerOpen: boolean;
  onChangeEditDraft: (next: string) => void;
  onStartEditing: (record: LabelRecord) => void;
  onCancelEditing: () => void;
  onSubmitRename: (id: string) => Promise<void>;
  onChangeDecorationDraft: (id: string, decoration: string) => void;
  onCommitDecoration: (record: LabelRecord, decoration: string) => void;
  onToggleIconPicker: (id: string) => void;
  onDeleteRecord: (id: string) => void;
};

function SortableLabelRow({
  record,
  variant,
  strings,
  editingId,
  editDraft,
  busyId,
  decorationDraft,
  iconPickerOpen,
  onChangeEditDraft,
  onStartEditing,
  onCancelEditing,
  onSubmitRename,
  onChangeDecorationDraft,
  onCommitDecoration,
  onToggleIconPicker,
  onDeleteRecord,
}: SortableLabelRowProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: record.id });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  const isEditing = editingId === record.id;
  const isBusy = busyId === record.id;

  return (
    <div className="space-y-1.5">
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
          aria-label={strings.dragHint}
          {...attributes}
          {...listeners}
        >
          <GripVertical className="h-4 w-4 text-ink/52" />
        </button>

        {variant === "color" ? (
          <span
            className={cn("h-2.5 w-2.5 shrink-0 rounded-full", CUSTOM_CATEGORY_CHIP_CLASS)}
            style={customCategoryColorStyles(decorationDraft).dotStyle}
          />
        ) : null}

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
                void onSubmitRename(record.id);
              } else if (event.key === "Escape") {
                onCancelEditing();
              }
            }}
            className="min-w-0 flex-1 rounded-md border border-olive/20 bg-paper px-2 py-1 text-sm text-ink focus:border-herb focus:outline-none"
          />
        ) : (
          <span className="min-w-0 flex-1 truncate text-sm text-ink">{record.label}</span>
        )}

        {isBusy ? (
          <LoaderCircle className="h-4 w-4 animate-spin text-ink/52" />
        ) : isEditing ? (
          <>
            <button
              type="button"
              className="icon-button"
              aria-label={strings.save}
              onClick={() => void onSubmitRename(record.id)}
            >
              <Check className="h-4 w-4" />
            </button>
            <button
              type="button"
              className="icon-button"
              aria-label={strings.cancel}
              onClick={onCancelEditing}
            >
              <X className="h-4 w-4" />
            </button>
          </>
        ) : (
          <>
            {variant === "color" ? (
              <ColorSwatchInput
                value={decorationDraft}
                label={strings.decoration}
                onChange={(next) => onChangeDecorationDraft(record.id, next)}
                onBlur={(next) => onCommitDecoration(record, next)}
              />
            ) : (
              <IconPickerButton
                value={decorationDraft}
                label={strings.decoration}
                expanded={iconPickerOpen}
                onToggle={() => onToggleIconPicker(record.id)}
              />
            )}
            <button
              type="button"
              className="icon-button"
              aria-label={strings.rename}
              disabled={busyId !== null}
              onClick={() => onStartEditing(record)}
            >
              <Pencil className="h-4 w-4" />
            </button>
            <button
              type="button"
              className="icon-button"
              aria-label={strings.delete}
              disabled={busyId !== null}
              onClick={() => onDeleteRecord(record.id)}
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </>
        )}
      </div>

      {variant === "icon" && iconPickerOpen ? (
        <IconGrid
          value={decorationDraft}
          onPick={(icon) => onCommitDecoration(record, icon)}
        />
      ) : null}
    </div>
  );
}

export function LabelListEditor({
  records,
  variant,
  strings,
  busyId,
  busyCreate,
  onCreate,
  onRename,
  onDelete,
  onReorder,
}: LabelListEditorProps) {
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 8 } }),
  );

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [adding, setAdding] = useState(false);
  const [addDraft, setAddDraft] = useState("");
  const [addDecoration, setAddDecoration] = useState(() => defaultDecoration(variant));
  const [decorationDrafts, setDecorationDrafts] = useState<Record<string, string>>({});
  const [iconPickerFor, setIconPickerFor] = useState<string | null>(null);
  const [optimisticOrderIds, setOptimisticOrderIds] = useState<string[] | null>(null);
  const [reorderError, setReorderError] = useState<string | null>(null);

  const baseRecords = useMemo(
    () => [...records].sort((left, right) => left.sort_index - right.sort_index),
    [records],
  );

  const orderedRecords = useMemo(() => {
    if (!optimisticOrderIds) {
      return baseRecords;
    }

    const byId = new Map(baseRecords.map((record) => [record.id, record]));
    const ordered = optimisticOrderIds
      .map((id) => byId.get(id))
      .filter((record): record is LabelRecord => Boolean(record));

    const missing = baseRecords.filter(
      (record) => !optimisticOrderIds.includes(record.id),
    );

    return [...ordered, ...missing];
  }, [baseRecords, optimisticOrderIds]);

  function resetAddRow() {
    setAdding(false);
    setAddDraft("");
    setAddDecoration(defaultDecoration(variant));
    setIconPickerFor(null);
  }

  async function submitNew() {
    const value = addDraft.trim();
    if (!value) return;
    await onCreate(value, addDecoration);
    resetAddRow();
  }

  async function submitRename(id: string) {
    const value = editDraft.trim();
    if (!value) return;
    await onRename(id, { label: value });
    setEditingId(null);
    setEditDraft("");
  }

  async function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) {
      return;
    }

    setReorderError(null);
    const oldIndex = orderedRecords.findIndex((record) => record.id === active.id);
    const newIndex = orderedRecords.findIndex((record) => record.id === over.id);

    if (oldIndex === -1 || newIndex === -1) {
      return;
    }

    const previousIds = optimisticOrderIds;
    const next = arrayMove(orderedRecords, oldIndex, newIndex);
    const nextIds = next.map((record) => record.id);
    setOptimisticOrderIds(nextIds);

    try {
      await onReorder(nextIds);
    } catch (error) {
      setOptimisticOrderIds(previousIds);
      setReorderError(error instanceof Error ? error.message : strings.error);
    }
  }

  return (
    <section className="mt-6">
      <h3 className="section-title text-sm">{strings.heading}</h3>
      <p className="mt-1 text-sm text-ink/64">{strings.hint}</p>
      <p className="mt-1 text-xs text-ink/56">{strings.dragHint}</p>

      <div className="mt-3 space-y-2">
        {orderedRecords.length === 0 && !adding ? (
          <p className="rounded-[18px] border border-dashed border-olive/24 bg-white/60 px-3 py-3 text-sm text-ink/56">
            {strings.empty}
          </p>
        ) : null}

        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={(event) => void handleDragEnd(event)}
        >
          <SortableContext
            items={orderedRecords.map((record) => record.id)}
            strategy={verticalListSortingStrategy}
          >
            {orderedRecords.map((record) => {
              const current =
                decorationDrafts[record.id] ?? decorationOf(record, variant);

              return (
                <SortableLabelRow
                  key={record.id}
                  record={record}
                  variant={variant}
                  strings={strings}
                  editingId={editingId}
                  editDraft={editDraft}
                  busyId={busyId}
                  decorationDraft={current}
                  iconPickerOpen={iconPickerFor === record.id}
                  onChangeEditDraft={setEditDraft}
                  onStartEditing={(nextRecord) => {
                    setEditingId(nextRecord.id);
                    setEditDraft(nextRecord.label);
                  }}
                  onCancelEditing={() => {
                    setEditingId(null);
                    setEditDraft("");
                  }}
                  onSubmitRename={submitRename}
                  onChangeDecorationDraft={(id, decoration) =>
                    setDecorationDrafts((currentDrafts) => ({
                      ...currentDrafts,
                      [id]: decoration,
                    }))
                  }
                  onCommitDecoration={(nextRecord, decoration) => {
                    const baseline = decorationOf(nextRecord, variant);

                    setIconPickerFor(null);

                    if (!decoration || decoration === baseline) {
                      return;
                    }

                    void onRename(nextRecord.id, { decoration });
                    setDecorationDrafts((currentDrafts) => {
                      const copied = { ...currentDrafts };
                      delete copied[nextRecord.id];
                      return copied;
                    });
                  }}
                  onToggleIconPicker={(id) =>
                    setIconPickerFor((currentId) => (currentId === id ? null : id))
                  }
                  onDeleteRecord={(id) => {
                    if (window.confirm(strings.deleteConfirm)) {
                      void onDelete(id);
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
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 rounded-[18px] border border-olive/14 bg-white/70 px-3 py-2">
              {variant === "color" ? (
                <span
                  className={cn(
                    "h-2.5 w-2.5 shrink-0 rounded-full",
                    CUSTOM_CATEGORY_CHIP_CLASS,
                  )}
                  style={customCategoryColorStyles(addDecoration).dotStyle}
                />
              ) : null}
              <input
                autoFocus
                type="text"
                value={addDraft}
                maxLength={32}
                placeholder={strings.placeholder}
                onChange={(event) => setAddDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    void submitNew();
                  } else if (event.key === "Escape") {
                    resetAddRow();
                  }
                }}
                className="min-w-0 flex-1 rounded-md border border-olive/20 bg-paper px-2 py-1 text-sm text-ink focus:border-herb focus:outline-none"
              />
              {variant === "color" ? (
                <ColorSwatchInput
                  value={addDecoration}
                  label={strings.decoration}
                  onChange={(next) => setAddDecoration(next)}
                />
              ) : (
                <IconPickerButton
                  value={addDecoration}
                  label={strings.decoration}
                  expanded={iconPickerFor === NEW_ROW_KEY}
                  onToggle={() =>
                    setIconPickerFor((currentId) =>
                      currentId === NEW_ROW_KEY ? null : NEW_ROW_KEY,
                    )
                  }
                />
              )}
              {busyCreate ? (
                <LoaderCircle className="h-4 w-4 animate-spin text-ink/52" />
              ) : (
                <>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={strings.save}
                    onClick={() => void submitNew()}
                  >
                    <Check className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={strings.cancel}
                    onClick={resetAddRow}
                  >
                    <X className="h-4 w-4" />
                  </button>
                </>
              )}
            </div>

            {variant === "icon" && iconPickerFor === NEW_ROW_KEY ? (
              <IconGrid
                value={addDecoration}
                onPick={(icon) => {
                  setAddDecoration(icon);
                  setIconPickerFor(null);
                }}
              />
            ) : null}
          </div>
        ) : (
          <button
            type="button"
            className="btn-secondary w-full justify-center min-h-12"
            disabled={busyId !== null || busyCreate}
            onClick={() => {
              setAdding(true);
              setAddDraft("");
              setAddDecoration(defaultDecoration(variant));
            }}
          >
            <Plus className="h-4 w-4" />
            {strings.add}
          </button>
        )}
      </div>
    </section>
  );
}
