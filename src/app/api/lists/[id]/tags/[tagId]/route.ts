import { NextResponse } from "next/server";
import { z } from "zod";

import { runSessionRpc } from "@/lib/custom-auth";
import { TAG_ICON_KEYS } from "@/lib/tag-icons";

const updateSchema = z
  .object({
    label: z.string().min(1).max(32).optional(),
    icon: z.enum(TAG_ICON_KEYS).optional(),
  })
  .refine((value) => value.label != null || value.icon != null, {
    message: "At least one field is required",
  });

type RouteProps = {
  params: Promise<{ id: string; tagId: string }>;
};

export async function PATCH(request: Request, { params }: RouteProps) {
  try {
    const { tagId } = await params;
    const { label, icon } = updateSchema.parse(await request.json());

    const updated = await runSessionRpc("update_list_tag_with_session", {
      p_tag_id: tagId,
      p_label: label ?? null,
      p_icon: icon ?? null,
    });

    return NextResponse.json(updated);
  } catch (error) {
    console.error("[lists/tags PATCH] failed:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Unable to update tag" },
      { status: 400 },
    );
  }
}

export async function DELETE(_request: Request, { params }: RouteProps) {
  try {
    const { tagId } = await params;

    const deletedId = await runSessionRpc<string>("delete_list_tag_with_session", {
      p_tag_id: tagId,
    });

    return NextResponse.json({ id: deletedId });
  } catch (error) {
    console.error("[lists/tags DELETE] failed:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Unable to delete tag" },
      { status: 400 },
    );
  }
}
