import { NextResponse } from "next/server";
import { z } from "zod";

import { runSessionRpc } from "@/lib/custom-auth";

const schema = z.object({
  categoryIds: z.array(z.string().uuid()),
});

type RouteProps = {
  params: Promise<{ id: string }>;
};

export async function POST(request: Request, { params }: RouteProps) {
  try {
    const { id } = await params;
    const listId = z.string().uuid().parse(id);
    const { categoryIds } = schema.parse(await request.json());

    const result = await runSessionRpc<{ ok: boolean }>(
      "reorder_list_categories_with_session",
      {
        p_list_id: listId,
        p_category_ids: categoryIds,
      },
    );

    return NextResponse.json(result ?? { ok: true });
  } catch (error) {
    console.error("[lists/categories/reorder POST] failed:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Unable to reorder categories" },
      { status: 400 },
    );
  }
}
