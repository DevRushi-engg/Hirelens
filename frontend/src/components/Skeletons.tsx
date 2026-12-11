export function JobGridSkeleton({ count = 4 }: { count?: number }) {
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {Array.from({ length: count }).map((_, index) => (
        <div key={index} className="panel p-6">
          <div className="flex items-center justify-between gap-4">
            <div className="skeleton h-3 w-28" />
            <div className="skeleton h-5 w-16 rounded-full" />
          </div>
          <div className="skeleton mt-4 h-5 w-3/5" />
          <div className="skeleton mt-2 h-3 w-2/5" />
          <div className="mt-5 flex gap-2">
            <div className="skeleton h-5 w-16" />
            <div className="skeleton h-5 w-20" />
            <div className="skeleton h-5 w-14" />
          </div>
          <div className="mt-6 flex items-center justify-between">
            <div className="skeleton h-3 w-32" />
            <div className="skeleton h-8 w-28 rounded-lg" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function TableSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="divide-y divide-line">
      {Array.from({ length: rows }).map((_, index) => (
        <div key={index} className="flex items-center gap-4 px-5 py-4">
          <div className="skeleton h-4 w-4" />
          <div className="skeleton h-9 w-9 rounded-lg" />
          <div className="flex-1">
            <div className="skeleton h-3.5 w-40" />
            <div className="skeleton mt-2 h-2.5 w-24" />
          </div>
          <div className="skeleton hidden h-2 w-24 sm:block" />
          <div className="skeleton hidden h-3 w-20 md:block" />
          <div className="skeleton h-6 w-24 rounded-md" />
        </div>
      ))}
    </div>
  );
}

export function DrawerSkeleton() {
  return (
    <div className="space-y-4 p-6">
      <div className="skeleton h-28 w-full rounded-xl" />
      <div className="flex gap-2">
        <div className="skeleton h-8 w-24" />
        <div className="skeleton h-8 w-24" />
        <div className="skeleton h-8 w-24" />
      </div>
      <div className="skeleton h-52 w-full rounded-xl" />
      <div className="skeleton h-24 w-full rounded-xl" />
    </div>
  );
}
