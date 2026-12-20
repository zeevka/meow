import { NextResponse } from "next/server";

import { errorResponse } from "@/lib/api-errors";
import { fetchListForSession } from "@/lib/custom-auth";

const noStore = { "Cache-Control": "no-store" };

type RouteProps = {
  params: Promise<{
    shareSlug: string;
  }>;
};

export async function GET(_request: Request, { params }: RouteProps) {
  try {
    const { shareSlug } = await params;
    const result = await fetchListForSession(shareSlug);

    if (result.status === "signed-out") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: noStore });
    }

    if (result.status === "forbidden") {
      return NextResponse.json({ error: "Not allowed" }, { status: 403, headers: noStore });
    }

    if (result.status !== "ok") {
      return NextResponse.json({ error: "Not found" }, { status: 404, headers: noStore });
    }

    // Live list data: never let a browser, CDN or service worker reuse it.
    return NextResponse.json(result.data, { headers: noStore });
  } catch (error) {
    return errorResponse(error, "Unable to load list");
  }
}

