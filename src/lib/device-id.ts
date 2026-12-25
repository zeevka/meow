const DEVICE_KEY = "pantry-paper-device-id";

let memoryDeviceId: string | null = null;

/**
 * A stable id for this browser, sent with every change so the server can
 * tell which device made it. Falls back to a per-session id when storage is
 * unavailable (private mode, storage disabled).
 */
export function getDeviceId() {
  if (typeof window === "undefined") {
    return "server-device";
  }

  try {
    const existing = window.localStorage.getItem(DEVICE_KEY);
    if (existing) {
      return existing;
    }

    const created = crypto.randomUUID();
    window.localStorage.setItem(DEVICE_KEY, created);
    return created;
  } catch {
    memoryDeviceId ??= crypto.randomUUID();
    return memoryDeviceId;
  }
}
