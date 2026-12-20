"use client";

import {
  PersistQueryClientProvider,
  type Persister,
} from "@tanstack/react-query-persist-client";
import { QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { createIDBPersister } from "@/lib/idb-persister";
import { makeQueryClient } from "@/lib/query-client";
import { resumeStoredOutboxes } from "@/lib/sync/list-sync";

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(() => makeQueryClient());
  const [persister] = useState<Persister | null>(() => {
    if (typeof window === "undefined") {
      return null;
    }

    return createIDBPersister();
  });

  useEffect(() => {
    // Changes saved on this device by an earlier visit (made offline, or
    // the app was closed mid-save) start sending now, whichever page the
    // app opened on.
    resumeStoredOutboxes();
  }, []);

  if (!persister) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  }

  return (
    <PersistQueryClientProvider
      client={queryClient}
      persistOptions={{
        persister,
        maxAge: 1000 * 60 * 60 * 24 * 7,
        buster: "pantry-paper-v1",
      }}
      onSuccess={() => {
        void queryClient.resumePausedMutations();
      }}
    >
      {children}
    </PersistQueryClientProvider>
  );
}
