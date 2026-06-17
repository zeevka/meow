// Client-supplied "next" params must never be forwarded to redirect() as-is:
// values like "//evil.com" or "https://evil.com" are root-relative-looking
// but resolve to an external host, turning the login flow into an open redirect.
export function safeRedirectPath(next: string | null | undefined): string {
  if (!next || !next.startsWith("/") || next.startsWith("//")) {
    return "/";
  }

  if (/[\s\\]/.test(next)) {
    return "/";
  }

  try {
    if (new URL(next, "http://localhost").origin !== "http://localhost") {
      return "/";
    }
  } catch {
    return "/";
  }

  return next;
}
