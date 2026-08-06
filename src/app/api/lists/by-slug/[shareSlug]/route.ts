import { NextResponse } from "next/server";

import { fetchListForSession } from "@/lib/custom-auth";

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
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    if (result.status !== "ok") {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    return NextResponse.json(result.data);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Unable to load list" },
      { status: 400 },
    );
  }
}

