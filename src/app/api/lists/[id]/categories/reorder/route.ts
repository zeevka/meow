import { NextResponse } from "next/server";
import { z } from "zod";

import { errorResponse } from "@/lib/api-errors";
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
    return errorResponse(error, "Unable to reorder categories");
  }
}
