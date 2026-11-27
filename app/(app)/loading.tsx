export default function Loading() {
  return (
    <div className="animate-pulse space-y-6">
      <div className="h-8 w-48 rounded-lg bg-[#0d2a54]" />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="h-20 rounded-xl bg-[#0a2145]" />
        ))}
      </div>
      <div className="h-64 rounded-xl bg-[#0a2145]" />
    </div>
  );
}
