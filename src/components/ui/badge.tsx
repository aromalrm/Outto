import { cn } from "@/lib/cn";

export function Badge({
  tone = "outline",
  className,
  children,
}: {
  tone?: "solid" | "outline" | "muted";
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-flex h-5 items-center px-1.5 font-mono text-[11px] uppercase tracking-wide",
        tone === "solid" && "bg-ink text-paper",
        tone === "outline" && "border border-ink text-ink",
        tone === "muted" && "bg-fill text-muted",
        className,
      )}
    >
      {children}
    </span>
  );
}
