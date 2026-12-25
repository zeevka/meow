import { NextResponse } from "next/server";

import { errorResponse } from "@/lib/api-errors";
import { fetchDashboardForSession } from "@/lib/custom-auth";

export async function GET() {
  try {
    const result = await fetchDashboardForSession();
    if (result.status !== "ok") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    return NextResponse.json(result.data);
  } catch (error) {
    return errorResponse(error, "Unable to load dashboard");
  }
}

