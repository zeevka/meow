import { sendListMutation } from "@/lib/data/lists";
import { configureSyncTransport, getListSync as getEngine } from "@/lib/sync/engine";
import { listStoredOutboxes } from "@/lib/sync/outbox";

configureSyncTransport(sendListMutation);

export function getListSync(shareSlug: string) {
  return getEngine(shareSlug);
}

/**
 * Changes left unsent by an earlier visit (app closed while offline, phone
 * locked mid-request...) start sending as soon as the app opens, on any
 * page, instead of waiting for that list to be opened again.
 */
export function resumeStoredOutboxes() {
  if (typeof window === "undefined") {
    return;
  }

  for (const shareSlug of listStoredOutboxes()) {
    getEngine(shareSlug);
  }
}
