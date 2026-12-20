/**
 * Every API call from the browser goes through apiJson(). It never hangs
 * (timeout), never reads from an HTTP cache, and turns every failure into an
 * ApiError that says whether retrying can help. The sync outbox relies on
 * that distinction to decide between "retry later" and "give up".
 */

export type ApiErrorKind =
  /** Request never got a usable answer: offline, weak signal, timeout, captive portal. */
  | "network"
  /** Server or database had a problem (5xx, 429). Usually temporary. */
  | "server"
  /** Session is gone; the user has to sign in again. */
  | "auth"
  /** Server understood the request and refused it. Retrying will not help. */
  | "rejected";

export class ApiError extends Error {
  readonly status: number;
  readonly kind: ApiErrorKind;
  readonly code: string | null;

  constructor(message: string, options: { status: number; kind: ApiErrorKind; code?: string | null; cause?: unknown }) {
    super(message, { cause: options.cause });
    this.name = "ApiError";
    this.status = options.status;
    this.kind = options.kind;
    this.code = options.code ?? null;
  }
}

export function kindForStatus(status: number): ApiErrorKind {
  if (status === 401) return "auth";
  if (status === 0 || status === 408) return "network";
  if (status === 425 || status === 429 || status >= 500) return "server";
  return "rejected";
}

/** Classifies anything thrown by apiJson (or by fetch itself). */
export function classifyError(error: unknown): ApiErrorKind {
  if (error instanceof ApiError) {
    return error.kind;
  }

  // fetch() rejects with a TypeError on any transport failure, whatever the
  // browser calls it: "Failed to fetch" (Chrome), "Load failed" (Safari/iOS),
  // "NetworkError when attempting to fetch resource." (Firefox).
  if (error instanceof TypeError) {
    return "network";
  }

  if (
    typeof DOMException !== "undefined" &&
    error instanceof DOMException &&
    (error.name === "AbortError" || error.name === "TimeoutError")
  ) {
    return "network";
  }

  // Anything else is unexpected; treat it like a server fault so it is
  // retried, but not forever.
  return "server";
}

export function isRetryableError(error: unknown) {
  return classifyError(error) !== "rejected";
}

export async function readJson<T>(response: Response): Promise<T> {
  const text = await response.text();
  let payload: unknown = undefined;
  let parsed = false;

  if (text) {
    try {
      payload = JSON.parse(text);
      parsed = true;
    } catch {
      parsed = false;
    }
  }

  if (!response.ok) {
    const body = parsed && payload && typeof payload === "object" ? (payload as { error?: unknown; code?: unknown }) : null;
    const message = typeof body?.error === "string" && body.error ? body.error : `Request failed (${response.status})`;
    throw new ApiError(message, {
      status: response.status,
      kind: kindForStatus(response.status),
      code: typeof body?.code === "string" ? body.code : null,
    });
  }

  if (!parsed) {
    // A 200 that is not JSON is not our API talking: typically a captive
    // portal (shop Wi-Fi login page) or a proxy error page. Treat it as no
    // connection rather than as an answer.
    throw new ApiError("Unexpected response from the network", {
      status: response.status,
      kind: "network",
    });
  }

  return payload as T;
}

export type ApiInit = RequestInit & {
  /** Abort and fail as "network" after this many ms. Default 15 s. */
  timeoutMs?: number;
};

export async function apiJson<T>(input: RequestInfo | URL, init?: ApiInit): Promise<T> {
  const { timeoutMs = 15_000, signal: callerSignal, ...rest } = init ?? {};
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const onCallerAbort = () => controller.abort();
  callerSignal?.addEventListener("abort", onCallerAbort, { once: true });

  try {
    const response = await fetch(input, {
      ...rest,
      cache: "no-store",
      signal: controller.signal,
      headers: {
        "content-type": "application/json",
        ...(rest.headers ?? {}),
      },
    });

    return await readJson<T>(response);
  } catch (error) {
    if (error instanceof ApiError) {
      throw error;
    }

    if (callerSignal?.aborted && !timedOut) {
      // The caller cancelled on purpose (e.g. a newer refetch replaced this
      // one); let the original AbortError through untouched.
      throw error;
    }

    throw new ApiError(timedOut ? "The request timed out" : "No connection", {
      status: 0,
      kind: "network",
      cause: error,
    });
  } finally {
    clearTimeout(timer);
    callerSignal?.removeEventListener("abort", onCallerAbort);
  }
}
