import { notFound, redirect } from "next/navigation";

import { ListClient } from "@/components/lists/list-client";
import { fetchListForSession } from "@/lib/custom-auth";

export const dynamic = "force-dynamic";

type PageProps = {
  params: Promise<{
    shareSlug: string;
  }>;
};

export default async function ListPage({ params }: PageProps) {
  const { shareSlug } = await params;
  const result = await fetchListForSession(shareSlug);

  if (result.status === "signed-out") {
    redirect(`/?next=/lists/${shareSlug}`);
  }

  if (result.status !== "ok") {
    notFound();
  }

  return <ListClient initialData={result.data} />;
}
