import { NextResponse } from "next/server";

import { fetchDashboardForSession } from "@/lib/custom-auth";

export async function GET() {
  try {
    const result = await fetchDashboardForSession();
    if (result.status !== "ok") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    return NextResponse.json(result.data);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Unable to load dashboard" },
      { status: 400 },
    );
  }
}

