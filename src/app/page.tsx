import { redirect } from "next/navigation";

import { GoogleSignIn } from "@/components/auth/google-sign-in";
import { DashboardClient } from "@/components/dashboard/dashboard-client";
import { fetchDashboardForSession } from "@/lib/custom-auth";
import { safeRedirectPath } from "@/lib/safe-redirect";

export const dynamic = "force-dynamic";

type PageProps = {
  searchParams: Promise<{
    next?: string;
    auth_error?: string;
  }>;
};

export default async function Home({ searchParams }: PageProps) {
  const params = await searchParams;
  const nextPath = safeRedirectPath(params.next);
  const result = await fetchDashboardForSession();

  if (result.status !== "ok") {
    return (
      <main className="page-shell">
        <div className="mx-auto flex min-h-screen w-full max-w-2xl items-center px-5 py-8 sm:px-8">
          <GoogleSignIn
            locale="he"
            nextPath={nextPath}
            initialMessage={params.auth_error ?? null}
          />
        </div>
      </main>
    );
  }

  if (nextPath !== "/") {
    redirect(nextPath);
  }

  return <DashboardClient initialData={result.data} />;
}
