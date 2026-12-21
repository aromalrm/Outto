export function LimitMeter({ label, used, max, cells = 16 }: { label: string; used: number; max: number; cells?: number }) {
  const on = max > 0 ? Math.min(cells, Math.round((used / max) * cells)) : 0;
  return (
    <div>
      <div className="flex items-baseline justify-between text-[13px]">
        <span className="text-muted">{label}</span>
        <span className="font-mono">
          {used} / {max}
        </span>
      </div>
      <div className="mt-1.5 flex gap-[2px]" aria-hidden>
        {Array.from({ length: cells }, (_, i) => (
          <span key={i} className={`h-2 flex-1 ${i < on ? "bg-ink" : "bg-fill"}`} />
        ))}
      </div>
    </div>
  );
}
