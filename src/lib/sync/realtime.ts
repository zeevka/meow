import { useEffect, useEffectEvent } from "react";

/** Several row changes in a burst (bulk actions) become one read. */
const NUDGE_DEBOUNCE_MS = 150;
/** ...but a steady stream of changes still gets a read at least this often. */
const NUDGE_MAX_WAIT_MS = 1_000;

/**
 * Supabase Realtime as a doorbell: when another device changes this list,
 * read the list again right away instead of waiting for the next poll.
 *
 * The events carry no data we use. The list endpoint stays the only source
 * of truth, so a missed, duplicated or out-of-order event cannot show wrong
 * data, and when Realtime is unavailable (blocked websocket, project
 * without Realtime, flaky network) the regular polling still keeps the
 * list fresh, just a little later.
 */
export function useListRealtime(listId: string, onChange: () => void) {
  const notify = useEffectEvent(() => {
    onChange();
  });

  useEffect(() => {
    if (!listId) {
      return;
    }

    let disposed = false;
    let cleanup: (() => void) | null = null;
    let timer: number | null = null;
    let burstStartedAt = 0;

    const flush = () => {
      timer = null;
      burstStartedAt = 0;
      if (!disposed) {
        notify();
      }
    };

    const nudge = () => {
      const now = Date.now();
      if (burstStartedAt === 0) {
        burstStartedAt = now;
      }
      if (timer !== null) {
        window.clearTimeout(timer);
      }
      const untilMaxWait = burstStartedAt + NUDGE_MAX_WAIT_MS - now;
      timer = window.setTimeout(flush, Math.max(0, Math.min(NUDGE_DEBOUNCE_MS, untilMaxWait)));
    };

    // Loaded lazily: the list renders and works without it.
    void import("@/lib/supabase/client")
      .then(({ createClient }) => {
        if (disposed) {
          return;
        }

        const supabase = createClient();
        let subscribedBefore = false;
        // A unique topic per mount: the client hands back an existing channel
        // for a known topic, which may still be closing after a remount.
        const topic = `list-sync:${listId}:${Math.random().toString(36).slice(2, 10)}`;

        const channel = supabase
          .channel(topic)
          .on(
            "postgres_changes",
            { event: "*", schema: "public", table: "list_items", filter: `list_id=eq.${listId}` },
            nudge,
          )
          .on(
            "postgres_changes",
            { event: "*", schema: "public", table: "lists", filter: `id=eq.${listId}` },
            nudge,
          )
          .on(
            "postgres_changes",
            { event: "*", schema: "public", table: "list_members", filter: `list_id=eq.${listId}` },
            nudge,
          )
          .subscribe((status) => {
            if (status !== "SUBSCRIBED") {
              // CHANNEL_ERROR / TIMED_OUT / CLOSED: the client rejoins on its
              // own; polling covers the gap.
              return;
            }
            // After a reconnect, events from while we were away are lost:
            // catch up with one read. (The first subscribe needs none, the
            // query already fetched on mount.)
            if (subscribedBefore) {
              nudge();
            }
            subscribedBefore = true;
          });

        cleanup = () => {
          void supabase.removeChannel(channel).catch(() => undefined);
        };
      })
      .catch((error: unknown) => {
        console.warn("[realtime] unavailable, relying on polling", error);
      });

    return () => {
      disposed = true;
      if (timer !== null) {
        window.clearTimeout(timer);
      }
      cleanup?.();
    };
  }, [listId]);
}
