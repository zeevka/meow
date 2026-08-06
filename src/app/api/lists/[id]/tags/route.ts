import { NextResponse } from "next/server";
import { z } from "zod";

import { runSessionRpc } from "@/lib/custom-auth";
import { TAG_ICON_KEYS } from "@/lib/tag-icons";

const createSchema = z.object({
  label: z.string().min(1).max(32),
  icon: z.enum(TAG_ICON_KEYS).optional(),
});

type RouteProps = {
  params: Promise<{ id: string }>;
};

export async function POST(request: Request, { params }: RouteProps) {
  try {
    const { id } = await params;
    const { label, icon } = createSchema.parse(await request.json());

    const created = await runSessionRpc("create_list_tag_with_session", {
      p_list_id: id,
      p_label: label,
      p_icon: icon ?? null,
    });

    return NextResponse.json(created);
  } catch (error) {
    console.error("[lists/tags POST] failed:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Unable to create tag" },
      { status: 400 },
    );
  }
}
