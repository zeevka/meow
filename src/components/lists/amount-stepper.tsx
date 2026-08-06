"use client";

import { Minus, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { copy, type AppLocale } from "@/lib/i18n";
import { cn } from "@/lib/utils";

type AmountStepperProps = {
  amount: number;
  locale: AppLocale;
  onChange: (amount: number) => Promise<void> | void;
};

/**
 * Quiet by default: an amount of 1 is the norm and shows no number at all.
 * Tapping expands an inline stepper. Dropping to 0 is how a shopper says
 * "done with this one" -- the parent turns that into an archive.
 */
export function AmountStepper({ amount, locale, onChange }: AmountStepperProps) {
  const t = copy[locale];
  const [expanded, setExpanded] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const value = amount ?? 1;

  useEffect(() => {
    if (!expanded) {
      return;
    }

    function handleOutsideClick(event: MouseEvent) {
      if (containerRef.current?.contains(event.target as Node)) {
        return;
      }
      setExpanded(false);
    }

    window.addEventListener("mousedown", handleOutsideClick);
    return () => window.removeEventListener("mousedown", handleOutsideClick);
  }, [expanded]);

  if (!expanded) {
    return (
      <button
        type="button"
        aria-label={t.amountLabel}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation();
          setExpanded(true);
        }}
        className={cn(
          "flex h-11 min-w-11 shrink-0 items-center justify-center rounded-full border px-3 text-sm font-medium transition",
          value >= 2
            ? "border-herb/22 bg-herb/10 text-herb"
            : "border-olive/14 bg-paper text-ink/38 hover:text-ink/64",
        )}
      >
        {value >= 2 ? `×${value}` : <Plus className="h-4 w-4" />}
      </button>
    );
  }

  return (
    <div
      ref={containerRef}
      className="flex shrink-0 items-center gap-0.5 rounded-full border border-olive/18 bg-paper px-1"
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
    >
      <button
        type="button"
        aria-label={t.amountDecrease}
        className="flex h-10 w-10 items-center justify-center rounded-full text-ink/70 transition hover:bg-olive/10"
        onClick={() => void onChange(Math.max(0, value - 1))}
      >
        <Minus className="h-4 w-4" />
      </button>
      <span className="min-w-6 text-center text-sm font-medium text-ink tabular-nums">
        {value}
      </span>
      <button
        type="button"
        aria-label={t.amountIncrease}
        className="flex h-10 w-10 items-center justify-center rounded-full text-ink/70 transition hover:bg-olive/10"
        onClick={() => void onChange(value + 1)}
      >
        <Plus className="h-4 w-4" />
      </button>
    </div>
  );
}
