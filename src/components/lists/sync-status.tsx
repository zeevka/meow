"use client";

import { CheckCircle2, CloudOff, LoaderCircle, LogIn, WifiOff } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

import { copy, format, type AppLocale } from "@/lib/i18n";
import type { SyncSnapshot } from "@/lib/sync/engine";
import { cn } from "@/lib/utils";

type SyncStatusProps = {
  locale: AppLocale;
  online: boolean;
  sync: SyncSnapshot;
  /** The last attempt to load the list from the server failed. */
  readFailing: boolean;
  shareSlug: string;
};

/**
 * One line that always tells the truth about this device's changes:
 * saved, being saved, or kept safely on the phone until the connection is
 * back. "Saving…" only shows up if a save takes a noticeable moment, so
 * fast saves do not make the header blink.
 */
export function SyncStatus({ locale, online, sync, readFailing, shareSlug }: SyncStatusProps) {
  const t = copy[locale];
  const pending = sync.pendingCount;
  const [showSaving, setShowSaving] = useState(false);

  useEffect(() => {
    if (pending === 0) {
      const timer = window.setTimeout(() => setShowSaving(false), 0);
      return () => window.clearTimeout(timer);
    }
    const timer = window.setTimeout(() => setShowSaving(true), 400);
    return () => window.clearTimeout(timer);
  }, [pending]);

  const waiting = pending === 1 ? t.syncWaitingOne : format(t.syncWaitingMany, { n: pending });

  let tone: "ok" | "busy" | "warn" | "error" = "ok";
  let icon = <CheckCircle2 className="h-4 w-4" />;
  let label: React.ReactNode = t.syncAllSaved;

  if (!online) {
    tone = "warn";
    icon = <WifiOff className="h-4 w-4" />;
    label = pending > 0 ? `${t.syncOffline} · ${waiting}` : t.syncOffline;
  } else if (sync.errorKind === "auth") {
    tone = "error";
    icon = <LogIn className="h-4 w-4" />;
    label = (
      <Link href={`/?next=/lists/${encodeURIComponent(shareSlug)}`} className="underline underline-offset-2">
        {t.syncSignedOut}
      </Link>
    );
  } else if (sync.stalled) {
    tone = "warn";
    icon = <CloudOff className="h-4 w-4" />;
    label = `${t.syncRetrying} · ${waiting}`;
  } else if (pending > 0 && showSaving) {
    tone = "busy";
    icon = <LoaderCircle className="h-4 w-4 animate-spin" />;
    label = t.syncSaving;
  } else if (pending === 0 && readFailing) {
    tone = "warn";
    icon = <LoaderCircle className="h-4 w-4 animate-spin" />;
    label = t.syncReconnecting;
  }

  return (
    <span
      role="status"
      aria-live="polite"
      data-sync-state={tone}
      className={cn(
        "inline-flex items-center gap-2",
        tone === "ok" && "text-herb",
        tone === "busy" && "text-ink/62",
        tone === "warn" && "text-[#a06a12]",
        tone === "error" && "text-tomato",
      )}
    >
      {icon}
      {label}
    </span>
  );
}
