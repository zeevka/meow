import { NextResponse } from "next/server";
import { z } from "zod";

import { errorResponse } from "@/lib/api-errors";
import { runSessionRpc } from "@/lib/custom-auth";

const shoppingSchema = z.object({
  action: z.literal("shoppingMode"),
  state: z.enum(["start", "finish"]),
  deviceId: z.string().optional(),
  mutationId: z.string().uuid().optional(),
});

const renameSchema = z.object({
  title: z.string().min(1),
});

type RouteProps = {
  params: Promise<{
    id: string;
  }>;
};

export async function PATCH(request: Request, { params }: RouteProps) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const { id } = await params;

  try {
    if (
      body &&
      typeof body === "object" &&
      (body as { action?: unknown }).action === "shoppingMode"
    ) {
      const parsed = shoppingSchema.parse(body);

      if (parsed.state === "start") {
        const list = await runSessionRpc("start_shopping_with_session", {
          p_list_id: id,
        });
        return NextResponse.json(list);
      }

      const list = await runSessionRpc("finish_shopping_with_session", {
        p_list_id: id,
        p_device_id: parsed.deviceId ?? "server-device",
        p_mutation_id: parsed.mutationId ?? crypto.randomUUID(),
      });
      return NextResponse.json(list);
    }

    const parsed = renameSchema.parse(body);
    const list = await runSessionRpc("rename_list_with_session", {
      p_list_id: id,
      p_title: parsed.title,
    });

    return NextResponse.json(list);
  } catch (error) {
    return errorResponse(error, "Unable to update list");
  }
}
