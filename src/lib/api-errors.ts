import { NextResponse } from "next/server";
import { ZodError } from "zod";

/**
 * A failed Supabase RPC, with what PostgREST told us about it. The status
 * matters to the client: 4xx means "the server refused this change", 5xx
 * means "try again later", and the sync outbox acts on exactly that.
 */
export class RpcError extends Error {
  readonly code: string;
  readonly details: string | null;
  readonly httpStatus: number;

  constructor(message: string, options: { code?: string | null; details?: string | null; httpStatus?: number }) {
    super(message || "Request failed");
    this.name = "RpcError";
    this.code = options.code ?? "";
    this.details = options.details ?? null;
    this.httpStatus = options.httpStatus ?? 0;
  }
}

const NOT_FOUND = ["List not found", "Item not found", "Category not found", "Tag not found"];

/** Maps any error thrown while handling an API request to an HTTP status. */
export function statusForError(error: unknown): number {
  if (error instanceof ZodError || error instanceof SyntaxError) {
    // Malformed request: resending the same body will never work.
    return 400;
  }

  if (!(error instanceof RpcError)) {
    return 500;
  }

  const { code, message, httpStatus } = error;

  // Exceptions raised on purpose inside our plpgsql functions.
  if (code === "P0001") {
    if (message.includes("Unauthorized")) return 401;
    if (message.includes("Not allowed")) return 403;
    if (NOT_FOUND.some((text) => message.includes(text))) return 404;
    return 422;
  }

  // Session problems reported by PostgREST itself (expired/invalid JWT).
  if (code === "PGRST301" || code === "PGRST302" || httpStatus === 401) {
    return 401;
  }

  if (code === "23505") return 409; // unique violation
  if (code === "57014") return 503; // statement timeout

  // Data errors: invalid input, constraint violations, bad references.
  if (code.startsWith("22") || code.startsWith("23")) {
    return 422;
  }

  // No code at all means the database could not be reached (network error
  // between the server and Supabase, timeout); PGRST0xx are connection and
  // pool problems. Both are temporary.
  if (code === "" || /^PGRST0\d\d$/.test(code) || httpStatus >= 500 || httpStatus === 0) {
    return 503;
  }

  return 400;
}

export function errorResponse(error: unknown, fallbackMessage = "Request failed") {
  const status = statusForError(error);

  if (status >= 500) {
    console.error("[api] request failed:", error);
  }

  const message =
    error instanceof ZodError
      ? "Invalid request"
      : error instanceof Error && error.message
        ? error.message
        : fallbackMessage;

  return NextResponse.json(
    {
      error: message,
      code: error instanceof RpcError && error.code ? error.code : undefined,
    },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

/** For an insert keyed by a client-generated id: did this exact row already land? */
export function isPrimaryKeyReplay(error: unknown, constraint: string) {
  return (
    error instanceof RpcError &&
    error.code === "23505" &&
    `${error.message} ${error.details ?? ""}`.includes(constraint)
  );
}
