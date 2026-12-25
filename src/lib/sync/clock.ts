let last = 0;

/**
 * Epoch milliseconds that never repeat or go backwards within this page.
 * Acknowledgements and the start of list reads are both stamped with it, so
 * "this read started after that change was acknowledged" is exact even
 * when both happen within the same millisecond.
 */
export function syncNow() {
  const now = Date.now();
  last = now > last ? now : last + 0.001;
  return last;
}
