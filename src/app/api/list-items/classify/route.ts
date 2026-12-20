import { NextResponse } from "next/server";
import { z } from "zod";

import { errorResponse } from "@/lib/api-errors";
import { fetchListForSession, runSessionRpc } from "@/lib/custom-auth";
import type { ListCategoryRecord, ListItemRecord } from "@/lib/types";

const CLASSIFIER_MODEL =
  process.env.NVIDIA_MODEL_FAST || "meta/llama-3.1-8b-instruct";

const requestSchema = z.object({
  shareSlug: z.string(),
  allowNewCategories: z.boolean(),
  scope: z.enum(["all", "uncategorized"]),
});

const classifierOutputSchema = z.object({
  classifications: z.array(
    z.object({
      i: z.number().int().nonnegative(),
      existingId: z.string().optional(),
      newLabel: z.string().optional(),
    }),
  ),
});

function stripJsonFences(raw: string) {
  let text = raw.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  const fenceMatch = text.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenceMatch) {
    text = fenceMatch[1].trim();
  }
  const firstBrace = text.indexOf("{");
  const lastBrace = text.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    text = text.slice(firstBrace, lastBrace + 1);
  }
  return text;
}

function describeError(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  if (error && typeof error === "object") {
    const obj = error as Record<string, unknown>;
    const parts = [obj.message, obj.code, obj.details, obj.hint]
      .filter((value): value is string => typeof value === "string" && value.length > 0);
    if (parts.length > 0) {
      return parts.join(" — ");
    }
    try {
      return JSON.stringify(error);
    } catch {
      return String(error);
    }
  }
  return String(error);
}

function normalizeLabelKey(label: string) {
  return label.trim().toLocaleLowerCase();
}

function sanitizeNewLabel(label: string | undefined) {
  const normalized = (label ?? "").trim();
  if (!normalized) {
    return null;
  }
  return normalized.slice(0, 32);
}

