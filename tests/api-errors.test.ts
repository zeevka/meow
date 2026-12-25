import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { z } from "zod";

import { RpcError, isPrimaryKeyReplay, statusForError } from "@/lib/api-errors";
import { kindForStatus } from "@/lib/http";

/** What the client will do with the response for this error. */
function clientAction(error: unknown) {
  const kind = kindForStatus(statusForError(error));
  return kind === "rejected" ? "drop" : kind === "auth" ? "sign in, keep" : "retry";
}

describe("statusForError", () => {
  test("refusals raised on purpose by the database functions are final", () => {
    assert.equal(statusForError(new RpcError("Item not found", { code: "P0001" })), 404);
    assert.equal(statusForError(new RpcError("Not allowed", { code: "P0001" })), 403);
    assert.equal(statusForError(new RpcError("Something else", { code: "P0001" })), 422);
    assert.equal(clientAction(new RpcError("Item not found", { code: "P0001" })), "drop");
  });

  test("an expired session asks the user to sign in, and keeps the change", () => {
    assert.equal(statusForError(new RpcError("Unauthorized", { code: "P0001" })), 401);
    assert.equal(statusForError(new RpcError("JWT expired", { code: "PGRST301", httpStatus: 401 })), 401);
    assert.equal(clientAction(new RpcError("Unauthorized", { code: "P0001" })), "sign in, keep");
  });

  test("database or connection trouble is temporary: the client retries", () => {
    // supabase-js reports a failed fetch as an error with an empty code.
    assert.equal(statusForError(new RpcError("TypeError: fetch failed", { code: "", httpStatus: 0 })), 503);
    assert.equal(statusForError(new RpcError("canceling statement due to statement timeout", { code: "57014" })), 503);
    assert.equal(statusForError(new RpcError("Could not connect", { code: "PGRST000", httpStatus: 503 })), 503);
    assert.equal(statusForError(new Error("unexpected")), 500);
    assert.equal(clientAction(new RpcError("TypeError: fetch failed", { code: "", httpStatus: 0 })), "retry");
  });

  test("bad input is final", () => {
    const zodError = z.object({ id: z.string().uuid() }).safeParse({ id: "nope" }).error;
    assert.equal(statusForError(zodError), 400);
    assert.equal(statusForError(new SyntaxError("Unexpected token")), 400);
    assert.equal(statusForError(new RpcError("invalid input syntax for type uuid", { code: "22P02" })), 422);
  });

  test("a replayed add (same client id) is recognised, other conflicts are not", () => {
    const replay = new RpcError('duplicate key value violates unique constraint "list_items_pkey"', { code: "23505" });
    const other = new RpcError('duplicate key value violates unique constraint "list_tags_label_key"', { code: "23505" });

    assert.equal(isPrimaryKeyReplay(replay, "list_items_pkey"), true);
    assert.equal(isPrimaryKeyReplay(other, "list_items_pkey"), false);
    assert.equal(statusForError(other), 409);
  });
});
