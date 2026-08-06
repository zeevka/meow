function SkeletonBar({ className }: { className: string }) {
  return <div className={`animate-pulse rounded-full bg-olive/10 ${className}`} />;
}

export function DashboardSkeleton() {
  return (
    <div className="page-shell">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-8 px-5 py-6 sm:px-8 lg:flex-row lg:gap-10">
        <aside className="w-full lg:max-w-[22rem]">
          <section className="paper-panel p-7">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0 flex-1">
                <SkeletonBar className="h-3 w-16" />
                <SkeletonBar className="mt-3 h-9 w-2/3" />
              </div>
              <div className="flex items-center gap-2">
                <div className="h-11 w-11 animate-pulse rounded-full bg-olive/10" />
                <div className="h-11 w-11 animate-pulse rounded-full bg-olive/10" />
              </div>
            </div>
            <SkeletonBar className="mt-4 h-4 w-full" />
            <SkeletonBar className="mt-2 h-4 w-2/3" />
            <div className="mt-8 h-12 w-full animate-pulse rounded-2xl bg-olive/10" />
            <div className="mt-3 h-12 w-full animate-pulse rounded-full bg-olive/10" />
          </section>
        </aside>

        <main className="flex-1 space-y-4">
          <div className="paper-panel block p-5 sm:p-6">
            <div className="flex flex-wrap items-center gap-2">
              <SkeletonBar className="h-6 w-16" />
              <SkeletonBar className="h-4 w-20" />
            </div>
            <SkeletonBar className="mt-4 h-8 w-1/2" />
            <SkeletonBar className="mt-2 h-4 w-24" />
          </div>
          <div className="paper-panel block p-5 sm:p-6">
            <div className="flex flex-wrap items-center gap-2">
              <SkeletonBar className="h-6 w-16" />
              <SkeletonBar className="h-4 w-20" />
            </div>
            <SkeletonBar className="mt-4 h-8 w-1/2" />
            <SkeletonBar className="mt-2 h-4 w-24" />
          </div>
        </main>
      </div>
    </div>
  );
}
