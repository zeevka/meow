import { notFound, redirect } from "next/navigation";

import { ListClient } from "@/components/lists/list-client";
import { fetchListForSession } from "@/lib/custom-auth";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type PageProps = {
  params: Promise<{
    shareSlug: string;
  }>;
};

export default async function ListPage({ params }: PageProps) {
  const { shareSlug } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect(`/?next=/lists/${shareSlug}`);
  }

  let payload;

  try {
    payload = await fetchListForSession(shareSlug);
  } catch {
    notFound();
  }

  if (!payload) {
    redirect(`/?next=/lists/${shareSlug}`);
  }

  return <ListClient initialData={payload} />;
}
