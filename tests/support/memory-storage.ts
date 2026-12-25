/** A localStorage stand-in shared by "tabs" in the engine tests. */
export class MemoryStorage implements Storage {
  private data = new Map<string, string>();
  /** When set, every write throws like a full or disabled storage would. */
  failWrites = false;

  get length() {
    return this.data.size;
  }

  clear() {
    this.data.clear();
  }

  getItem(key: string) {
    return this.data.has(key) ? (this.data.get(key) as string) : null;
  }

  key(index: number) {
    return [...this.data.keys()][index] ?? null;
  }

  removeItem(key: string) {
    if (this.failWrites) {
      throw new Error("QuotaExceededError");
    }
    this.data.delete(key);
  }

  setItem(key: string, value: string) {
    if (this.failWrites) {
      throw new Error("QuotaExceededError");
    }
    this.data.set(key, String(value));
  }
}

/** Installs a fake `window.localStorage`; returns a function that removes it. */
export function installStorage(storage: Storage) {
  const target = globalThis as { window?: unknown };
  const previous = target.window;
  target.window = { localStorage: storage };
  return () => {
    target.window = previous;
  };
}