async function callNvidiaClassifier(params: {
  names: string[];
  categories: { id: string; label: string }[];
  allowNewCategories: boolean;
}) {
  if (!process.env.NVIDIA_API_KEY) {
    console.error("[classify] NVIDIA_API_KEY is not set in process.env");
    throw new Error("Classifier is not configured (missing NVIDIA_API_KEY)");
  }

  const indexedItems = params.names.map((name, i) => ({ i, name }));
  const categoryLines = params.categories.map(
    (category) => `- ${category.id}: ${category.label}`,
  );

  const allowNewInstructions = params.allowNewCategories
    ? [
        "For each item, prefer existingId when an existing category clearly fits.",
        "If none fit, you may return newLabel as a short category name (max 32 chars).",
        "Return exactly this JSON shape:",
        '{"classifications":[{"i":0,"existingId":"<uuid>"},{"i":1,"newLabel":"Frozen"}]}',
      ]
    : [
        "You may only use existing IDs listed below.",
        "If nothing fits, return the item with neither existingId nor newLabel.",
        "Return exactly this JSON shape:",
        '{"classifications":[{"i":0,"existingId":"<uuid>"},{"i":1}]}',
      ];

  const timeoutMs = Number(process.env.NVIDIA_TIMEOUT_MS || 60_000);
  console.log(
    `[classify] calling NVIDIA NIM model=${CLASSIFIER_MODEL} timeout=${timeoutMs}ms items=${params.names.length} allowNew=${params.allowNewCategories}`,
  );

  const startedAt = Date.now();
  let response: Response;
  try {
    response = await fetch("https://integrate.api.nvidia.com/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.NVIDIA_API_KEY}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: CLASSIFIER_MODEL,
        messages: [
          {
            role: "system",
            content: [
              "You classify grocery list items written in English or Hebrew.",
              "Return only JSON, no markdown and no commentary.",
              "Each classification object must include the original index in field i.",
            ].join(" "),
          },
          {
            role: "user",
            content: [
              "Existing categories:",
              categoryLines.length > 0 ? categoryLines.join("\n") : "(none)",
              "",
              ...allowNewInstructions,
              "",
              "Items:",
              JSON.stringify(indexedItems),
            ].join("\n"),
          },
        ],
        response_format: { type: "json_object" },
        temperature: 0.1,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const elapsed = Date.now() - startedAt;
    console.error(`[classify] fetch to NIM failed after ${elapsed}ms:`, error);
    throw new Error(
      `Classifier network error after ${elapsed}ms (model=${CLASSIFIER_MODEL}): ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  const elapsed = Date.now() - startedAt;
  console.log(`[classify] NIM responded status=${response.status} in ${elapsed}ms`);

  if (!response.ok) {
    const bodyText = await response.text().catch(() => "<unable to read body>");
    console.error(`[classify] NIM error body: ${bodyText}`);
    throw new Error(
      `Classifier request failed (${response.status}): ${bodyText.slice(0, 200)}`,
    );
  }

  const payload = await response.json();
  const content = payload?.choices?.[0]?.message?.content;

  if (typeof content !== "string") {
    console.error(
      "[classify] NIM payload missing content:",
      JSON.stringify(payload).slice(0, 400),
    );
    throw new Error("Classifier response was invalid (no message content)");
  }

  const stripped = stripJsonFences(content);
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(stripped);
  } catch (error) {
    console.error("[classify] JSON parse failed:", error, "\nstripped content:", stripped);
    throw new Error("Classifier returned invalid JSON");
  }

  const parsed = classifierOutputSchema.safeParse(parsedJson);
  if (!parsed.success) {
    console.error(
      "[classify] schema validation failed:",
      parsed.error.flatten(),
      "\npayload:",
      JSON.stringify(parsedJson).slice(0, 400),
    );
    throw new Error("Classifier response did not match expected schema");
  }

  const seen = new Set<number>();
  return parsed.data.classifications.filter((entry) => {
    if (entry.i >= params.names.length) {
      return false;
    }
    if (seen.has(entry.i)) {
      return false;
    }
    seen.add(entry.i);
    return true;
  });
}

export async function POST(request: Request) {
  try {
    const { shareSlug, allowNewCategories, scope } = requestSchema.parse(
      await request.json(),
    );

    const result = await fetchListForSession(shareSlug);
    if (result.status === "signed-out") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    if (result.status !== "ok") {
      return NextResponse.json({ error: "List not found" }, { status: 404 });
    }

    const payload = result.data;

    const items = payload.items.filter((item) => item.deleted_at == null);
    const targets =
      scope === "all"
        ? items.filter((item) => item.status !== "archived")
        : items.filter((item) => item.status === "active" && item.category == null);

    if (targets.length === 0) {
      return NextResponse.json({ updated: [], createdCategories: [] });
    }

    const categories = (payload.categories ?? []).map((category) => ({
      id: category.id,
      label: category.label,
    }));
    const existingCategoryIds = new Set(categories.map((category) => category.id));

    const effectiveAllowNewCategories =
      categories.length === 0 ? true : allowNewCategories;

    const classifications = await callNvidiaClassifier({
      names: targets.map((item) => item.name),
      categories,
      allowNewCategories: effectiveAllowNewCategories,
    });

    const pendingNewLabels = new Map<string, string>();
    const perItemCategory = new Map<string, string | null>();

    for (const classification of classifications) {
      const target = targets[classification.i];
      if (!target) {
        continue;
      }

      const existingId = classification.existingId?.trim() || null;
      if (existingId && existingCategoryIds.has(existingId)) {
        perItemCategory.set(target.id, existingId);
        continue;
      }

      if (!effectiveAllowNewCategories) {
        perItemCategory.set(target.id, null);
        continue;
      }

      const newLabel = sanitizeNewLabel(classification.newLabel);
      if (!newLabel) {
        perItemCategory.set(target.id, null);
        continue;
      }

      const key = normalizeLabelKey(newLabel);
      if (!pendingNewLabels.has(key)) {
        pendingNewLabels.set(key, newLabel);
      }
      perItemCategory.set(target.id, `new:${key}`);
    }

    const createdCategories: ListCategoryRecord[] = [];
    const createdCategoryByLabelKey = new Map<string, string>();

    for (const [labelKey, label] of pendingNewLabels.entries()) {
      const existing = (payload.categories ?? []).find(
        (category) => normalizeLabelKey(category.label) === labelKey,
      );
      if (existing) {
        createdCategoryByLabelKey.set(labelKey, existing.id);
        continue;
      }

      const created = await runSessionRpc<ListCategoryRecord>(
        "create_list_category_with_session",
        {
          p_list_id: payload.list.id,
          p_label: label,
          p_color: null,
        },
      );

      createdCategories.push(created);
      createdCategoryByLabelKey.set(labelKey, created.id);
      existingCategoryIds.add(created.id);
    }

    const updates = Array.from(perItemCategory.entries()).map(([id, category]) => {
      if (category && category.startsWith("new:")) {
        const key = category.slice(4);
        return {
          id,
          category: createdCategoryByLabelKey.get(key) ?? null,
        };
      }

      return {
        id,
        category,
      };
    });

    if (updates.length === 0) {
      return NextResponse.json({ updated: [], createdCategories });
    }

    const updated = await runSessionRpc<ListItemRecord[]>(
      "bulk_update_list_item_categories_with_session",
      {
        p_list_id: payload.list.id,
        p_item_ids: targets.map((item) => item.id),
        p_updates: updates,
        p_device_id: "server-classify",
        p_mutation_id: crypto.randomUUID(),
      },
    );

    return NextResponse.json({
      updated: updated ?? [],
      createdCategories,
    });
  } catch (error) {
    console.error("[classify] handler error:", error);
    if (error instanceof Error) {
      return errorResponse(error, "Unable to classify items");
    }
    return NextResponse.json({ error: describeError(error) }, { status: 502 });
  }
}
