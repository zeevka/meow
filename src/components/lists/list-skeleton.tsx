function SkeletonBar({ className }: { className: string }) {
  return <div className={`animate-pulse rounded-full bg-olive/10 ${className}`} />;
}

function SkeletonRow() {
  return (
    <div className="flex items-center gap-3 rounded-[24px] border border-olive/10 bg-white px-4 py-3">
      <div className="h-11 w-11 animate-pulse rounded-full bg-olive/10" />
      <div className="min-w-0 flex-1 space-y-2">
        <SkeletonBar className="h-4 w-2/5" />
        <SkeletonBar className="h-3 w-1/5" />
      </div>
      <div className="h-8 w-16 animate-pulse rounded-full bg-olive/10" />
    </div>
  );
}

export function ListSkeleton() {
  return (
    <div className="page-shell">
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-5 py-5 pb-32 sm:px-8">
        <main className="w-full">
          <section className="paper-panel p-5 sm:p-6">
            <div className="flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between">
              <div className="flex items-center gap-2 sm:order-2">
                <div className="h-11 w-11 animate-pulse rounded-full bg-olive/10" />
                <div className="h-11 w-11 animate-pulse rounded-full bg-olive/10" />
                <div className="h-11 w-11 animate-pulse rounded-full bg-olive/10" />
                <div className="h-11 w-24 animate-pulse rounded-full bg-olive/10" />
              </div>

              <div className="min-w-0 sm:order-1 sm:flex-1">
                <SkeletonBar className="h-4 w-24" />
                <div className="mt-3 h-11 w-2/3 animate-pulse rounded-2xl bg-olive/10 sm:h-14" />
              </div>
            </div>

            <div className="mt-5 flex flex-wrap items-center gap-2">
              <div className="h-9 w-9 animate-pulse rounded-full bg-olive/10" />
              <div className="h-9 w-9 animate-pulse rounded-full bg-olive/10" />
            </div>

            <div className="mt-5">
              <SkeletonBar className="h-4 w-28" />
            </div>
          </section>

          <section className="mt-4 space-y-4">
            <div className="flex items-center justify-between px-1">
              <SkeletonBar className="h-4 w-20" />
              <SkeletonBar className="h-4 w-6" />
            </div>

            <div className="space-y-3">
              <SkeletonRow />
              <SkeletonRow />
              <SkeletonRow />
              <SkeletonRow />
              <SkeletonRow />
              <SkeletonRow />
            </div>
          </section>
        </main>
      </div>
    </div>
  );
}
